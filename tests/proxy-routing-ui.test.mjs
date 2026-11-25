import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');

const settingsStart = appJs.indexOf('function renderSettings()');
const settingsEnd = appJs.indexOf('function renderContent()', settingsStart);
const settingsBody = appJs.slice(settingsStart, settingsEnd);

test('the_settings_page_offers_the_proxy_routing_switch', () => {
  assert.match(settingsBody, /id="setEgressProxyRouting"/, 'the switch needs an id');
  assert.match(settingsBody, /type="checkbox"/, 'the switch is a checkbox');
});

test('the_switch_explains_that_routing_costs_a_network_hop', () => {
  assert.match(appJs, /egress_routing_on:/);
  assert.match(appJs, /egress_routing_off:/);
  assert.match(settingsBody, /egress_routing/, 'the settings page must explain the cost');
});

test('saving_the_settings_sends_the_routing_switch', () => {
  const saveStart = appJs.indexOf('async function saveSettings()');
  const saveEnd = appJs.indexOf('\n}', saveStart);
  const saveBody = appJs.slice(saveStart, saveEnd);
  assert.match(saveBody, /setEgressProxyRouting/, 'the switch must be read');
  assert.match(saveBody, /egressProxyRouting/, 'the switch must be sent');
});

test('the_accounts_page_shows_whether_the_traffic_is_routed', () => {
  const accountsStart = appJs.indexOf('function renderAccounts()');
  const accountsEnd = appJs.indexOf('function quotaAgeState()', accountsStart);
  const accountsBody = appJs.slice(accountsStart, accountsEnd);
  assert.match(accountsBody, /egressProxyRouting/, 'the accounts page must show the routing state');
});
