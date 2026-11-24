import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');
const appCss = await fs.readFile('public/assets/app.css', 'utf8');
const indexHtml = await fs.readFile('public/index.html', 'utf8');

const overviewStart = appJs.indexOf('function renderOverview()');
const overviewEnd = appJs.indexOf('\nfunction renderAccounts()', overviewStart);
const overview = appJs.slice(overviewStart, overviewEnd);

function bodyOf(name, endMarker) {
  const start = appJs.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist`);
  const end = appJs.indexOf(endMarker, start);
  assert.notEqual(end, -1, `${name} must end before ${endMarker}`);
  return appJs.slice(start, end);
}

test('overview_renders_the_three_usage_charts', () => {
  assert.match(overview, /id="mixChart"/, 'the request mix doughnut needs a canvas');
  assert.match(overview, /id="dailyChart"/, 'the daily chart needs a canvas');
  assert.match(overview, /id="usageChart"/, 'the per-model chart needs a canvas');
  assert.match(overview, /id="mixLegend"/);
  assert.match(overview, /id="mixTotal"/);
});

test('content_render_draws_every_chart', () => {
  const content = appJs.slice(appJs.indexOf('function renderContent()'));
  for (const fn of ['renderQuotaCharts()', 'renderUsageChart()', 'renderMixChart()', 'renderDailyChart()']) {
    assert.match(content, new RegExp(fn.replace(/[()]/g, '\\$&')), `renderContent must call ${fn}`);
  }
  const theme = appJs.slice(appJs.indexOf('function toggleTheme()'), appJs.indexOf('function cycleLang()'));
  for (const fn of ['renderQuotaCharts()', 'renderUsageChart()', 'renderMixChart()', 'renderDailyChart()']) {
    assert.match(theme, new RegExp(fn.replace(/[()]/g, '\\$&')), `toggleTheme must redraw ${fn}`);
  }
});

test('chart_instances_are_tracked_so_a_redraw_can_destroy_them', () => {
  assert.match(appJs, /charts:\s*\{[^}]*mix[^}]*daily[^}]*\}/, 'state.charts must hold the new charts');
  const content = appJs.slice(appJs.indexOf('function renderContent()'));
  assert.match(content, /'rate',\s*'weekly',\s*'usage',\s*'mix',\s*'daily'/, 'every chart must be destroyed before a re-render');
});

test('value_label_plugin_is_opt_in_per_dataset', () => {
  const plugin = bodyOf('renderQuotaCharts', 'function renderUsageChart()');
  const pluginBody = appJs.slice(appJs.indexOf('const quotaValueLabels'), appJs.indexOf('Chart.register(quotaValueLabels)'));
  assert.match(pluginBody, /!dataset\.valueLabel/, 'the plugin must stay silent without an explicit value label');
  assert.match(pluginBody, /indexAxis !== 'y'/, 'the plugin must only label horizontal bars');
  assert.match(plugin, /valueLabel:\s*\{\s*suffix: '%' \}/, 'quota bars are labelled as percentages');
});

test('usage_chart_labels_counts_not_percentages', () => {
  const usage = bodyOf('renderUsageChart', 'function renderOverview()');
  assert.match(usage, /valueLabel:\s*\{\s*suffix: '' \}/, 'the request chart must not print a percent sign');
  assert.match(usage, /indexAxis: 'y'/);
  assert.match(usage, /type: 'bar'/);
});

test('daily_chart_is_stacked_and_fills_missing_days', () => {
  const daily = bodyOf('renderDailyChart', 'function fillDayRange');
  assert.match(daily, /type: 'bar'/);
  assert.match(daily, /stack: 'requests'/);
  assert.match(daily, /fillDayRange\(rows\)/, 'days without requests must still occupy a slot');
  assert.match(appJs, /function fillDayRange\(rows\)/);
});

test('request_mix_is_a_doughnut_with_a_centre_total', () => {
  const mix = bodyOf('renderMixChart', 'function renderDailyChart');
  assert.match(mix, /type: 'doughnut'/);
  assert.match(mix, /cutout: '62%'/);
  assert.match(mix, /mixTotal/);
  assert.match(appJs, /function mixPalette\(\)/, 'the doughnut needs product-derived colours');
});

test('model_family_mapping_keeps_the_families_in_one_place', () => {
  const family = bodyOf('modelFamilyOf', 'function mixPalette');
  assert.match(family, /claude/);
  assert.match(family, /gemini/);
  assert.match(family, /gpt/);
});

test('kpi_requests_counts_today_only', () => {
  assert.match(appJs, /function todayRequestCount\(summary\)/);
  const kpi = appJs.slice(appJs.indexOf('function updateKpis()'), appJs.indexOf('function renderOverview()'));
  assert.match(kpi, /todayRequestCount\(summary\)/, 'the "today" card must not show the lifetime total');
});

test('mix_legend_stays_on_one_line_on_narrow_screens', () => {
  assert.match(appCss, /\.mix-legend \.quota-legend-row\s*\{[^}]*flex-direction:\s*row/s);
  assert.match(appCss, /\.mix-legend \.quota-legend-reset\s*\{[^}]*text-align:\s*right/s);
});

test('daily_chart_has_its_own_wrap_with_a_fixed_height', () => {
  assert.match(appCss, /\.daily-chart-wrap\s*\{[^}]*position:\s*relative/s);
  assert.match(appCss, /\.mix-chart-wrap\s*\{[^}]*aspect-ratio:\s*1 \/ 1/s);
});

test('the_stylesheet_is_cache_busted_like_the_script', () => {
  // A stale stylesheet keeps the old chart layout while the script is fresh.
  // That mismatch is what made earlier rounds look unchanged in the browser.
  assert.match(indexHtml, /assets\/app\.css\?v=[^"']+/, 'the stylesheet needs a version query');
  assert.match(indexHtml, /assets\/app\.js\?v=[^"']+/, 'the script needs a version query');
});

test('the_three_charts_share_one_row', () => {
  assert.match(overview, /class="overview-charts-grid"/, 'the charts need one grid wrapper');
  assert.match(appCss, /\.overview-charts-grid\s*\{[^}]*display:\s*grid/s);
  assert.match(appCss, /\.overview-charts-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit/s);
  assert.match(appCss, /\.overview-charts-grid > \.panel\s*\{[^}]*margin-bottom:\s*0/s);
});

test('the_ranking_chart_keeps_the_full_model_id_on_the_axis', () => {
  // Trimming the id hid which model a bar belonged to.
  const usage = bodyOf('renderUsageChart', 'function renderOverview()');
  assert.match(usage, /usageAxisLabel\(row\.model\)/);
  assert.match(usage, /fullLabels/);
  assert.match(appJs, /function usageAxisLabel\(modelId\)\s*\{\s*return String\(modelId \|\| ''\);/s);
});

test('the_cards_stretch_to_the_tallest_one', () => {
  assert.match(appCss, /\.overview-charts-grid\s*\{[^}]*align-items:\s*stretch/s);
  assert.match(appCss, /\.overview-chart-card\s*\{[^}]*height:\s*100%/s);
});

test('the_charts_row_comes_before_the_quota_panel', () => {
  // The charts answer "what, when, which model" and the quota answers "how
  // much is left". The charts sit on top; the quota panel follows.
  const chartsIndex = overview.indexOf('class="overview-charts-grid"');
  const quotaIndex = overview.indexOf('class="quota-overview-grid"');
  assert.notEqual(chartsIndex, -1, 'the charts row must exist');
  assert.notEqual(quotaIndex, -1, 'the quota grid must exist');
  assert.ok(chartsIndex < quotaIndex, 'the charts row must be rendered before the quota panel');

  // The quota panel is the last block of the overview, so it is the one that
  // follows the chart row rather than preceding it.
  const quotaPanelIndex = overview.indexOf("t('rate_title')");
  assert.ok(quotaPanelIndex > chartsIndex, 'the quota heading must come after the charts row');
  assert.match(appCss, /\.overview-charts-grid\s*\{[^}]*margin-bottom:\s*22px/s, 'the grid needs its own bottom gap now that the quota panel follows it');
});
