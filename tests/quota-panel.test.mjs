import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');
const appCss = await fs.readFile('public/assets/app.css', 'utf8');
// The quota panel lives in its own function now: it describes the catalog,
// so it sits on the models page next to it.
const renderStart = appJs.indexOf('function renderQuotaPanel()');
const renderEnd = appJs.indexOf('\nfunction renderAccounts()', renderStart);
const renderer = appJs.slice(renderStart, renderEnd).replace('function renderQuotaPanel()', 'globalThis.renderQuotaPanel = function renderQuotaPanel()');

function renderOverviewWithFixture({ quotaGroups, weeklyQuota, account = 'active@example.invalid', projectId = 'test-project' }) {
  const context = {
    state: {
      status: { quotaGroups, weeklyQuota, account, projectId, generatedAt: '2026-11-23T12:00:00.000Z' },
      activity: { summary: { total: 0, totalTokens: 0, ok: 0, fail: 0 } },
      charts: { rate: null, weekly: null, usage: null }
    },
    document: {
      documentElement: { getAttribute: () => 'en' },
      getElementById: () => null
    },
    Date,
    Number,
    escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, ''),
    rateGroupLabel: (group) => group.displayName || group.modelId || group.family,
    resetText: (value) => value || 'reset unknown',
    requestBanner: () => '',
    noticeBanner: () => '',
    accountRows: () => '',
    quotaAgeState: () => ({ stale: false }),
    t: (key) => ({
      rate_title: 'Quota', rate_sub: 'Remaining quota from Google Cloud Code',
      rate_account_sub: 'Snapshot for', rate_account_unknown: 'unknown account', rate_generated_at: 'snapshot taken',
      quota_never: 'Quota never synced', rate_empty: 'No 5-hour quota data available.', rate_all_full: '100% remaining',
      rate_partial: 'Remaining quota', quota_notice: 'Quota note', weekly_title: 'Weekly quota',
      weekly_sub: 'Account-tier usage', weekly_empty: 'Weekly quota unavailable', quota_detail_title: 'Quota details',
      quota_detail_sub: 'Per-model quota windows', models_count: 'models', model_id: 'model', quota: 'remaining quota',
      reset: 'reset', quota_5h_label: '5-hour remaining', quota_weekly_label: 'Weekly remaining', quota_no_weekly: 'Weekly quota unavailable',
      quota_5h_caption: 'Remaining quota - 5-hour window', quota_5h_full: 'All model groups have full remaining quota',
      quota_5h_mixed: 'Model-level remaining quota', quota_remaining: 'remaining', quota_reset_short: 'Resets',
      quota_weekly_caption: 'Remaining quota - weekly window', quota_lowest: 'Lowest',
      quota_5h_axis: '5-hour quota remaining', quota_weekly_axis: 'Weekly quota remaining',
      weekly_gemini: 'Gemini weekly', weekly_third_party: 'Claude & GPT weekly', weekly_full: 'Weekly window untouched',
      usage_title: 'Usage trend', usage_sub: 'Usage', usage_empty: 'No requests', request_count: 'requests',
      token_count: 'tokens', ok: 'ok', fail: 'failed', accounts_summary: 'Account Pool Summary', email: 'email',
      status: 'status', tier: 'plan', project: 'project', action: 'action', no_accounts: 'No accounts'
    })[key] || key
  };
  vm.runInNewContext(renderer, context);
  return context.renderQuotaPanel();
}

test('overview_combines_weekly_and_five_hour_quotas_in_one_panel', () => {
  const html = renderOverviewWithFixture({
    quotaGroups: [{ family: 'gemini-flash', modelId: 'gemini-3-flash', displayName: 'Gemini 3 Flash', remainingFraction: 0.64, resetTime: '2026-11-23T13:00:00Z', modelCount: 1 }],
    weeklyQuota: {
      gemini_weekly: { remainingFraction: 0.72, resetTime: '2026-11-29T00:00:00Z', displayName: 'Gemini Models' },
      third_party_weekly: { remainingFraction: 0.35, resetTime: '2026-11-29T00:00:00Z', displayName: 'Claude and GPT models' }
    }
  });

  assert.equal((html.match(/data-quota-panel="1"/g) || []).length, 1);
  assert.match(html, /id="weeklyChart"/);
  assert.match(html, /id="rateChart"/);
  assert.match(html, /id="weeklyLegend"/);
  assert.match(html, /id="rateLegend"/);
  assert.match(html, /data-quota-model-list="1"/);
  assert.match(html, /data-quota-account="1"/);
  assert.match(html, /data-quota-snapshot-time="1"/);
  assert.equal((html.match(/quota_detail_title/g) || []).length, 0);
  assert.equal((html.match(/accounts_summary/g) || []).length, 0);
});

