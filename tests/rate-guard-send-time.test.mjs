import test from 'node:test';
import assert from 'node:assert/strict';

import { RateGuard } from '../src/data/rate-guard.mjs';

/**
 * The gap has to be measured from when the request actually goes out.
 *
 * The request path waits a random amount before it claims the budget. If
 * the gap were measured against the moment the request was sent rather than
 * the moment it claimed, a request with a short delay could slip past one
 * with a long delay. The claim therefore happens after the delay, so the
 * claim time is the moment the request is about to leave.
 */
test('the gap is measured from the claim, which is the moment the request goes out', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 3000 });

  // The first request claims at t=0, which is when it goes out.
  assert.equal(guard.claim('acct', { now: 0 }).ok, true);

  // The second request claims at t=2300, which is less than 3000 after the
  // first one left. It must be refused.
  const second = guard.claim('acct', { now: 2300 });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'gap');
  assert.equal(second.waitMs, 700);
});

test('a request that goes out in time is allowed', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 3000 });

  guard.claim('acct', { now: 0 });

  assert.equal(guard.claim('acct', { now: 3000 }).ok, true);
});

test('a random pre-request delay cannot shorten the gap', () => {
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 3000 });

  // The first request waited a long time before it went out.
  guard.claim('acct', { now: 800 });

  // The second request would be sent with a short delay. Because the claim
  // happens after the delay, the gap still runs from the first send time.
  const second = guard.claim('acct', { now: 1000 });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'gap');
});

test('claiming without sending keeps the per-minute budget honest', () => {
  const guard = new RateGuard({ maxPerMinute: 3, minGapMs: 0 });

  guard.claim('a', { now: 1000 });
  guard.markSent('a', { now: 1000 });
  guard.claim('a', { now: 1010 });
  guard.markSent('a', { now: 1010 });
  guard.claim('a', { now: 1020 });
  guard.markSent('a', { now: 1020 });

  assert.equal(guard.claim('a', { now: 1030 }).ok, false, 'the fourth request exceeds the ceiling');
});

test('the old behaviour still works for a caller that does not mark sends', () => {
  // acquire() is the original entry point. It must keep working unchanged.
  const guard = new RateGuard({ maxPerMinute: 30, minGapMs: 1000 });

  assert.equal(guard.acquire('acct', { now: 1000 }).ok, true);
  const second = guard.acquire('acct', { now: 1100 });
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'gap');
  assert.equal(second.waitMs, 900);
});

test('a claim that is never sent does not consume the budget', () => {
  const guard = new RateGuard({ maxPerMinute: 2, minGapMs: 0 });

  guard.claim('a', { now: 1000 });
  guard.claim('a', { now: 1010 });
  // The third claim is over the ceiling.
  assert.equal(guard.claim('a', { now: 1020 }).ok, false);

  // A claim that was never sent is dropped, so it must not count.
  guard.abandon('a', { now: 1030 });
  assert.equal(guard.claim('a', { now: 1040 }).ok, true);
});
