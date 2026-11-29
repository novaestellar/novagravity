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
  const current = currentBudgetLimits();
  return {
    maxPerMinute: current.maxPerMinute,
    minGapMs: current.minGapMs,
    poolMaxPerMinute: current.poolMaxPerMinute
  };
}

/**
 * Reconfigure the guards without a restart.
 *
 * A budget the user cannot change is a budget they cannot react with. When
 * usage looks too high, the fix has to be available while the server runs.
 */
export function applyBudgetLimits(limits = {}) {
  const applied = applyBudgetOverrides(currentBudgetLimits(), limits);

  accountRateGuard.maxPerMinute = applied.maxPerMinute;
  accountRateGuard.minGapMs = applied.minGapMs;
  poolRateGuard.maxPerMinute = applied.poolMaxPerMinute;

  activeGuard = accountRateGuard;
  activePoolGuard = poolRateGuard;

  return applied;
}

/** The limits the guards are running with right now. */
export function currentBudgetLimits() {
  return {
    maxPerMinute: accountRateGuard.maxPerMinute,
    minGapMs: accountRateGuard.minGapMs,
    poolMaxPerMinute: poolRateGuard.maxPerMinute
  };
}

// The range the budget can be set to.
//
// The floor keeps the feature usable: a ceiling of zero would refuse every
// request. The ceiling keeps a typo from disabling the protection, since a
// very large ceiling would behave as if no guard existed at all.
export const BUDGET_BOUNDS = Object.freeze({
  minPerAccount: 5,
  maxPerAccount: 300,
  minGapMs: 0,
  maxGapMs: 60_000,
  minPoolPerMinute: 5,
  maxPoolPerMinute: 300
});

/**
 * Clamp one override into its allowed range.
 *
 * Returns null when the value is not usable, so the caller can keep the
 * current value instead of writing a broken one. Without a range the value
 * still has to be a finite number.
 */
export function clampBudgetValue(value, { min, max } = {}) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  const lower = Number.isFinite(min) ? min : -Infinity;
  const upper = Number.isFinite(max) ? max : Infinity;
  const clamped = Math.min(upper, Math.max(lower, Math.round(numeric)));
  return Number.isFinite(clamped) ? clamped : null;
}

/**
 * Apply the submitted overrides to the current budget.
 *
 * Only the fields that were actually given are touched, and an unusable
 * value leaves its field alone.
 */
export function applyBudgetOverrides(current = {}, overrides = {}) {
  const base = {
    maxPerMinute: current.maxPerMinute ?? DEFAULT_MAX_PER_MINUTE,
    minGapMs: current.minGapMs ?? DEFAULT_MIN_GAP_MS,
    poolMaxPerMinute: current.poolMaxPerMinute ?? DEFAULT_POOL_MAX_PER_MINUTE
  };

  const result = { ...base };

  if (overrides.maxPerMinute !== undefined) {
    const value = clampBudgetValue(overrides.maxPerMinute, {
      min: BUDGET_BOUNDS.minPerAccount,
      max: BUDGET_BOUNDS.maxPerAccount
    });
    if (value !== null) result.maxPerMinute = value;
  }

  if (overrides.minGapMs !== undefined) {
    const value = clampBudgetValue(overrides.minGapMs, {
      min: BUDGET_BOUNDS.minGapMs,
      max: BUDGET_BOUNDS.maxGapMs
    });
    if (value !== null) result.minGapMs = value;
  }

  if (overrides.poolMaxPerMinute !== undefined) {
    const value = clampBudgetValue(overrides.poolMaxPerMinute, {
      min: BUDGET_BOUNDS.minPoolPerMinute,
      max: BUDGET_BOUNDS.maxPoolPerMinute
    });
    if (value !== null) result.poolMaxPerMinute = value;
  }

  return result;
}

// The pool budget caps the fan-out of a rotation storm.
//
// The per-account guard cannot see one: every rotation lands on a different
// account, so each account stays inside its own budget while the pool as a
// whole sends one request per account in quick succession. This ceiling is
// looser than the per-account one on purpose - it caps the storm, it does
// not pace normal traffic.
//
// The number comes from the observed traffic, not from a guess. The pool
// produced 21 upstream calls in a rolling minute on the production path
// alone, and 25 including a benchmark burst. A ceiling of 20 therefore sat
// at or below the real peak and refused genuine requests, which is the
// opposite of what a safety limit should do.
//
// At 45 there is room above the observed peak, while a full rotation storm
// (seven rotations, each a fresh upstream call) is still cut off well before
// it can finish.
export const DEFAULT_POOL_MAX_PER_MINUTE = 45;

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
  if (!key || !effective) return { waitedMs: 0 };

  // The claim reserves the per-minute slot and counts towards the gap, because
  // it happens at the moment the request is about to go out. The request path
  // waits a random amount before it claims, so the gap is measured between
  // the moments the requests actually leave.
  let waitedMs = 0;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const verdict = typeof effective.claim === 'function'
      ? effective.claim(key)
      : effective.acquire(key);
    if (verdict.ok) return { waitedMs, claimedAt: Date.now() };

    const waitMs = Math.min(verdict.waitMs, MAX_WAIT_MS);
    if (waitMs <= 0) return { waitedMs };
    await sleep(waitMs);
    waitedMs += waitMs;
    if (signal?.aborted) return { waitedMs };
  }
  return { waitedMs };
}

/**
 * Record that a request on the account actually went out.
 *
 * The gap is enforced against this moment, so it has to be called once the
 * request is really on its way.
 */
export function markAccountRequestSent(account, { guard = null } = {}) {
  const key = typeof account === 'string'
    ? account
    : (account?.email || account?.id || '');
  const effective = guard || activeGuard;
  if (!key || !effective) return;
  if (typeof effective.markSent === 'function') effective.markSent(key);
}
