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

    // key -> { session, signature, lastUsed }
    this.entries = new Map();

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
   */
  async acquire(key, { tools = [], model = null, create = null } = {}) {
    const signature = signatureOf(tools, model);
    const existing = this.entries.get(key);

    if (existing) {
      const reusable = existing.signature === signature && !existing.session?.dead;
      if (reusable) {
        existing.lastUsed = this.now();
        return existing.session;
      }
      // The session cannot serve this request. Drop it rather than keep a
      // process alive that is not going to be used.
      this.drop(key);
    }

    const factory = create || this.create;
    if (typeof factory !== 'function') {
      throw new Error('the session pool has no way to create a session');
    }

    const session = await factory({ key, tools, signature });
    this.entries.set(key, { session, signature, lastUsed: this.now() });
    this.sweep();
    return session;
  }

  /**
   * Drop the idle sessions, and the ones past the limit.
   */
  sweep() {
    const now = this.now();

    for (const [key, entry] of [...this.entries]) {
      if (entry.session?.dead || now - entry.lastUsed > this.maxIdleMs) {
        this.drop(key);
      }
    }

    // The limit is reached: the oldest session goes.
    while (this.entries.size > this.maxSessions) {
      const oldest = [...this.entries.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (!oldest) break;
      this.drop(oldest[0]);
    }
  }

  drop(key) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    try {
      entry.session?.close?.();
    } catch {}
  }

  closeAll() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
    for (const key of [...this.entries.keys()]) this.drop(key);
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
