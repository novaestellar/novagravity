import test from 'node:test';
import assert from 'node:assert/strict';

import { RateGuard } from '../src/data/rate-guard.mjs';

test('the first request is always allowed', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 1000 });

  const result = guard.acquire('account-one', { now: 1_000_000 });
  assert.equal(result.ok, true);
  assert.equal(result.waitMs, 0);
});

test('a second request inside the minimum gap asks the caller to wait', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 1000 });

  guard.acquire('account-one', { now: 1_000_000 });
  const second = guard.acquire('account-one', { now: 1_000_400 });

  assert.equal(second.ok, false);
  assert.equal(second.reason, 'gap');
  assert.equal(second.waitMs, 600);
});

test('two accounts never share a budget', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 1000 });

  guard.acquire('account-one', { now: 1_000_000 });
  const other = guard.acquire('account-two', { now: 1_000_000 });

  assert.equal(other.ok, true);
});

test('the per-minute ceiling asks the caller to wait once it is reached', () => {
  const guard = new RateGuard({ maxPerMinute: 3, minGapMs: 0 });

  const now = 1_000_000;
  assert.equal(guard.acquire('a', { now }).ok, true);
  assert.equal(guard.acquire('a', { now: now + 10 }).ok, true);
  assert.equal(guard.acquire('a', { now: now + 20 }).ok, true);

  const blocked = guard.acquire('a', { now: now + 30 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'rate');
  assert.equal(blocked.waitMs, 60_000 - 30);
});

test('the window slides, so an old request stops counting', () => {
  const guard = new RateGuard({ maxPerMinute: 3, minGapMs: 0 });

  const start = 1_000_000;
  guard.acquire('a', { now: start });
  guard.acquire('a', { now: start + 10 });
  guard.acquire('a', { now: start + 20 });

  assert.equal(guard.acquire('a', { now: start + 30 }).ok, false);

  // Once the first request leaves the 60s window, the budget is free again.
  const later = start + 60_000 + 10;
  assert.equal(guard.acquire('a', { now: later }).ok, true);
});

test('the gap is measured from the last request, not from the window', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 2000 });

  const start = 1_000_000;
  guard.acquire('a', { now: start });

  const tooSoon = guard.acquire('a', { now: start + 500 });
  assert.equal(tooSoon.ok, false);
  assert.equal(tooSoon.waitMs, 1500);

  const ready = guard.acquire('a', { now: start + 2000 });
  assert.equal(ready.ok, true);
});

test('a recorded request only counts once', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 1000 });

  guard.acquire('a', { now: 1_000_000 });
  guard.acquire('a', { now: 1_000_000 });

  // Two attempts at the same instant are still one request in the window.
  const third = guard.acquire('a', { now: 1_000_050 });
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'gap');
  assert.equal(third.waitMs, 950);
});

test('an unknown account key is rejected instead of throwing', () => {
  const guard = new RateGuard();

  const result = guard.acquire('', { now: 1_000_000 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'invalid');
});

test('a disabled guard allows everything', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 1000, enabled: false });

  guard.acquire('a', { now: 1_000_000 });
  const second = guard.acquire('a', { now: 1_000_001 });

  assert.equal(second.ok, true);
});

test('the guard reports the effective configuration', () => {
  const guard = new RateGuard({ maxPerMinute: 24, minGapMs: 1200 });

  assert.deepEqual(guard.describe(), {
    enabled: true,
    maxPerMinute: 24,
    minGapMs: 1200,
    windowMs: 60_000
  });
});
