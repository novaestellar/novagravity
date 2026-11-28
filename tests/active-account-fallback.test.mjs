import test from 'node:test';
import assert from 'node:assert/strict';

import { activeAccount, selectActiveAccount } from '../src/data/antigravity.mjs';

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
