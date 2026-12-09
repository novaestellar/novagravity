import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const js = await fs.readFile('public/assets/app.js', 'utf-8');

// The accounts page used to carry two account tables: one out of the vault
// and one out of the swap daemon. They answered different questions about
// the same accounts, so the page showed two lists of the same six accounts.
//
// One table now: the vault's view of the account, with the daemon's live
// quota added to it. The swap log stays, because it is a history rather than
// a state.

test('the_accounts_page_has_one_account_table', () => {
  // The live panel used to carry a second table of the same accounts. Now
  // the one table carries the daemon's quota as a column.
  const accounts = js.slice(js.indexOf('function renderAccounts()'), js.indexOf('function quotaAgeState()'));
  const tables = (accounts.match(/<thead>/g) || []).length;
  assert.equal(tables, 1, 'the accounts page must have one account table');

  // The live panel must not list the accounts again. The swap log stays: it
  // is a history, not a second view of the same accounts.
  const swap = js.slice(js.indexOf('function renderSwapPanel()'), js.indexOf('function renderAccounts()'));
  assert.doesNotMatch(swap, /t\('swap_quota'\)/, 'the live panel must not carry an account quota column');
  assert.doesNotMatch(swap, /t\('swap_eligible'\)/, 'the live panel must not carry an eligibility column');
});

test('the_account_table_carries_the_live_quota_column', () => {
  assert.match(js, /t\('swap_quota'\)/, 'the account table must show the live quota');
});

test('the_swap_log_is_still_shown', () => {
  assert.match(js, /swapLog/, 'the swap log must stay');
});

test('the_live_quota_is_taken_from_the_daemon_and_the_vault_alone', () => {
  // The vault knows which accounts exist and what state they are in. The
  // daemon knows the quota. Neither alone is enough, so the row has to read
  // both.
  assert.match(js, /liveQuota/, 'the row must read the daemon quota');
});

test('an_account_with_no_daemon_quota_still_renders', () => {
  // The daemon may be down. The account is still there; only the quota is
  // unknown.
  assert.match(js, /swap_quota_unknown/, 'an unknown quota must have a label');
});
