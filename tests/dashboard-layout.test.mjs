import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const js = await fs.readFile('public/assets/app.js', 'utf-8');

test('the_account_buttons_sit_together_in_one_group', () => {
  // The panel heading is a flex row with space-between, so a heading plus
  // four loose buttons spread them across the whole width.
  assert.ok(js.includes('panel-actions'), 'the buttons must sit in one group');
});

test('the_measure_probe_and_check_buttons_are_grouped', () => {
  const group = js.slice(js.indexOf("probeAccounts(this)") - 400, js.indexOf("probeAccounts(this)") + 600);
  assert.ok(group.includes('panel-actions'), 'the account buttons must share one group');
});

test('the_quota_panel_is_not_on_the_overview', () => {
  // The quota panel is long: two windows plus a per-model list. It belongs
  // on the models page, where the catalog is, not on the overview.
  const overview = js.slice(js.indexOf('function renderOverview()'), js.indexOf('function renderQuotaPanel()'));
  assert.equal(overview.includes('data-quota-panel'), false, 'the overview must not carry the quota panel');
});

test('the_models_page_carries_the_quota_panel', () => {
  const models = js.slice(js.indexOf('function renderModels()'), js.indexOf('function renderPlayground()'));
  assert.ok(models.includes('renderQuotaPanel()'), 'the models page must carry the quota panel');
});

test('the_model_list_says_which_account_serves_it', () => {
  assert.ok(js.includes('servedBy'), 'the model list must name the account that serves it');
});

test('the_egress_panel_is_gone', () => {
  // The egress measurement measured the address novagravity used per
  // account. In the agent path the agent makes the connection, so there is
  // no per-account address left to measure.
  assert.equal(js.includes('measureEgressIps(this)'), false, 'the egress button must be gone');
});

test('the_duplicate_address_panel_is_gone', () => {
  assert.equal(js.includes('egress-duplicates'), false, 'the duplicate address panel must be gone');
});
