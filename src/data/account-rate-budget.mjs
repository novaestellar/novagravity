import { RateGuard } from './rate-guard.mjs';

/**
 * The shared request-rate policy for every route that talks to Google.
 *
 * The dashboard has two ways to reach the gateway: the OpenAI-compatible
 * endpoint and the built-in playground. The playground used to have no
 * throttle at all, so it could drive Google as fast as the round trip
 * allowed. The activity log shows that route making 133 requests in one hour
 * on a single account, which is the shape of traffic upstream answers with a
 * TOS ban. Both routes now share one policy.
 *
 * The guard throttles, it never refuses: a request that has to wait is held
 * until the account has budget again, so a tight limit shows up as latency
 * rather than as a failed request.
 */

// The observed production peak was 20 requests in a rolling minute, and that
// peak was a model sweep rather than normal traffic. The ceiling sits above
// it so normal use is never slowed, while a runaway loop is smoothed.
export const DEFAULT_MAX_PER_MINUTE = 30;
export const DEFAULT_MIN_GAP_MS = 1_000;

// A wait longer than this would push the turn past the client connect
// timeout, so the guard stops waiting and lets the request through.
export const MAX_WAIT_MS = 8_000;

const sleep = (ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  timer.unref?.();
});

/**
 * One guard per process, shared by every route.
 *
 * A per-route guard would let a request be within budget on the playground
 * and over budget on the OpenAI-compatible path at the same time, which is
 * exactly the hole this closes. The budget belongs to the account, not to the
 * route that happened to reach it.
 */
export const accountRateGuard = new RateGuard({
  maxPerMinute: DEFAULT_MAX_PER_MINUTE,
  minGapMs: DEFAULT_MIN_GAP_MS
});

/**
 * A guard that shares nothing with the shared one.
 *
 * Used by tests, and by any caller that needs an isolated budget. A test
 * suite that shares the process-wide guard would spend one budget across
 * every test, so an early test would throttle a later one and the later
 * test would measure the wait instead of the behaviour it is about.
 */
export function createIsolatedRateGuard(options = {}) {
  return new RateGuard({
    maxPerMinute: DEFAULT_MAX_PER_MINUTE,
    minGapMs: DEFAULT_MIN_GAP_MS,
    ...options
  });
}

let activeGuard = accountRateGuard;

/**
 * Test seam: point the budget at a different guard, or back at the shared
 * one by passing null.
 *
 * A test suite that spends the process-wide budget would let an early test
 * throttle a later one, so the later test would measure the wait instead of
 * the behaviour it is about.
 */
export function setRateGuardForTests(guard = null) {
  activeGuard = guard && typeof guard.acquire === 'function' ? guard : accountRateGuard;
  return activeGuard;
}

/** The guard the budget currently spends from. */
export function currentRateGuard() {
  return activeGuard;
}

/**
 * Wait until the account may take another request.
 *
 * Never rejects and never drops a request. When the wait would exceed the
 * budget the request goes out anyway, so an over-tight limit shows up as
 * added latency instead of a failed turn.
 */
export async function waitForAccountRateBudget(account, { signal = null, guard = null } = {}) {
  const key = typeof account === 'string'
    ? account
    : (account?.email || account?.id || '');
  const effective = guard || activeGuard;
  if (!key || !effective) return;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const verdict = effective.acquire(key);
    if (verdict.ok) return;

    const waitMs = Math.min(verdict.waitMs, MAX_WAIT_MS);
    if (waitMs <= 0) return;
    await sleep(waitMs);
    if (signal?.aborted) return;
  }
}
