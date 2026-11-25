import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');

test('the_settings_page_can_check_whether_the_proxy_is_alive', () => {
  assert.match(appJs, /async function checkEgressProxy\(btn\)/);
  assert.match(appJs, /\/api\/action\/proxy-health/);
  assert.match(appJs, /id="egressProxyStatus"/);
});

test('the_proxy_check_reports_ready_or_unreachable', () => {
  assert.match(appJs, /egress_proxy_ready/);
  assert.match(appJs, /egress_proxy_unreachable/);
});

test('the_proxy_check_button_sits_next_to_the_proxy_address_field', () => {
  const start = appJs.indexOf('function renderSettings()');
  const end = appJs.indexOf('function renderContent()', start);
  const body = appJs.slice(start, end);
  assert.match(body, /id="setEgressProxyUrl"/);
  assert.match(body, /onclick="checkEgressProxy\(this\)"/);
});
