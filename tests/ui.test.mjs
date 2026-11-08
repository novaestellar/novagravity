import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('renders_lowercase_product_brand', async () => {
  const html = await fs.readFile('public/index.html', 'utf-8');
  assert.ok(html.includes('novagravity'));
  assert.equal(html.includes('NovaGravity'), false);
});

test('renders_novamini_favicon', async () => {
  const html = await fs.readFile('public/index.html', 'utf-8');
  assert.ok(html.includes('assets/brand/icon-64.png'));
});

test('app_js_includes_all_six_views', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('overview'));
  assert.ok(js.includes('accounts'));
  assert.ok(js.includes('models'));
  assert.ok(js.includes('playground'));
  assert.ok(js.includes('activity'));
  assert.ok(js.includes('settings'));
});

test('playground_warns_before_quota_use', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('pgConsent'));
  assert.ok(js.includes('peringatan kuota'));
});
