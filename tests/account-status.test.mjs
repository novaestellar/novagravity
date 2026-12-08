import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyTier,
  accountStatusFromAssist,
  applyAccountStatus,
  isAccountSuspendedReason
} from '../src/data/account-status.mjs';

// loadCodeAssist answers "what is this account entitled to right now".
// The tier name is the only field that separates a paid account from a
// trial one: both carry the g1-pro-tier id, but only a paid account has a
// name without the "Trial" suffix.
const FULL_PRO = {
  currentTier: { id: 'free-tier', name: 'Antigravity' },
  paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
  allowedTiers: [
    { id: 'free-tier', name: 'Antigravity' },
    { id: 'standard-tier', name: 'Antigravity' }
  ],
  ineligibleTiers: []
};

const TRIAL = {
  currentTier: { id: 'free-tier', name: 'Antigravity' },
  paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro · Trial' },
  allowedTiers: [
    { id: 'free-tier', name: 'Antigravity' },
    { id: 'standard-tier', name: 'Antigravity' }
  ],
  ineligibleTiers: []
};

const VERIFY = {
  currentTier: { id: 'standard-tier', name: 'Antigravity' },
  paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro · Trial' },
  allowedTiers: [{ id: 'standard-tier', name: 'Antigravity' }],
  ineligibleTiers: [{ reasonCode: 'VALIDATION_REQUIRED' }],
  manageSubscriptionUri: 'https://accounts.google.com/verify'
};

const SUSPENDED = {
  currentTier: { id: 'free-tier', name: 'Antigravity' },
  paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
  ineligibleTiers: [{ reasonCode: 'TOS_VIOLATION' }]
};

test('a_paid_tier_name_is_recognised_as_full_pro', () => {
  assert.equal(classifyTier(FULL_PRO), 'full-pro');
});

test('a_trial_tier_name_is_not_full_pro', () => {
  assert.equal(classifyTier(TRIAL), 'trial');
});

test('a_free_account_with_no_paid_tier_is_free', () => {
  assert.equal(classifyTier({ currentTier: { id: 'free-tier', name: 'Antigravity' } }), 'free');
});

test('the_tier_id_alone_does_not_distinguish_paid_from_trial', () => {
  // Both carry g1-pro-tier. Only the name tells them apart, so a classifier
  // that keys off the id would report every account as full Pro.
  assert.equal(FULL_PRO.paidTier.id, TRIAL.paidTier.id);
  assert.notEqual(classifyTier(FULL_PRO), classifyTier(TRIAL));
});

test('an_account_with_no_ineligible_tiers_is_ok', () => {
  const status = accountStatusFromAssist(FULL_PRO);
  assert.equal(status.state, 'ok');
  assert.equal(status.tier, 'full-pro');
  assert.equal(status.blockedReason, undefined);
});

test('a_verification_gate_is_reported_as_verify_not_as_a_ban', () => {
  const status = accountStatusFromAssist(VERIFY);
  assert.equal(status.state, 'verify');
  assert.equal(status.blockedReason, 'VALIDATION_REQUIRED');
  assert.equal(status.verificationUrl, 'https://accounts.google.com/verify');
});

test('a_TOS_reason_is_reported_as_suspended', () => {
  const status = accountStatusFromAssist(SUSPENDED);
  assert.equal(status.state, 'suspended');
  assert.equal(status.blockedReason, 'TOS_VIOLATION');
});

test('a_suspended_reason_is_recognised_from_its_reason_code', () => {
  assert.equal(isAccountSuspendedReason('TOS_VIOLATION'), true);
  assert.equal(isAccountSuspendedReason('SUSPENDED'), true);
  assert.equal(isAccountSuspendedReason('VALIDATION_REQUIRED'), false);
});

test('applying_a_clean_status_clears_a_stale_block_flag', () => {
  // The flag was written once and never re-validated, so an account Google
  // unbanned kept rendering as blocked forever.
  const account = {
    id: 'stale-1',
    email: 'stale@example.test',
    enabled: false,
    blockedReason: 'TOS_VIOLATION',
    blockedAt: Date.parse('2026-11-26T00:42:58.670Z')
  };

  applyAccountStatus(account, accountStatusFromAssist(FULL_PRO), {
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(account.blockedReason, undefined);
  assert.equal(account.blockedAt, undefined);
  assert.equal(account.enabled, true);
});

test('applying_a_verification_status_keeps_the_account_enabled', () => {
  // A verification gate is a human task, not a ban. Disabling the account
  // would take capacity away for a problem the owner can fix.
  const account = { id: 'verify-1', email: 'v@example.test', enabled: true };

  applyAccountStatus(account, accountStatusFromAssist(VERIFY), {
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(account.blockedReason, 'VALIDATION_REQUIRED');
  assert.equal(account.verificationRequired, true);
  assert.equal(account.verificationUrl, 'https://accounts.google.com/verify');
  assert.equal(account.enabled, true);
});

test('applying_a_suspended_status_disables_the_account', () => {
  const account = { id: 'susp-1', email: 's@example.test', enabled: true };

  applyAccountStatus(account, accountStatusFromAssist(SUSPENDED), {
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(account.blockedReason, 'TOS_VIOLATION');
  assert.equal(account.enabled, false);
});

test('applying_a_status_records_the_paid_tier_for_the_dashboard', () => {
  const account = { id: 'tier-1', email: 't@example.test', enabled: true };

  applyAccountStatus(account, accountStatusFromAssist(TRIAL), {
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(account.paidTier, 'Google AI Pro · Trial');
  assert.equal(account.paidTierId, 'g1-pro-tier');
  assert.equal(account.tierClass, 'trial');
  assert.equal(account.subscriptionStatus, 'trial');
});

test('a_full_pro_account_is_marked_as_paid_not_trial', () => {
  const account = { id: 'tier-2', email: 't2@example.test', enabled: true };

  applyAccountStatus(account, accountStatusFromAssist(FULL_PRO), {
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(account.tierClass, 'full-pro');
  assert.equal(account.subscriptionStatus, 'paid');
});

test('the_status_keeps_a_probe_timestamp_so_the_dashboard_can_show_age', () => {
  const account = { id: 'ts-1', email: 'ts@example.test', enabled: true };
  const now = Date.parse('2026-12-08T09:00:00.000Z');

  applyAccountStatus(account, accountStatusFromAssist(FULL_PRO), { now });

  assert.equal(account.statusCheckedAt, new Date(now).toISOString());
});
