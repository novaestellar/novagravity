import test from 'node:test';
import assert from 'node:assert/strict';

import { checkAccountStatuses, summarizeStatusCheck } from '../src/data/status-checker.mjs';

// The checker talks to Google through two injected functions so the test can
// drive every branch without a network call:
//
//   refreshToken(email) -> access token, or throws
//   loadAssist(token)   -> the loadCodeAssist payload
//
// That keeps the rule "a clean status clears a stale ban" provable without
// a live account.

function makeVault(accounts) {
  return { accounts, activeIndex: 0 };
}

test('an_account_that_google_unbanned_is_released', async () => {
  const account = {
    id: 'a1',
    email: 'released@example.test',
    refreshToken: 'token',
    enabled: false,
    blockedReason: 'TOS_VIOLATION'
  };
  const vault = makeVault([account]);

  const result = await checkAccountStatuses(vault, {
    refreshToken: async () => 'access-token',
    loadAssist: async () => ({
      currentTier: { id: 'free-tier', name: 'Antigravity' },
      paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
      ineligibleTiers: []
    }),
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(result.checked, 1);
  assert.equal(result.accounts[0].state, 'ok');
  assert.equal(account.blockedReason, undefined);
  assert.equal(account.enabled, true);
});

test('a_suspended_account_is_disabled_and_never_retried_in_the_same_pass', async () => {
  const account = {
    id: 'a1',
    email: 'banned@example.test',
    refreshToken: 'token',
    enabled: true
  };
  const vault = makeVault([account]);

  const result = await checkAccountStatuses(vault, {
    refreshToken: async () => 'access-token',
    loadAssist: async () => ({
      currentTier: { id: 'free-tier', name: 'Antigravity' },
      paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
      ineligibleTiers: [{ reasonCode: 'TOS_VIOLATION' }]
    }),
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(result.accounts[0].state, 'suspended');
  assert.equal(account.blockedReason, 'TOS_VIOLATION');
  assert.equal(account.enabled, false);
});

test('a_verification_gate_keeps_the_account_enabled', async () => {
  const account = { id: 'a1', email: 'v@example.test', refreshToken: 'token', enabled: true };
  const vault = makeVault([account]);

  await checkAccountStatuses(vault, {
    refreshToken: async () => 'access-token',
    loadAssist: async () => ({
      currentTier: { id: 'standard-tier', name: 'Antigravity' },
      paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro · Trial' },
      ineligibleTiers: [{ reasonCode: 'VALIDATION_REQUIRED' }],
      manageSubscriptionUri: 'https://accounts.google.com/verify'
    }),
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(account.blockedReason, 'VALIDATION_REQUIRED');
  assert.equal(account.enabled, true);
  assert.equal(account.verificationUrl, 'https://accounts.google.com/verify');
});

test('a_dead_refresh_token_is_reported_without_disabling_the_account', async () => {
  // invalid_grant means the credential is gone, not that Google banned the
  // account. The account needs a fresh sign-in, which is a different fix
  // from a ToS ban, and the distinction has to survive in the report.
  const account = { id: 'a1', email: 'dead@example.test', refreshToken: 'token', enabled: true };
  const vault = makeVault([account]);

  const result = await checkAccountStatuses(vault, {
    refreshToken: async () => {
      const error = new Error('invalid_grant');
      error.code = 'invalid_grant';
      throw error;
    },
    loadAssist: async () => ({}),
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(result.accounts[0].state, 'credential-dead');
  assert.equal(account.blockedReason, undefined);
  assert.equal(account.enabled, true);
});

test('one_account_failing_does_not_stop_the_others', async () => {
  const vault = makeVault([
    { id: 'a1', email: 'broken@example.test', refreshToken: 'token' },
    { id: 'a2', email: 'fine@example.test', refreshToken: 'token' }
  ]);

  const result = await checkAccountStatuses(vault, {
    refreshToken: async (email) => {
      if (email === 'broken@example.test') throw new Error('network down');
      return 'access-token';
    },
    loadAssist: async () => ({
      currentTier: { id: 'free-tier', name: 'Antigravity' },
      paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
      ineligibleTiers: []
    }),
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(result.checked, 2);
  assert.equal(result.accounts.find((a) => a.email === 'fine@example.test').state, 'ok');
});

test('a_paid_account_is_marked_paid_and_a_trial_account_trial', async () => {
  const vault = makeVault([
    { id: 'a1', email: 'paid@example.test', refreshToken: 'token' },
    { id: 'a2', email: 'trial@example.test', refreshToken: 'token' }
  ]);

  const names = {
    'paid@example.test': 'Google AI Pro',
    'trial@example.test': 'Google AI Pro · Trial'
  };

  await checkAccountStatuses(vault, {
    refreshToken: async () => 'access-token',
    loadAssist: async (token, email) => ({
      currentTier: { id: 'free-tier', name: 'Antigravity' },
      paidTier: { id: 'g1-pro-tier', name: names[email] },
      ineligibleTiers: []
    }),
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  assert.equal(vault.accounts[0].subscriptionStatus, 'paid');
  assert.equal(vault.accounts[0].tierClass, 'full-pro');
  assert.equal(vault.accounts[1].subscriptionStatus, 'trial');
  assert.equal(vault.accounts[1].tierClass, 'trial');
});

test('the_summary_counts_the_states_it_saw', async () => {
  const vault = makeVault([
    { id: 'a1', email: 'ok@example.test', refreshToken: 'token' },
    { id: 'a2', email: 'verify@example.test', refreshToken: 'token' },
    { id: 'a3', email: 'suspended@example.test', refreshToken: 'token' }
  ]);

  const payloads = {
    'ok@example.test': { currentTier: { id: 'free-tier', name: 'Antigravity' }, paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' }, ineligibleTiers: [] },
    'verify@example.test': { currentTier: { id: 'free-tier', name: 'Antigravity' }, paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' }, ineligibleTiers: [{ reasonCode: 'VALIDATION_REQUIRED' }] },
    'suspended@example.test': { currentTier: { id: 'free-tier', name: 'Antigravity' }, paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' }, ineligibleTiers: [{ reasonCode: 'TOS_VIOLATION' }] }
  };

  const result = await checkAccountStatuses(vault, {
    refreshToken: async (email) => 'access-token',
    loadAssist: async (token, email) => payloads[email],
    now: Date.parse('2026-12-08T09:00:00.000Z')
  });

  const summary = summarizeStatusCheck(result);
  assert.equal(summary.ok, 1);
  assert.equal(summary.verify, 1);
  assert.equal(summary.suspended, 1);
  assert.equal(summary.total, 3);
});

test('an_account_is_only_checked_when_it_is_due', async () => {
  const now = Date.parse('2026-12-08T09:00:00.000Z');
  const vault = makeVault([
    { id: 'a1', email: 'fresh@example.test', refreshToken: 'token', statusCheckedAt: new Date(now - 1000).toISOString() },
    { id: 'a2', email: 'due@example.test', refreshToken: 'token' }
  ]);

  let calls = 0;
  const result = await checkAccountStatuses(vault, {
    refreshToken: async () => {
      calls += 1;
      return 'access-token';
    },
    loadAssist: async () => ({
      currentTier: { id: 'free-tier', name: 'Antigravity' },
      paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
      ineligibleTiers: []
    }),
    now,
    intervalMs: 10 * 60 * 1000
  });

  assert.equal(calls, 1);
  assert.equal(result.checked, 1);
  assert.equal(result.accounts[0].email, 'due@example.test');
});
