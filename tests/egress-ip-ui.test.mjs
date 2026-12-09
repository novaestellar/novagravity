import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const appJs = await fs.readFile('public/assets/app.js', 'utf-8');
const appCss = await fs.readFile('public/assets/app.css', 'utf-8');

const accountsStart = appJs.indexOf('function accountRows(');
const accountsEnd = appJs.indexOf('function renderOverview()', accountsStart);
const accountsBody = appJs.slice(accountsStart, accountsEnd);

const renderStart = appJs.indexOf('function renderAccounts()');
const renderEnd = appJs.indexOf('function quotaAgeState()', renderStart);
const renderBody = appJs.slice(renderStart, renderEnd);

// The egress measurement reported the address novagravity used per account.
// In the agent path the agent makes the connection, so there is no
// per-account address left to measure, and the panel goes with it.
//
// These tests lock that decision in, so it cannot come back by accident.

test('the_account_table_no_longer_shows_an_egress_ip', () => {
  assert.doesNotMatch(accountsBody, /egressIp/, 'the account rows must not render an egress IP');
});

test('the_accounts_page_no_longer_has_a_measure_control', () => {
  assert.doesNotMatch(renderBody, /measureEgressIps/, 'the measure button must be gone');
  assert.doesNotMatch(appJs, /async function measureEgressIps\(/, 'the handler must be gone');
});

test('the_accounts_page_no_longer_reports_shared_addresses', () => {
  assert.doesNotMatch(renderBody, /egressDuplicatePanel\(\)/, 'the duplicate report must be gone');
  assert.doesNotMatch(appJs, /function egressDuplicatePanel\(/, 'the panel must be gone');
});

test('the_account_table_header_no_longer_has_an_egress_column', () => {
  assert.doesNotMatch(renderBody, /t\('egress_ip'\)/, 'the table needs no egress IP column');
});

test('the_proxy_settings_stay_because_the_legacy_path_still_uses_them', () => {
  // The measurement is gone, but the proxy configuration is not: the legacy
  // request path still routes through it.
  assert.match(appJs, /setEgressProxySource/, 'the proxy settings must stay');
  assert.match(appJs, /checkEgressProxy/, 'the proxy check must stay');
});
