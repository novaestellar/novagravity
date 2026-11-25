import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');

test('the_settings_form_shows_the_masked_proxy_address', () => {
  // The settings response masks the proxy URL, so the form shows the mask.
  const start = appJs.indexOf('function renderSettings()');
  const end = appJs.indexOf('function renderContent()', start);
  const body = appJs.slice(start, end);
  assert.match(body, /state\.settings\?\.egressProxyUrl\b/, 'the form reads the masked value');
  assert.doesNotMatch(body, /egressProxyUrlReal/, 'the form must not expect a raw value the API never sends');
});

test('saving_the_form_sends_the_url_from_the_input_field', () => {
  const saveStart = appJs.indexOf('async function saveSettings()');
  const saveEnd = appJs.indexOf('\n}', saveStart);
  const saveBody = appJs.slice(saveStart, saveEnd);
  assert.match(saveBody, /getElementById\('setEgressProxyUrl'\)/, 'the url comes from the input');
  assert.match(saveBody, /egressProxyUrl\b/, 'the url must be sent');
});
