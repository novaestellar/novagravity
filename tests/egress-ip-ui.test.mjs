import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');
const appCss = await fs.readFile('public/assets/app.css', 'utf8');

const accountsStart = appJs.indexOf('function accountRows(');
const accountsEnd = appJs.indexOf('function renderOverview()', accountsStart);
const accountsBody = appJs.slice(accountsStart, accountsEnd);

const renderStart = appJs.indexOf('function renderAccounts()');
const renderEnd = appJs.indexOf('function quotaAgeState()', renderStart);
const renderBody = appJs.slice(renderStart, renderEnd);

test('the_account_table_shows_the_measured_egress_ip', () => {
  assert.match(accountsBody, /egressIp/, 'the account rows must render the egress IP');
  assert.match(accountsBody, /data-egress-ip/, 'the egress IP needs a hook the UI can update');
});

test('the_accounts_page_has_a_control_to_measure_the_egress_ips', () => {
  assert.match(renderBody, /onclick="measureEgressIps\(this\)"/);
  assert.match(appJs, /async function measureEgressIps\(btn\)/);
  assert.match(appJs, /\/api\/action\/egress-ip/);
});

test('the_accounts_page_reports_accounts_that_share_an_egress_ip', () => {
  assert.match(renderBody, /egressDuplicatePanel\(\)/, 'the page must render the duplicate report');
  assert.match(appJs, /function egressDuplicatePanel\(/);
  assert.match(appJs, /function egressDuplicateGroups\(/);
});

test('the_duplicate_panel_is_hidden_when_no_account_shares_an_ip', () => {
  assert.match(appJs, /id="egress-duplicates"[^>]*hidden/, 'the panel starts hidden');
});

test('the_egress_ip_column_is_part_of_the_account_table_header', () => {
  assert.match(renderBody, /t\('egress_ip'\)/, 'the table needs an egress IP column');
  assert.match(renderBody, /<th>/, 'the table header must render');
});

test('the_egress_ip_badges_use_the_existing_badge_vocabulary', () => {
  assert.match(accountsBody, /badge badge-warn/, 'a duplicated IP must be visible at a glance');
  assert.match(accountsBody, /badge badge-soft/, 'a measured IP needs a quiet variant');
});
