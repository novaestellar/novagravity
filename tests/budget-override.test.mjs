import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyBudgetOverrides,
  clampBudgetValue,
  BUDGET_BOUNDS
} from '../src/data/account-rate-budget.mjs';

test('an override below the floor is clamped instead of accepted', () => {
  // A limit of zero would refuse every request. The floor keeps the feature
  // usable while still allowing a much tighter setting.
  const bounds = { min: BUDGET_BOUNDS.minPerAccount, max: BUDGET_BOUNDS.maxPerAccount };

  assert.equal(clampBudgetValue(0, bounds), BUDGET_BOUNDS.minPerAccount);
  assert.equal(clampBudgetValue(-5, bounds), BUDGET_BOUNDS.minPerAccount);
  assert.equal(clampBudgetValue(9999, bounds), BUDGET_BOUNDS.maxPerAccount);
  assert.equal(clampBudgetValue(42, bounds), 42);
});

test('an override that is not a number is ignored', () => {
  assert.equal(clampBudgetValue(undefined), null);
  assert.equal(clampBudgetValue('abc'), null);
  assert.equal(clampBudgetValue(null), null);
});

test('the overrides only touch the fields that were given', () => {
  const current = { maxPerMinute: 30, minGapMs: 1000, poolMaxPerMinute: 45 };

  const updated = applyBudgetOverrides(current, { maxPerMinute: 15 });

  assert.equal(updated.maxPerMinute, 15);
  assert.equal(updated.minGapMs, 1000, 'an untouched field keeps its value');
  assert.equal(updated.poolMaxPerMinute, 45);
});

test('an invalid override leaves the current value alone', () => {
  const current = { maxPerMinute: 30, minGapMs: 1000, poolMaxPerMinute: 45 };

  const updated = applyBudgetOverrides(current, { maxPerMinute: 'nope', minGapMs: null });

  assert.equal(updated.maxPerMinute, 30);
  assert.equal(updated.minGapMs, 1000);
});

test('the minimum gap is clamped to a sane window', () => {
  const current = { maxPerMinute: 30, minGapMs: 1000, poolMaxPerMinute: 45 };

  assert.equal(applyBudgetOverrides(current, { minGapMs: 0 }).minGapMs, BUDGET_BOUNDS.minGapMs);
  assert.equal(applyBudgetOverrides(current, { minGapMs: 999999 }).minGapMs, BUDGET_BOUNDS.maxGapMs);
  assert.equal(applyBudgetOverrides(current, { minGapMs: 250 }).minGapMs, 250);
});
