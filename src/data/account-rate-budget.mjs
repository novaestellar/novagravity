import { RateGuard } from './rate-guard.mjs';
import { PoolRateGuard } from './pool-rate-guard.mjs';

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
 * The budget limits in force, for the dashboard.
 *
 * The UI reads these instead of repeating the numbers. A limit shown in the
 * dashboard that the code does not enforce would be worse than no limit at
 * all.
 */
export function describeBudgetLimits() {
  return {
    maxPerMinute: DEFAULT_MAX_PER_MINUTE,
    minGapMs: DEFAULT_MIN_GAP_MS,
    poolMaxPerMinute: DEFAULT_POOL_MAX_PER_MINUTE
  };
}

// The pool budget caps the fan-out of a rotation storm.
//
// The per-account guard cannot see one: every rotation lands on a different
// account, so each account stays inside its own budget while the pool as a
// whole sends one request per account in quick succession. This ceiling is
// looser than the per-account one on purpose - it caps the storm, it does
// not pace normal traffic.
//
// The observed normal rate is a handful of requests a minute across the
// whole pool, so a ceiling of 20 leaves a wide margin while still stopping a
// seven-way rotation from firing seven requests back to back.
export const DEFAULT_POOL_MAX_PER_MINUTE = 20;

export const poolRateGuard = new PoolRateGuard({
  maxPerMinute: DEFAULT_POOL_MAX_PER_MINUTE,
  minGapMs: 0
});

let activePoolGuard = poolRateGuard;

/** Test seam: point the pool budget at a different guard. */
export function setPoolRateGuardForTests(guard = null) {
  activePoolGuard = guard && typeof guard.acquire === 'function' ? guard : poolRateGuard;
  return activePoolGuard;
}

/**
 * Wait until the pool may send another request.
 *
 * Unlike the per-account budget, this one does not simply wait and let the
 * request through. Its job is to stop a rotation storm, and a storm is made
 * of several requests inside one window. Waiting would only delay the storm:
 * the rotation would keep going and the requests would still leave, just
 * later and in a tighter clump.
 *
 * So the pool budget refuses instead of waiting. A refusal here means the
 * rotation stops and the client gets the last non-2xx the pool produced,
 * which is the honest answer: the pool is already working hard enough.
 */
export async function waitForPoolBudget({ signal = null, guard = null } = {}) {
  const effective = guard || activePoolGuard;
  if (!effective) return { ok: true, reason: null, waitMs: 0 };

  const verdict = effective.acquire('');
  if (verdict.ok) return { ok: true, reason: null, waitMs: 0 };
  return { ok: false, reason: verdict.reason, waitMs: verdict.waitMs };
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
