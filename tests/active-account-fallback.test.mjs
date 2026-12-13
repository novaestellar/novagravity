import test from 'node:test';
import assert from 'node:assert/strict';

import { activeAccount, fallbackAgentAccount, selectActiveAccount } from '../src/data/antigravity.mjs';

function vaultWith(accounts, activeIndex = 0) {
  return { accounts, activeIndex };
}

test('a TOS-blocked account is never returned as the active account', () => {
  // The fallback used to return accounts[activeIndex] without checking
  // eligibility, so a pool where every account was ineligible could hand
  // back a TOS-blocked account. That is one vault edit away from sending a
  // request to an account Google already suspended.
  const vault = vaultWith([
    {
      id: 'blocked-1',
      email: 'blocked@example.test',
      refreshToken: 'fixture-token',
      enabled: true,
      blockedReason: 'TOS_VIOLATION'
    }
  ], 0);

  const selected = selectActiveAccount(vault, '');
  assert.equal(selected, null, 'no account is eligible');

  const active = activeAccount(vault, '');
  assert.notEqual(active?.email, 'blocked@example.test', 'a TOS-blocked account must not be returned');
});

test('a verification-gated account is never returned as the active account', () => {
  const vault = vaultWith([
    {
      id: 'gated-1',
      email: 'gated@example.test',
      refreshToken: 'fixture-token',
      enabled: true,
      verificationRequired: true
    }
  ], 0);

  const active = activeAccount(vault, '');
  assert.notEqual(active?.email, 'gated@example.test', 'a verification-gated account must not be returned');
});

test('a disabled account is never returned as the active account', () => {
  const vault = vaultWith([
    {
      id: 'off-1',
      email: 'off@example.test',
      refreshToken: 'fixture-token',
      enabled: false
    }
  ], 0);

  const active = activeAccount(vault, '');
  assert.notEqual(active?.email, 'off@example.test', 'a disabled account must not be returned');
});

test('an eligible account is still returned', () => {
  const vault = vaultWith([
    {
      id: 'good-1',
      email: 'good@example.test',
      refreshToken: 'fixture-token',
      enabled: true
    }
  ], 0);

  const active = activeAccount(vault, '');
  assert.equal(active?.email, 'good@example.test');
});

test('an empty vault returns nothing rather than throwing', () => {
  assert.equal(activeAccount(vaultWith([]), ''), null);
  assert.equal(activeAccount(null, ''), null);
});

test('the agent fallback ignores a per-model cooldown but never a TOS block', () => {
  // In the agent path the credential is the CLI's, so a cooldown this
  // process recorded for a model must not refuse the request. The safety
  // gates are different: a blocked account is never used.
  const now = Date.now();
  const vault = vaultWith([
    {
      id: 'cooling-1',
      email: 'cooling@example.test',
      refreshToken: 'fixture-token',
      enabled: true,
      coolingDownUntil: now + 60_000,
      rateLimitResetTimes: { 'claude-opus-5-5-high': now + 60_000 }
    },
    {
      id: 'blocked-1',
      email: 'blocked@example.test',
      refreshToken: 'fixture-token',
      enabled: true,
      blockedReason: 'TOS_VIOLATION'
    },
    {
      id: 'gated-1',
      email: 'gated@example.test',
      refreshToken: 'fixture-token',
      enabled: true,
      verificationRequired: true
    }
  ], 0);

  // No account is eligible for the model, so the normal selection is empty.
  assert.equal(selectActiveAccount(vault, 'claude-opus-5-5-high', { now }), null);

  const fallback = fallbackAgentAccount(vault);
  assert.equal(fallback?.email, 'cooling@example.test', 'the model cooldown does not block the agent path');
  assert.notEqual(fallback?.email, 'blocked@example.test');
  assert.notEqual(fallback?.email, 'gated@example.test');
});

test('the agent fallback is empty when every account fails a safety gate', () => {
  const vault = vaultWith([
    { id: 'blocked-1', email: 'blocked@example.test', refreshToken: 'x', enabled: true, blockedReason: 'TOS_VIOLATION' },
    { id: 'gated-1', email: 'gated@example.test', refreshToken: 'x', enabled: true, verificationRequired: true },
    { id: 'off-1', email: 'off@example.test', refreshToken: 'x', enabled: false }
  ]);
  assert.equal(fallbackAgentAccount(vault), null);
});
