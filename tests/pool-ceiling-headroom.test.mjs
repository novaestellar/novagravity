import test from 'node:test';
import assert from 'node:assert/strict';

import { PoolRateGuard } from '../src/data/pool-rate-guard.mjs';

/**
 * The pool ceiling has to sit above the traffic the pool actually produces.
 *
 * The observed peak across the whole pool was 21 upstream calls in a rolling
 * minute on the production path alone, and 25 including a benchmark burst.
 * A ceiling of 20 therefore refused real requests, not just the bursts it
 * was written to stop.
 */
test('the pool ceiling allows the observed production peak', () => {
  // A minute of production-shaped traffic: 21 calls spread over accounts.
  const guard = new PoolRateGuard({ maxPerMinute: 30, minGapMs: 0 });
  const start = 1_000_000;

  let allowed = 0;
  for (let i = 0; i < 21; i += 1) {
    if (guard.acquire(`account-${i % 6}`, { now: start + i * 100 }).ok) allowed += 1;
  }

  assert.equal(allowed, 21, 'the whole observed peak must pass');
});

test('the pool ceiling still stops a rotation storm', () => {
  // The point of the ceiling is to stop one request per account in quick
  // succession, so it has to bite well before the observed peak.
  const guard = new PoolRateGuard({ maxPerMinute: 30, minGapMs: 0 });
  const start = 1_000_000;

  let allowed = 0;
  for (let i = 0; i < 60; i += 1) {
    if (guard.acquire(`account-${i % 6}`, { now: start + i * 100 }).ok) allowed += 1;
  }

  assert.equal(allowed, 30, 'the storm is cut off, the observed peak is not');
});

test('the default pool ceiling is above the observed peak', async () => {
  // The default is what production runs with. It has to leave room above
  // the traffic the pool really produces.
  const { DEFAULT_POOL_MAX_PER_MINUTE } = await import('../src/data/account-rate-budget.mjs');
  assert.ok(
    DEFAULT_POOL_MAX_PER_MINUTE >= 25,
    `the pool ceiling must sit above the observed peak of 21, got ${DEFAULT_POOL_MAX_PER_MINUTE}`
  );
});
