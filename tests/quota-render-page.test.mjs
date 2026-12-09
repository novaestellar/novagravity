import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const js = await fs.readFile('public/assets/app.js', 'utf-8');

// The quota panel moved from the overview to the models page, next to the
// catalog it describes. The canvases are re-created by the innerHTML swap,
// so the old Chart instances point at detached nodes.
//
// The panel looked empty because the charts were only drawn on the overview
// branch. These tests lock the drawing to the page that carries the panel.

test('the_quota_charts_are_drawn_on_the_models_page', () => {
  const models = js.slice(js.indexOf("if (state.page === 'models')"), js.indexOf("if (state.page === 'models')") + 900);
  assert.match(models, /renderQuotaCharts\(\)/, 'the models page must draw the quota charts');
});

test('the_models_page_drops_the_stale_charts_before_drawing', () => {
  // The instances are attached to the old canvases. Drawing again without
  // dropping them leaves the panel with no bars.
  const models = js.slice(js.indexOf("if (state.page === 'models')"), js.indexOf("if (state.page === 'models')") + 900);
  assert.match(models, /destroy\(\)/, 'the stale charts must be destroyed');
  assert.match(models, /'rate', 'weekly'/, 'the quota charts must be the ones dropped');
});

test('the_overview_no_longer_draws_the_quota_charts', () => {
  // The overview has no quota panel any more, so drawing there would look
  // for canvases that are not there.
  const overview = js.slice(js.indexOf("if (state.page === 'overview')"), js.indexOf("if (state.page === 'overview')") + 900);
  assert.doesNotMatch(overview, /renderQuotaCharts\(\)/, 'the overview must not draw the quota charts');
});
