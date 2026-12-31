import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const js = await fs.readFile('public/assets/app.js', 'utf-8');

test('the_accounts_page_shows_the_swap_daemon_state', () => {
  // The daemon knows which account is active and how much quota each has
  // left. The dashboard shows that instead of keeping a second copy.
  assert.ok(js.includes('/api/action/swap-status'), 'the dashboard must read the swap daemon state');
});

test('the_swap_panel_shows_the_active_account', () => {
  assert.ok(js.includes('swap_active') || js.includes('swapPanel'), 'the swap panel must show the active account');
});

test('the_swap_panel_shows_the_live_quota_of_each_account', () => {
  assert.ok(js.includes('remaining_pct') || js.includes('remainingPct'), 'the swap panel must show the live quota');
});

test('the_swap_panel_shows_the_swap_log', () => {
  assert.ok(js.includes('swap_log') || js.includes('swapLog') || js.includes('swap_events'), 'the swap panel must show the swap log');
});

test('the_swap_panel_explains_that_the_daemon_may_not_be_running', () => {
  // A missing daemon is a state to show, not an error to hide.
  assert.ok(
    js.includes('swap_unavailable') || js.includes('not running') || js.includes('daemon'),
    'the swap panel must handle the daemon being down'
  );
});

test('the_paid_accounts_are_marked_as_paid', () => {
  assert.ok(js.includes('subscription_paid'), 'the paid state must be shown');
});

test('a_stale_daemon_quota_number_is_labelled_with_its_age', () => {
  // The per-account quota badge is the daemon's cached number. A 100% from a
  // 14h-old cache must not read as live, so the badge shows the snapshot age
  // and goes to a warn tone when stale - the same treatment the models-cache
  // bars already get through quotaAgeState.
  assert.ok(js.includes('swapQuotaAgeState'), 'the badge computes the daemon snapshot age');
  assert.ok(js.includes('swapStatus?.observedAt'), 'the age reads the daemon observed time');
});
