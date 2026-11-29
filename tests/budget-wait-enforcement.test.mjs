import test from 'node:test';
import assert from 'node:assert/strict';

import {
  waitForAccountRateBudget,
  currentBudgetLimits,
  applyBudgetLimits
} from '../src/data/account-rate-budget.mjs';

/**
 * The budget has to be a real limit, not a suggestion.
 *
 * The gap between two requests that were allowed to go out is what upstream
 * sees, so it has to be at least the configured gap. A request that is held
 * back must wait exactly as long as it takes.
 */
test('a request over the gap waits for exactly the remaining time', async () => {
  const limits = currentBudgetLimits();
  applyBudgetLimits({ minGapMs: 3000, maxPerMinute: 30, poolMaxPerMinute: 45 });

  try {
    // Two claims on the same account, the second one 500ms after the first.
    const first = await waitForAccountRateBudget('probe-account');
    assert.ok(first.claimedAt, 'the claim time must be reported');

    const second = await waitForAccountRateBudget('probe-account');
    assert.ok(second.waitedMs > 2000, `the second request must wait, waited ${second.waitedMs}ms`);
    assert.ok(
      second.claimedAt - first.claimedAt >= 3000,
      `the claims must be at least 3000ms apart, got ${second.claimedAt - first.claimedAt}ms`
    );
  } finally {
    applyBudgetLimits(limits);
  }
});

test('the wait is reported so a throttled request is visible', async () => {
  const limits = currentBudgetLimits();
  applyBudgetLimits({ minGapMs: 2000, maxPerMinute: 30, poolMaxPerMinute: 45 });

  try {
    const first = await waitForAccountRateBudget('probe-report');
    const second = await waitForAccountRateBudget('probe-report');

    assert.equal(first.waitedMs, 0, 'the first request waits for nothing');
    assert.ok(second.waitedMs > 0, 'the second request must report the wait');
    assert.ok(second.claimedAt > first.claimedAt);
  } finally {
    applyBudgetLimits(limits);
  }
});

test('different accounts do not wait for each other', async () => {
  const limits = currentBudgetLimits();
  applyBudgetLimits({ minGapMs: 3000, maxPerMinute: 30, poolMaxPerMinute: 45 });

  try {
    const a = await waitForAccountRateBudget('probe-a');
    const b = await waitForAccountRateBudget('probe-b');

    assert.equal(a.waitedMs, 0);
    assert.equal(b.waitedMs, 0, 'a different account has its own budget');
  } finally {
    applyBudgetLimits(limits);
  }
});