test('quota_panel_keeps_weekly_inside_the_unified_panel', () => {
  const html = renderOverviewWithFixture({
    quotaGroups: [{ family: 'gemini-flash', modelId: 'gemini-3-flash', displayName: 'Gemini 3 Flash', remainingFraction: 0.64, resetTime: 'r', modelCount: 1 }],
    weeklyQuota: { gemini_weekly: { remainingFraction: 0.72, resetTime: 'r', displayName: 'Gemini Models' } }
  });
  const panel = html.split('data-quota-panel="1"')[1].split('</div>')[0];
  assert.match(html, /quota-section-weekly/);
  assert.match(html, /quota-section-fivehour/);
  assert.equal(html.includes('data-quota-weekly-list="1"'), false, 'the weekly list is now a chart');
});

test('five_hour_section_reports_the_lowest_remaining_model', () => {
  const html = renderOverviewWithFixture({
    quotaGroups: [
      { family: 'gemini-flash', modelId: 'gemini-3-flash', displayName: 'Gemini 3 Flash', remainingFraction: 0.64, resetTime: 'r', modelCount: 1 },
      { family: 'claude', modelId: null, displayName: 'Claude', remainingFraction: 0.19, resetTime: 'r', modelCount: 2 }
    ],
    weeklyQuota: {}
  });
  assert.match(html, /Lowest 19%/);
  assert.match(html, /quota_5h_mixed|Model-level remaining quota/);
});

test('full_quota_snapshot_is_reported_as_full_without_a_lowest_callout', () => {
  const html = renderOverviewWithFixture({
    quotaGroups: [
      { family: 'gemini-flash', modelId: 'gemini-3-a', displayName: 'Gemini 3 A', remainingFraction: 1, resetTime: 'r', modelCount: 1 },
      { family: 'gemini-flash', modelId: 'gemini-3-b', displayName: 'Gemini 3 B', remainingFraction: 0.9995, resetTime: 'r', modelCount: 1 }
    ],
    weeklyQuota: {}
  });
  assert.match(html, /All model groups have full remaining quota/);
  assert.equal(/Lowest \d+%/.test(html), false, 'a full snapshot must not claim a low model');
});

test('quota_chart_renderer_draws_both_canvases_and_ranks_by_remaining', () => {
  assert.match(appJs, /function renderQuotaCharts\(\)/);
  const body = appJs.slice(appJs.indexOf('function renderQuotaCharts()'), appJs.indexOf('function renderUsageChart()'));
  assert.match(body, /indexAxis: 'y'/, 'quota charts must be horizontal bars');
  // The ranking moved into the grouping step, which folds the rows that
  // describe one window and sorts what is left.
  const grouping = appJs.slice(appJs.indexOf('function groupQuotaWindows('), appJs.indexOf('function renderQuotaCharts('));
  assert.match(grouping, /sort\(\(a, b\) => \(a\.remainingFraction \?\? 1\) - \(b\.remainingFraction \?\? 1\)\)/, 'lowest remaining must rank first');
  assert.match(body, /canvasId: 'rateChart'/);
  assert.match(body, /canvasId: 'weeklyChart'/);
  assert.match(body, /id="rateChart"|getElementById\(canvasId\)/);
});

test('quota_chart_legend_reports_reset_times', () => {
  const body = appJs.slice(appJs.indexOf('function renderQuotaCharts()'), appJs.indexOf('function renderUsageChart()'));
  assert.match(body, /quota-legend-row/);
  assert.match(body, /quota_reset_short/);
  assert.match(body, /resetText\(item\.resetTime\)/);
});

test('overview_content_triggers_the_quota_chart_renderer', () => {
  const content = appJs.slice(appJs.indexOf('function renderContent()'));
  assert.match(content, /renderQuotaCharts\(\)/, 'overview render must draw the quota charts');
  const theme = appJs.slice(appJs.indexOf('function toggleTheme()'), appJs.indexOf('function cycleLang()'));
  assert.match(theme, /renderQuotaCharts\(\)/, 'theme switch must redraw the quota charts');
});

test('quota_chart_styles_follow_existing_tokens_and_responsive_layout', () => {
  assert.match(appCss, /\.quota-chart-wrap\s*\{[^}]*position:\s*relative/s);
  assert.match(appCss, /\.quota-legend-row\s*\{[^}]*display:\s*flex/s);
  assert.match(appCss, /@media \(max-width: 600px\)/);
  assert.match(appCss, /\.quota-legend-dot\s*\{[^}]*background:\s*var\(--quota-dot/s);
});

test('legacy_manual_meter_markup_is_gone', () => {
  assert.equal(appJs.includes('quota-meter-fill'), false, 'the manual meter renderer is replaced by the chart');
  assert.equal(appJs.includes('quota-full-summary'), false, 'the full-quota placeholder card is replaced by the chart');
  assert.equal(appCss.includes('.quota-meter {'), false, 'the manual meter styles are replaced by chart styles');
});
