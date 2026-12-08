import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const js = await fs.readFile('public/assets/app.js', 'utf-8');
const html = await fs.readFile('public/index.html', 'utf-8');

test('the_account_table_shows_the_subscription_state', () => {
  // A paid account and a trial account both carry g1-pro-tier. Without this
  // column the dashboard could not tell which account actually has the paid
  // entitlements.
  assert.ok(js.includes('subscriptionStatus'), 'the account row must render the subscription state');
  assert.ok(js.includes('tierClass'), 'the account row must render the tier class');
});

test('the_paid_and_the_trial_state_are_shown_differently', () => {
  assert.ok(js.includes("'paid'") || js.includes('"paid"'), 'the paid state must be recognised');
  assert.ok(js.includes('trial'), 'the trial state must be recognised');
});

test('a_suspended_account_is_labelled_as_suspended_by_the_checker', () => {
  // The checker derives the state from Google, so the dashboard has to be
  // able to render it even when the legacy blockedReason flag is absent.
  assert.ok(js.includes('statusState'), 'the account row must render the checker state');
  assert.ok(js.includes('suspended'), 'the suspended state must be recognised');
});

test('the_account_table_has_a_subscription_column', () => {
  assert.ok(js.includes("t('subscription')"), 'the accounts table needs a subscription column');
});

test('the_dashboard_can_run_the_status_check_on_demand', () => {
  assert.ok(js.includes('/api/action/check-statuses'), 'the dashboard must be able to trigger the status check');
});

test('the_status_check_is_free_so_the_dashboard_says_so', () => {
  assert.ok(
    js.includes('no quota') || js.includes('免费') || js.includes('does not spend'),
    'the dashboard must explain that the status check costs no quota'
  );
});
