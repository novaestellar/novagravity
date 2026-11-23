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
  assert.ok(js.includes('weeklyQuota'));
  assert.ok(js.includes('usage_empty'));
});

test('overview_combines_quota_windows_and_model_details_in_one_meter_panel', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('data-quota-panel="1"'), 'missing unified quota panel');
  assert.ok(js.includes('data-quota-model-list="1"'), 'missing per-model quota list');
  assert.ok(js.includes('id="rateChart"'), 'the 5-hour quota needs a chart');
  assert.ok(js.includes('id="weeklyChart"'), 'the weekly quota needs a chart');
  assert.ok(js.includes('renderQuotaCharts'), 'quota charts must be drawn from one renderer');
  assert.equal(js.includes("<h2>${t('weekly_title')}</h2>"), false, 'weekly quota must stay inside the unified panel');
  assert.equal(js.includes("<h2>${t('quota_detail_title')}</h2>"), false, 'separate quota details card is removed');
  assert.equal(js.includes("<h2>${t('accounts_summary')}</h2>"), false, 'pool summary stays on Accounts');
});

test('notices_are_collapsed_into_an_accordion', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  const css = await fs.readFile('public/assets/app.css', 'utf-8');
  assert.ok(js.includes('notice-accordion'), 'notices must render as a details accordion');
  assert.ok(js.includes('<details'), 'accordion needs a details element');
  assert.ok(js.includes('<summary'), 'accordion needs a summary toggle');
  assert.ok(css.includes('.notice-accordion'), 'accordion needs styling');
});

test('model_check_results_render_one_card_per_row', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  const css = await fs.readFile('public/assets/app.css', 'utf-8');
  assert.ok(js.includes('id="pgThread"'), 'missing single-column chat host');
  assert.ok(js.includes('renderChatColumn'), 'missing card renderer');
  assert.ok(js.includes('class="chat-card"'), 'each result must be its own card');
  assert.ok(css.includes('.chat-col'), 'chat column must be a vertical flex layout');
  assert.ok(css.includes('flex-direction: column'), 'chat column must not be a grid');
  assert.equal(js.includes('pgOutput'), false, 'the old single <pre> output must be gone');
});

test('rate_bars_are_labelled_as_remaining_quota_not_usage', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('rate_all_full'), 'must explain a 100% bar');
  assert.ok(js.includes('rate_partial'), 'must explain partial bars');
  assert.equal(/no request has been served yet/i.test(js), false, 'must not claim bars are 100% because nothing ran');
  assert.equal(/will decrement once requests are processed/i.test(js), false, 'must not promise a decrement that the API may not report');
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
