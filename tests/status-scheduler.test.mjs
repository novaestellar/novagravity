import test from 'node:test';
import assert from 'node:assert/strict';

import { statusCheckIntervalMs, shouldCheckAccount, planStatusChecks } from '../src/data/status-scheduler.mjs';

test('the_status_interval_is_long_enough_to_be_free', () => {
  // loadCodeAssist is free, but it is still a request to Google per account.
  // A minute of polling across six accounts is a usage pattern no real IDE
  // produces.
  assert.ok(statusCheckIntervalMs() >= 10 * 60 * 1000, 'interval must be at least 10 minutes');
});

test('a_freshly_checked_account_is_skipped', () => {
  const now = Date.parse('2026-12-08T09:00:00.000Z');
  const account = { email: 'a@example.test', statusCheckedAt: new Date(now - 60_000).toISOString() };

  assert.equal(shouldCheckAccount(account, { now, intervalMs: 10 * 60 * 1000 }), false);
});

test('an_account_never_checked_is_due', () => {
  const now = Date.parse('2026-12-08T09:00:00.000Z');
  const account = { email: 'a@example.test', refreshToken: 'token' };

  assert.equal(shouldCheckAccount(account, { now, intervalMs: 10 * 60 * 1000 }), true);
});

test('a_stale_account_is_due', () => {
  const now = Date.parse('2026-12-08T09:00:00.000Z');
  const account = { email: 'a@example.test', refreshToken: 'token', statusCheckedAt: new Date(now - 30 * 60 * 1000).toISOString() };

  assert.equal(shouldCheckAccount(account, { now, intervalMs: 10 * 60 * 1000 }), true);
});

test('the_plan_covers_every_account_that_is_due', () => {
  const now = Date.parse('2026-12-08T09:00:00.000Z');
  const accounts = [
    { email: 'fresh@example.test', refreshToken: 'token', statusCheckedAt: new Date(now - 1000).toISOString() },
    { email: 'stale@example.test', refreshToken: 'token', statusCheckedAt: new Date(now - 60 * 60_000).toISOString() },
    { email: 'never@example.test', refreshToken: 'token' }
  ];

  const plan = planStatusChecks(accounts, { now, intervalMs: 10 * 60 * 1000 });

  assert.deepEqual(plan.map((a) => a.email), ['stale@example.test', 'never@example.test']);
});

test('a_suspended_account_is_still_checked_so_it_can_be_released', () => {
  // The whole point of the scheduler: a banned account that Google unbans
  // must come back without the user editing a file by hand.
  const now = Date.parse('2026-12-08T09:00:00.000Z');
  const account = {
    email: 'banned@example.test',
    refreshToken: 'token',
    enabled: false,
    blockedReason: 'TOS_VIOLATION',
    statusCheckedAt: new Date(now - 60 * 60_000).toISOString()
  };

  assert.equal(shouldCheckAccount(account, { now, intervalMs: 10 * 60 * 1000 }), true);
});

test('an_account_without_a_refresh_token_is_skipped', () => {
  const now = Date.parse('2026-12-08T09:00:00.000Z');
  const account = { email: 'dead@example.test' };

  assert.equal(shouldCheckAccount(account, { now, intervalMs: 10 * 60 * 1000 }), false);
});

test('the_plan_ignores_accounts_without_a_refresh_token', () => {
  const now = Date.parse('2026-12-08T09:00:00.000Z');
  const accounts = [
    { email: 'live@example.test', refreshToken: 'token' },
    { email: 'dead@example.test' }
  ];

  const plan = planStatusChecks(accounts, { now, intervalMs: 10 * 60 * 1000 });

  assert.deepEqual(plan.map((a) => a.email), ['live@example.test']);
});
