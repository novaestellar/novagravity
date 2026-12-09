import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

// The 5-hour window is reported once per model, but most models share one
// window: the same remaining fraction with the same reset time. The panel
// listed the same window twenty times, which made the section unreadable and
// pushed the chart's axis labels off the canvas.
//
// Rows that describe one window are folded into one row that says how many
// models it covers.

const appJs = await fs.readFile('public/assets/app.js', 'utf8');

const start = appJs.indexOf('function groupQuotaWindows(');
const end = appJs.indexOf('function renderQuotaCharts(', start);
const source = appJs
  .slice(start, end)
  .replace('function groupQuotaWindows(', 'globalThis.groupQuotaWindows = function groupQuotaWindows(');

function group(rows) {
  const context = {
    t: (key) => ({ models_count: 'models' })[key] || key
  };
  vm.runInNewContext(source, context);
  return context.groupQuotaWindows(rows);
}

function row(id, fraction, reset, family = 'gemini-flash') {
  return { family, modelId: id, displayName: id, remainingFraction: fraction, resetTime: reset, modelCount: 1 };
}

test('the_rows_that_describe_one_window_become_one_row', () => {
  const rows = Array.from({ length: 22 }, (_, index) =>
    row(`model-${index}`, 0.8586, '2026-12-09T11:45:46Z'));

  const grouped = group(rows);

  assert.equal(grouped.length, 1, 'the whole 5-hour window must be one row');
  assert.equal(grouped[0].modelCount, 22);
});

test('a_different_reset_time_is_a_different_window', () => {
  const grouped = group([
    row('a', 0.5, '2026-12-09T11:00:00Z'),
    row('b', 0.5, '2026-12-09T12:00:00Z')
  ]);

  assert.equal(grouped.length, 2);
});

test('a_different_remaining_fraction_is_a_different_window', () => {
  const grouped = group([
    row('a', 0.5, '2026-12-09T11:00:00Z'),
    row('b', 0.75, '2026-12-09T11:00:00Z')
  ]);

  assert.equal(grouped.length, 2);
});

test('the_claude_pool_is_not_folded_into_a_gemini_window', () => {
  const grouped = group([
    row('claude', 1, '2026-12-09T15:00:00Z', 'claude'),
    row('gemini', 1, '2026-12-09T15:00:00Z', 'gemini-flash')
  ]);

  assert.equal(grouped.length, 2);
});

test('the_rows_come_out_lowest_remaining_first', () => {
  const grouped = group([
    row('full', 1, '2026-12-09T11:00:00Z'),
    row('low', 0.2, '2026-12-09T12:00:00Z'),
    row('mid', 0.6, '2026-12-09T13:00:00Z')
  ]);

  // The rows are built inside the vm, so the array carries the vm's
  // prototype. Copy it into this realm before comparing.
  assert.deepEqual(Array.from(grouped, (entry) => entry.remainingFraction), [0.2, 0.6, 1]);
});

test('a_model_without_a_remaining_fraction_is_not_a_window', () => {
  const grouped = group([
    row('known', 0.5, '2026-12-09T11:00:00Z'),
    { family: 'gemini-flash', modelId: 'unknown', remainingFraction: null }
  ]);

  assert.equal(grouped.length, 1);
});

test('a_window_of_one_model_keeps_its_own_name', () => {
  const grouped = group([row('gemini-3-flash', 1, '2026-12-09T15:00:00Z')]);

  assert.equal(grouped[0].modelCount, 1);
  assert.equal(grouped[0].displayName, 'gemini-3-flash');
});

test('a_shared_window_is_named_for_the_family_and_the_count', () => {
  const grouped = group([
    row('a', 0.5, '2026-12-09T11:00:00Z'),
    row('b', 0.5, '2026-12-09T11:00:00Z')
  ]);

  assert.match(grouped[0].displayName, /2 models/);
});
