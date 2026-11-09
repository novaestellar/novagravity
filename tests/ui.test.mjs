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
  for (const view of ['overview', 'accounts', 'models', 'playground', 'activity', 'settings']) {
    assert.ok(js.includes(view), `missing view ${view}`);
  }
});

test('playground_warns_before_quota_use', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('pgConsent'));
  assert.ok(js.includes('quota_warning'));
});

test('dashboard_is_strictly_bilingual_english_and_chinese_no_indonesian', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('en: {'));
  assert.ok(js.includes('zh: {'));
  assert.equal(js.includes('id: {\n    overview'), false, 'Indonesian locale object must not exist');
  assert.equal(js.includes("language: 'ID · EN · 文'"), false);
  assert.ok(js.includes('cycleLang'));
  const html = await fs.readFile('public/index.html', 'utf-8');
  assert.ok(html.includes("localStorage.getItem('novagravity_lang')"));
  assert.equal(html.includes('ID ·'), false, 'ID selector label must not exist');
  assert.equal(html.includes('· ID'), false, 'ID selector label must not exist');
});

test('overview_charts_show_rate_limit_and_usage_not_flat_quota', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('rateChart'));
  assert.ok(js.includes('usageChart'));
  assert.ok(js.includes('quotaGroups'));
  assert.ok(js.includes('usage_empty'));
});

test('verification_can_be_opened_from_dashboard', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('openVerification'));
  assert.ok(js.includes('verify_title'));
  assert.ok(js.includes('/api/action/verify-status'));
  assert.ok(js.includes('/api/action/oauth-start'));
});

test('no_google_client_credentials_are_hardcoded', async () => {
  const files = await fs.readdir('src', { recursive: true });
  for (const file of files) {
    if (!file.endsWith('.mjs') && !file.endsWith('.js') && !file.endsWith('.json')) continue;
    const content = await fs.readFile(`src/${file}`, 'utf-8');
    assert.equal(content.includes('apps.googleusercontent.com'), false, `hardcoded client id in ${file}`);
    assert.equal(content.includes('GOCSPX-'), false, `hardcoded client secret in ${file}`);
  }
});
