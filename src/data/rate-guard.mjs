/**
 * A per-account request rate guard.
 *
 * Why this exists: novagravity had a concurrency gate (one generation at a
 * time per account, plus a jitter) but no rate limit. A concurrency gate caps
 * simultaneous work, not how fast a single account is asked to work. A client
 * that sends requests back to back still lands them on one account as fast as
 * the round trip allows.
 *
 * What is missing upstream is exactly that: a request rate per account. A
 * burst that looks like machine traffic is what upstream treats as abuse, and
 * the cost of an account is not only the request that got refused but the
 * account itself.
 *
 * The guard is advisory. It never drops a request on its own: it reports how
 * long the caller should wait, and the caller decides. That way a limit that
 * is too tight shows up as added latency, not as a failed request.
 */

/** The window the per-minute ceiling is measured over. */
export const RATE_WINDOW_MS = 60_000;

export class RateGuard {
  constructor({ maxPerMinute = 30, minGapMs = 0, windowMs = RATE_WINDOW_MS, enabled = true } = {}) {
    this.maxPerMinute = Number.isFinite(maxPerMinute) && maxPerMinute > 0 ? Math.floor(maxPerMinute) : 0;
    this.minGapMs = Number.isFinite(minGapMs) && minGapMs > 0 ? Math.floor(minGapMs) : 0;
    this.windowMs = Number.isFinite(windowMs) && windowMs > 0 ? Math.floor(windowMs) : RATE_WINDOW_MS;
    this.enabled = enabled !== false;
    // accountKey -> { at: number[], sent: number[] }
    //   at   - when a request was allowed to go out
    //   sent - the same, in order, so the gap can be measured against the
    //          last request that left
    this.state = new Map();
    // accountKey -> the claim that is waiting to be sent, so it can be given
    // back if the request never goes out.
    this.pending = new Map();
  }

  describe() {
    return {
      enabled: this.enabled,
      maxPerMinute: this.maxPerMinute,
      minGapMs: this.minGapMs,
      windowMs: this.windowMs
    };
  }

  _entry(key) {
    let entry = this.state.get(key);
    if (!entry) {
      entry = { at: [], sent: [] };
      this.state.set(key, entry);
    }
    return entry;
  }

  _trim(entry, now) {
    const cutoff = now - this.windowMs;
    while (entry.at.length && entry.at[0] <= cutoff) entry.at.shift();
    while (entry.sent.length && entry.sent[0] <= cutoff) entry.sent.shift();
  }

  /**
   * Ask whether a request may go out now.
   *
   * Returns `{ ok, waitMs, reason }`. A blocked request is not recorded: it
   * has not been sent, so it must not consume the budget either.
   */
  acquire(accountKey, { now = Date.now() } = {}) {
    if (!this.enabled) return { ok: true, waitMs: 0, reason: null };
    const key = String(accountKey || '').trim();
    if (!key) return { ok: false, waitMs: 0, reason: 'invalid' };

    const entry = this._entry(key);
    this._trim(entry, now);

    // The gap is measured against the last request that actually went out.
    const last = entry.sent.length ? entry.sent[entry.sent.length - 1] : null;
    if (last !== null && this.minGapMs > 0) {
      const readyAt = last + this.minGapMs;
      if (now < readyAt) {
        return { ok: false, waitMs: readyAt - now, reason: 'gap' };
      }
    }

    if (this.maxPerMinute > 0 && entry.at.length >= this.maxPerMinute) {
      // The oldest request in the window leaves it after the window elapses.
      const readyAt = entry.at[0] + this.windowMs;
      return { ok: false, waitMs: Math.max(1, readyAt - now), reason: 'rate' };
    }

    entry.at.push(now);
    entry.sent.push(now);
    this.state.set(key, entry);
    return { ok: true, waitMs: 0, reason: null };
  }

  /**
   * Claim the budget for a request that is about to go out.
   *
   * The claim reserves the per-minute slot and counts towards the gap,
   * because it happens at the moment the request is about to be sent. The
   * request path waits a random amount before it claims, so the gap is
   * measured between the moments the requests actually leave: a random delay
   * can shift when a request goes out, but it can never let two requests
   * land closer together than the limit allows.
   */
  claim(accountKey, { now = Date.now() } = {}) {
    if (!this.enabled) return { ok: true, waitMs: 0, reason: null };
    const key = String(accountKey || '').trim();
    if (!key) return { ok: false, waitMs: 0, reason: 'invalid' };

    const entry = this._entry(key);
    this._trim(entry, now);

    const last = entry.sent.length ? entry.sent[entry.sent.length - 1] : null;
    if (last !== null && this.minGapMs > 0) {
      const readyAt = last + this.minGapMs;
      if (now < readyAt) {
        return { ok: false, waitMs: readyAt - now, reason: 'gap' };
      }
    }

    if (this.maxPerMinute > 0 && entry.at.length >= this.maxPerMinute) {
      const readyAt = entry.at[0] + this.windowMs;
      return { ok: false, waitMs: Math.max(1, readyAt - now), reason: 'rate' };
    }

    entry.at.push(now);
    entry.sent.push(now);
    this.pending.set(key, now);
    this.state.set(key, entry);
    return { ok: true, waitMs: 0, reason: null };
  }

  /**
   * Record that a claimed request actually went out.
   *
   * The request has already left at this point, so it cannot be refused -
   * the only thing left to do is record it honestly.
   */
  markSent(accountKey, { now = Date.now() } = {}) {
    if (!this.enabled) return { ok: true, waitMs: 0, reason: null };
    const key = String(accountKey || '').trim();
    if (!key) return { ok: false, waitMs: 0, reason: 'invalid' };

    const entry = this._entry(key);
    this._trim(entry, now);
    this.pending.delete(key);
    this.state.set(key, entry);
    return { ok: true, waitMs: 0, reason: null };
  }

  /**
   * Give a claimed slot back, because the request was never sent.
   */
  abandon(accountKey, { now = Date.now() } = {}) {
    const key = String(accountKey || '').trim();
    if (!key) return;
    const entry = this.state.get(key);
    if (!entry) return;
    this._trim(entry, now);
    const claimed = this.pending.get(key);
    if (claimed !== undefined) {
      this.pending.delete(key);
      const index = entry.sent.indexOf(claimed);
      if (index !== -1) entry.sent.splice(index, 1);
      const atIndex = entry.at.indexOf(claimed);
      if (atIndex !== -1) entry.at.splice(atIndex, 1);
    }
    this.state.set(key, entry);
  }

  /**
   * Record a request that was actually sent.
   *
   * The guard already records on acquire, so this exists for callers that
   * had to bypass the guard, and it keeps the window from holding entries for
   * accounts that are no longer used.
   */
  prune(now = Date.now()) {
    const cutoff = now - this.windowMs;
    for (const [key, entry] of this.state) {
      while (entry.at.length && entry.at[0] <= cutoff) entry.at.shift();
      if (!entry.at.length) this.state.delete(key);
    }
  }

  /** Forget one account, for example when it is removed from the vault. */
  forget(accountKey) {
    const key = String(accountKey || '').trim();
    if (key) this.state.delete(key);
  }

  /** Forget everything. */
  reset() {
    this.state.clear();
  }
}
