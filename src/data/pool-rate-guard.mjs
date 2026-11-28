/**
 * A request rate for the whole pool, not per account.
 *
 * Why a second guard: the per-account guard cannot see a rotation storm.
 * Each rotation lands on a different account, so every account stays inside
 * its own budget while the pool as a whole sends one request per account in
 * quick succession. That fan-out is exactly the shape upstream reads as
 * automation, and no per-account budget can see it.
 *
 * This guard counts every request the pool makes, whoever serves it. It is
 * deliberately looser than the per-account guard, because its job is to cap
 * the fan-out, not to pace normal traffic.
 */

/** The window the per-minute ceiling is measured over. */
export const POOL_RATE_WINDOW_MS = 60_000;

export class PoolRateGuard {
  constructor({ maxPerMinute = 20, minGapMs = 0, windowMs = POOL_RATE_WINDOW_MS, enabled = true } = {}) {
    this.maxPerMinute = Number.isFinite(maxPerMinute) && maxPerMinute > 0 ? Math.floor(maxPerMinute) : 0;
    this.minGapMs = Number.isFinite(minGapMs) && minGapMs > 0 ? Math.floor(minGapMs) : 0;
    this.windowMs = Number.isFinite(windowMs) && windowMs > 0 ? Math.floor(windowMs) : POOL_RATE_WINDOW_MS;
    this.enabled = enabled !== false;
    // Timestamps of every request the pool made inside the window.
    this.at = [];
  }

  describe() {
    return {
      enabled: this.enabled,
      maxPerMinute: this.maxPerMinute,
      minGapMs: this.minGapMs,
      windowMs: this.windowMs
    };
  }

  /**
   * Ask whether the pool may send one more request now.
   *
   * The account key is accepted but not used for accounting: the budget
   * belongs to the pool.
   */
  acquire(_accountKey = '', { now = Date.now() } = {}) {
    if (!this.enabled) return { ok: true, waitMs: 0, reason: null };

    const cutoff = now - this.windowMs;
    while (this.at.length && this.at[0] <= cutoff) this.at.shift();

    const last = this.at.length ? this.at[this.at.length - 1] : null;
    if (last !== null && this.minGapMs > 0) {
      const readyAt = last + this.minGapMs;
      if (now < readyAt) {
        return { ok: false, waitMs: readyAt - now, reason: 'gap' };
      }
    }

    if (this.maxPerMinute > 0 && this.at.length >= this.maxPerMinute) {
      const readyAt = this.at[0] + this.windowMs;
      return { ok: false, waitMs: Math.max(1, readyAt - now), reason: 'rate' };
    }

    this.at.push(now);
    return { ok: true, waitMs: 0, reason: null };
  }

  /** Forget everything. */
  reset() {
    this.at.length = 0;
  }
}
