import test from 'node:test';
import assert from 'node:assert/strict';

import { isAccountEligible, markAccountProbeResult } from '../src/data/antigravity.mjs';

function vaultWith(account) {
  return {
    accounts: [account],
    activeIndex: 0
  };
}

test('a_TOS_blocked_account_is_not_eligible_even_if_enabled', () => {
  const account = {
    id: 'tos-1',
    email: 'tos@example.test',
    refreshToken: 'refresh-token-fixture',
    enabled: true,
    blockedReason: 'TOS_VIOLATION'
  };

  assert.equal(isAccountEligible(account, 'gemini-3.8-flash-low'), false);
});

test('recording_a_TOS_block_disables_the_account_for_future_selection', () => {
  const account = {
    id: 'tos-2',
    email: 'tos2@example.test',
    refreshToken: 'refresh-token-fixture',
    enabled: true
  };
  const vault = vaultWith(account);

  markAccountProbeResult(vault, account, {
    http: 403,
    reason: 'TOS_VIOLATION',
    model: 'gemini-3.8-flash-low',
    now: Date.parse('2026-11-27T01:00:00.000Z')
  });

  assert.equal(account.blockedReason, 'TOS_VIOLATION');
  assert.equal(account.enabled, false);
  assert.equal(isAccountEligible(account, 'gemini-3.8-flash-low'), false);
});

test('recording_a_non_TOS_failure_does_not_disable_a_healthy_account', () => {
  const account = {
    id: 'other-1',
    email: 'other@example.test',
    refreshToken: 'refresh-token-fixture',
    enabled: true
  };
  const vault = vaultWith(account);

  markAccountProbeResult(vault, account, {
    http: 503,
    reason: 'CAPACITY',
    model: 'gemini-3.8-flash-low',
    now: Date.parse('2026-11-27T01:00:00.000Z')
  });

  assert.equal(account.enabled, true);
  assert.equal(account.blockedReason, undefined);
});
