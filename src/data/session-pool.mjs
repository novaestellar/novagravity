/**
 * A pool of agent sessions.
 *
 * Every request used to start a fresh agent process, which costs a couple of
 * seconds before the first token. A pool keeps a session per conversation
 * alive, so a conversation's second turn reuses the process that already
 * knows the context.
 *
 * The pool is careful about three things:
 *
 *   - a session that died is replaced, never handed out again
 *   - a session whose tool list changed is not reused, because the agent
 *     read the list when the session started
 *   - an idle session is dropped, and the pool never grows past its limit
 */

/**
 * The key that says whether a session can serve a request.
 *
 * The tools are part of it: the agent reads the tool list when the session
 * starts, so a session started with a different list would call a tool the
 * caller no longer has.
 *
 * The model is part of it for the same reason. A session answers with the
 * model it was told to use, so a session started for one model cannot serve
 * a request for another - and it cannot be told to change afterwards
 * without losing the conversation it holds.
 */
function signatureOf(tools, model) {
  // The tool set the agent read when the session started: the names AND the
  // schemas, because a tool whose schema changed is a different tool to the
  // agent. A session started with another set cannot serve this request.
  const list = Array.isArray(tools) ? tools : [];
  const normalized = list
    .map((tool) => (typeof tool === 'string'
      ? { name: tool, parameters: null }
      : { name: tool?.function?.name || '', parameters: tool?.function?.parameters ?? null }))
    .filter((tool) => tool.name)
    .sort((a, b) => a.name.localeCompare(b.name));

  return `${String(model || '')}|${JSON.stringify(normalized)}`;
}

export class SessionPool {
  constructor({ create, maxIdleMs = 10 * 60_000, maxSessions = 16, sweepIntervalMs = 30_000, now = () => Date.now() } = {}) {
    this.create = create;
    this.maxIdleMs = maxIdleMs;
    this.maxSessions = maxSessions;
    this.now = now;

    // key -> { session, signature, lastUsed, inFlight, retired }
    this.entries = new Map();
    // Sessions dropped or replaced while requests still hold them; closed
    // once their last holder releases them.
    this.retired = new Set();

    // Sweep on a timer as well: without it an idle session stays alive until
    // the next request happens to call acquire().
    this.sweepIntervalMs = sweepIntervalMs;
    this.sweepTimer = null;
    const interval = Number(sweepIntervalMs);
    if (Number.isFinite(interval) && interval > 0) {
      this.sweepTimer = setInterval(() => this.sweep(), interval);
      this.sweepTimer.unref?.();
    }
  }

  get size() {
    return this.entries.size;
  }

  /**
   * The session for this key, created if there is none to reuse.
   *
   * Callers running a live turn pass `hold: true` and pair it with
   * `release(session)` in `finally` so sweep, eviction and drop never kill
   * an active turn (or queued turns sharing the session).
   */
  async acquire(key, { tools = [], model = null, create = null, hold = false } = {}) {
    const signature = signatureOf(tools, model);
    const existing = this.entries.get(key);

    if (existing) {
      const reusable = existing.signature === signature && !existing.session?.dead;
      if (reusable) {
        existing.lastUsed = this.now();
        if (hold) existing.inFlight += 1;
        return existing.session;
      }
      // The session cannot serve this request. Retire it rather than keep a
      // process that will not be reused; busy holders finish before close.
      this.drop(key);
    }

    const factory = create || this.create;
    if (typeof factory !== 'function') {
      throw new Error('the session pool has no way to create a session');
    }

    const session = await factory({ key, tools, signature });
    const displaced = this.entries.get(key);
    if (displaced) this.retireEntry(displaced);
    this.entries.set(key, {
      session,
      signature,
      lastUsed: this.now(),
      inFlight: hold ? 1 : 0,
      retired: false
    });
    this.sweep();
    return session;
  }

  /**
   * Mark a held turn finished. Closes a retired session once its last holder
   * is done, and lets over-cap idle sessions be swept.
   */
  release(session) {
    if (!session) return;
    let entry = null;
    for (const candidate of this.entries.values()) {
      if (candidate.session === session) {
        entry = candidate;
        break;
      }
    }
    if (!entry) {
      for (const candidate of this.retired) {
        if (candidate.session === session) {
          entry = candidate;
          break;
        }
      }
    }
    if (!entry) return;
    entry.inFlight = Math.max(0, entry.inFlight - 1);
    entry.lastUsed = this.now();
    if (entry.retired && entry.inFlight === 0) {
      this.retired.delete(entry);
      try { entry.session?.close?.(); } catch {}
      return;
    }
    if (this.entries.size > this.maxSessions) this.sweep();
  }

  retireEntry(entry) {
    if (!entry) return;
    entry.retired = true;
    if (entry.inFlight > 0) {
      this.retired.add(entry);
      return;
    }
    this.retired.delete(entry);
    try { entry.session?.close?.(); } catch {}
  }

  /**
   * PIDs of every live or draining session owned by this pool.
   */
  activePids() {
    const pids = [];
    for (const entry of this.entries.values()) {
      const pid = entry?.session?.transport?.process?.pid;
      if (Number.isInteger(pid)) pids.push(pid);
    }
    for (const entry of this.retired) {
      const pid = entry?.session?.transport?.process?.pid;
      if (Number.isInteger(pid)) pids.push(pid);
    }
    return pids;
  }

  /**
   * Drop the idle sessions, and the ones past the limit.
   *
   * Sessions with an in-flight turn are skipped until released.
   */
  sweep() {
    const now = this.now();

    for (const [key, entry] of [...this.entries]) {
      if (entry.inFlight > 0) continue;
      if (entry.session?.dead || now - entry.lastUsed > this.maxIdleMs) {
        this.drop(key);
      }
    }

    // The limit is reached: drop the oldest idle session(s).
    while (this.entries.size > this.maxSessions) {
      const oldest = [...this.entries.entries()]
        .filter(([, entry]) => entry.inFlight === 0)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (!oldest) break;
      this.drop(oldest[0]);
    }
  }

  drop(key, targetSession = null) {
    const entry = this.entries.get(key);
    if (!entry) return;
    if (targetSession && entry.session !== targetSession) return;
    this.entries.delete(key);
    this.retireEntry(entry);
  }

  closeAll() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const key of [...this.entries.keys()]) {
      const entry = this.entries.get(key);
      this.entries.delete(key);
      if (entry) {
        entry.retired = true;
        entry.inFlight = 0;
        try { entry.session?.close?.(); } catch {}
      }
    }
    for (const entry of [...this.retired]) {
      this.retired.delete(entry);
      entry.inFlight = 0;
      try { entry.session?.close?.(); } catch {}
    }
  }
}

/**
 * What the pool holds, for the dashboard.
 */
export function describePool(pool) {
  return {
    sessions: pool?.size ?? 0,
    maxSessions: pool?.maxSessions ?? 0,
    maxIdleMs: pool?.maxIdleMs ?? 0
  };
}
