import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');

const settingsStart = appJs.indexOf('function renderSettings()');
const settingsEnd = appJs.indexOf('function renderContent()', settingsStart);
const settingsBody = appJs.slice(settingsStart, settingsEnd);

test('the_settings_page_offers_the_three_proxy_sources', () => {
  assert.match(settingsBody, /id="setEgressProxySource"/, 'the dropdown needs an id');
  // The option list is driven by EGRESS_PROXY_SOURCES, so the ids live there
  // rather than inline in the markup.
  const sourceStart = appJs.indexOf('const EGRESS_PROXY_SOURCES = [');
  const sourceEnd = appJs.indexOf('];', sourceStart);
  const sourceBody = appJs.slice(sourceStart, sourceEnd);
  assert.match(sourceBody, /id: 'sticky-session'/, 'the sticky option must be offered');
  assert.match(sourceBody, /id: 'rotating-shared'/, 'the rotating option must be offered');
  assert.match(sourceBody, /id: 'per-account'/, 'the per-account option must be offered');
  assert.match(settingsBody, /EGRESS_PROXY_SOURCES\.map\(/, 'the dropdown must render every source');
});

test('the_settings_page_explains_what_each_source_does', () => {
  assert.match(settingsBody, /egressProxyHint/, 'each option needs an explanation');
  assert.match(appJs, /function egressProxyHint\(/);
});

test('the_settings_page_has_a_field_for_the_proxy_url', () => {
  assert.match(settingsBody, /id="setEgressProxyUrl"/);
});

test('saving_the_settings_sends_the_proxy_choice', () => {
  const saveStart = appJs.indexOf('async function saveSettings()');
  const saveEnd = appJs.indexOf('\n}', saveStart);
  const saveBody = appJs.slice(saveStart, saveEnd);
  assert.match(saveBody, /setEgressProxySource/, 'the chosen source must be sent');
  assert.match(saveBody, /setEgressProxyUrl/, 'the proxy url must be sent');
  assert.match(saveBody, /egressProxySource,\s*egressProxyUrl/, 'both proxy fields must reach the server');
});

test('the_accounts_page_says_which_proxy_source_is_active', () => {
  const accountsStart = appJs.indexOf('function renderAccounts()');
  const accountsEnd = appJs.indexOf('function quotaAgeState()', accountsStart);
  const accountsBody = appJs.slice(accountsStart, accountsEnd);
  assert.match(accountsBody, /egressProxySource/, 'the accounts page must show the active source');
});
