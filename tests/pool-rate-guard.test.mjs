import test from 'node:test';
import assert from 'node:assert/strict';

import { PoolRateGuard } from '../src/data/pool-rate-guard.mjs';

test('a rotation storm is capped across the whole pool, not per account', () => {
  // The per-account guard cannot see a rotation storm: each rotation lands on
  // a different account, so every account stays inside its own budget while
  // the pool as a whole sends one request per account in quick succession.
  // That fan-out is the shape upstream reads as automation.
  const guard = new PoolRateGuard({ maxPerMinute: 10, minGapMs: 0 });

  let allowed = 0;
  let blocked = 0;
  const now = 1_000_000;
  // Twelve requests, each on a different account. A per-account budget would
  // allow all twelve, because no account is used twice.
  for (let i = 0; i < 12; i += 1) {
    const verdict = guard.acquire(`account-${i}`, { now });
    if (verdict.ok) allowed += 1;
    else blocked += 1;
  }

  assert.equal(allowed, 10, 'the pool budget is shared, so every account counts against it');
  assert.equal(blocked, 2);
});

test('the pool guard waits for the whole pool, not for one account', () => {
  const guard = new PoolRateGuard({ maxPerMinute: 2, minGapMs: 0 });

  const start = 1_000_000;
  assert.equal(guard.acquire('a', { now: start }).ok, true);
  assert.equal(guard.acquire('b', { now: start + 10 }).ok, true);

  const blocked = guard.acquire('c', { now: start + 20 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'rate');
  assert.equal(blocked.waitMs, 60_000 - 20);
});

test('the pool budget frees up as the window slides', () => {
  const guard = new PoolRateGuard({ maxPerMinute: 2, minGapMs: 0 });

  const start = 1_000_000;
  guard.acquire('a', { now: start });
  guard.acquire('b', { now: start + 10 });
  assert.equal(guard.acquire('c', { now: start + 20 }).ok, false);

  const later = start + 60_000 + 10;
  assert.equal(guard.acquire('c', { now: later }).ok, true);
});

test('the pool guard keeps a minimum gap between any two requests', () => {
  const guard = new PoolRateGuard({ maxPerMinute: 100, minGapMs: 1000 });

  const start = 1_000_000;
  assert.equal(guard.acquire('a', { now: start }).ok, true);

  const second = guard.acquire('b', { now: start + 300 });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'gap');
  assert.equal(second.waitMs, 700);
});

test('the per-account guard and the pool guard are separate budgets', () => {
  const perAccount = new PoolRateGuard({ maxPerMinute: 100, minGapMs: 0 });
  const pool = new PoolRateGuard({ maxPerMinute: 2, minGapMs: 0 });

  const start = 1_000_000;
  perAccount.acquire('a', { now: start });
  perAccount.acquire('b', { now: start + 10 });
  perAccount.acquire('c', { now: start + 20 });

  assert.equal(perAccount.acquire('d', { now: start + 30 }).ok, true, 'the per-account guard allows it');

  pool.acquire('a', { now: start });
  pool.acquire('b', { now: start + 10 });
  assert.equal(pool.acquire('c', { now: start + 20 }).ok, false, 'the pool guard refuses it');
});

test('a disabled pool guard allows everything', () => {
  const guard = new PoolRateGuard({ maxPerMinute: 1, minGapMs: 1000, enabled: false });

  assert.equal(guard.acquire('a', { now: 1_000_000 }).ok, true);
  assert.equal(guard.acquire('b', { now: 1_000_001 }).ok, true);
});

test('the pool guard reports its configuration', () => {
  const guard = new PoolRateGuard({ maxPerMinute: 12, minGapMs: 800 });

  assert.deepEqual(guard.describe(), {
    enabled: true,
    maxPerMinute: 12,
    minGapMs: 800,
    windowMs: 60_000
  });
});
