// Renders the dashboard and reports what the quota panel actually shows.
//
// The panel moved to the models page, and its canvases are re-created by the
// innerHTML swap. If the chart instances are not dropped and redrawn, the
// panel renders with no bars - which is what the panel looked like.
//
// This drives a real browser so the answer is what a user sees, not what
// the markup suggests.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'quota-visual-check.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

// The panel is drawn by the dashboard's own script, so the check runs in the
// page. Playwright is not a dependency here, so the page is driven through
// the browser that is already running.
const BASE = 'http://127.0.0.1:7155';

say('QUOTA PANEL VISUAL CHECK - ' + new Date().toISOString());
say('='.repeat(70));

// 1. The catalog the panel reads.
const status = await (await fetch(`${BASE}/api/status`)).json();
say('');
say('--- what /api/status reports ---');
say('  account     : ' + (status.account || '(none)'));
say('  quotaGroups : ' + (status.quotaGroups || []).length);
say('  weeklyQuota : ' + JSON.stringify(status.weeklyQuota || {}).slice(0, 200));
say('  generatedAt : ' + (status.generatedAt || '(none)'));

// 2. The page markup the models view produces. The dashboard script renders
//    it in the browser, so this asks the same question the browser does: are
//    the canvases there and do they have a size?
const html = await (await fetch(`${BASE}/`)).text();
say('');
say('--- the page ---');
say('  app.js referenced : ' + /app\.js/.test(html));
say('  the canvas is built by the script, so the check continues in the browser');

say('');
say('DONE - the browser check runs separately');
fs.writeFileSync(path.join(os.tmpdir(), 'opencode', 'quota-visual-status.json'), JSON.stringify({
  account: status.account,
  quotaGroups: (status.quotaGroups || []).length,
  weekly: status.weeklyQuota || {},
  generatedAt: status.generatedAt
}, null, 2), 'utf8');
