// The visual audit of the dashboard.
//
// The panel bugs that were reported could only be seen in a browser: the
// quota charts drew into a canvas that no longer existed, and the 5-hour
// list repeated one window twenty-two times.
//
// This drives a real browser over the pages, screenshots each one, and
// reports what the page actually contains - the canvases, their sizes, the
// text the panel shows, and anything that overflows.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'dashboard-audit.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const CHROME = [
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe'),
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
].find((candidate) => fs.existsSync(candidate));

const BASE = 'http://127.0.0.1:7155';
const SHOTS = path.join(os.tmpdir(), 'opencode', 'dashboard-shots');
fs.mkdirSync(SHOTS, { recursive: true });

say('DASHBOARD AUDIT - ' + new Date().toISOString());
say('='.repeat(70));
say('chrome: ' + CHROME);

if (!CHROME) {
  say('no browser found');
  process.exit(0);
}

// The devtools protocol, driven over the websocket the browser opens.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-profile-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--remote-debugging-port=9223',
  '--user-data-dir=' + profile,
  '--window-size=1440,1100',
  'about:blank'
], { stdio: 'ignore', windowsHide: true });

async function waitForDevtools() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:9223/json/version');
      if (response.ok) return (await response.json()).webSocketDebuggerUrl;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('the browser did not open its debugging port');
}

const wsUrl = await waitForDevtools();
const { WebSocket } = await import('node:worker_threads').then(() => ({ WebSocket: globalThis.WebSocket }));
const socket = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let nextId = 1;
const pending = new Map();
const events = [];

socket.addEventListener('message', (message) => {
  const payload = JSON.parse(message.data);
  if (payload.id && pending.has(payload.id)) {
    const waiter = pending.get(payload.id);
    pending.delete(payload.id);
    waiter.resolve(payload.result);
    return;
  }
  events.push(payload);
});

function send(method, params = {}, sessionId) {
  const id = nextId++;
  const message = { id, method, params };
  if (sessionId) message.sessionId = sessionId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify(message));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`${method} timed out`));
      }
    }, 60000);
  });
}

// A page to drive.
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

await send('Page.enable', {}, sessionId);
await send('Runtime.enable', {}, sessionId);

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  }, sessionId);
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'evaluate failed');
  }
  return result.result?.value;
}

async function goto(url) {
  await send('Page.navigate', { url }, sessionId);
  await new Promise((resolve) => setTimeout(resolve, 3500));
}

async function shot(name) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true }, sessionId);
  const file = path.join(SHOTS, name + '.png');
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
}

const PAGES = [
  { id: 'overview', label: 'Overview' },
  { id: 'models', label: 'Models & Quotas' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'activity', label: 'Activity' },
  { id: 'playground', label: 'Playground' },
  { id: 'settings', label: 'Settings' }
];

say('');
say('--- the pages ---');
for (const page of PAGES) {
  await goto(`${BASE}/`);
  // The dashboard routes through its own switchPage(), not through the
  // hash, so the page is picked the way a user picks it.
  await evaluate(`switchPage('${page.id}')`);
  await new Promise((resolve) => setTimeout(resolve, 2500));

  const report = await evaluate(`(() => {
    const visible = (el) => !!el && el.offsetParent !== null && el.getBoundingClientRect().height > 0;
    const canvases = [...document.querySelectorAll('canvas')].map((c) => {
      const r = c.getBoundingClientRect();
      return { id: c.id, w: Math.round(r.width), h: Math.round(r.height), visible: visible(c) };
    });
    const panels = [...document.querySelectorAll('.panel')].map((p) => {
      const heading = p.querySelector('h2');
      return { heading: heading ? heading.innerText.replace(/\\s+/g, ' ').trim().slice(0, 60) : '(none)', h: Math.round(p.getBoundingClientRect().height) };
    }).filter((p) => p.h > 0);
    const overflow = [...document.querySelectorAll('*')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > window.innerWidth + 2;
    }).slice(0, 6).map((el) => el.tagName + '.' + (el.className || '').toString().split(' ')[0] + ' right=' + Math.round(el.getBoundingClientRect().right));
    const text = document.body.innerText;
    return {
      canvases,
      panels,
      overflow,
      hasQuotaPanel: text.includes('Remaining quota'),
      hasSwapLog: text.includes('Swap log') || text.includes('switch'),
      hasModelTable: text.includes('max tokens') || text.includes('Served by'),
      bodyHeight: document.body.scrollHeight
    };
  })()`);

  const file = await shot(page.id);
  say('');
  say(`  [${page.id}] ${page.label}`);
  say(`    height        : ${report.bodyHeight}px`);
  say(`    canvases     : ${report.canvases.map((c) => `${c.id}(${c.w}x${c.h}${c.visible ? '' : ' HIDDEN'})`).join(', ') || '(none)'}`);
  say(`    panels       : ${report.panels.map((p) => p.heading).join(' | ')}`);
  say(`    quota panel  : ${report.hasQuotaPanel}`);
  say(`    swap log     : ${report.hasSwapLog}`);
  say(`    model table  : ${report.hasModelTable}`);
  if (report.overflow.length) say(`    OVERFLOW     : ${report.overflow.join(', ')}`);
  say(`    screenshot   : ${file}`);
}

// The quota panel in detail, on the models page.
await goto(`${BASE}/`);
await evaluate(`switchPage('models')`);
await new Promise((resolve) => setTimeout(resolve, 3000));

const quota = await evaluate(`(() => {
  const panel = document.querySelector('[data-quota-panel="1"]');
  if (!panel) return { found: false };
  const legend = document.getElementById('rateLegend');
  const weeklyLegend = document.getElementById('weeklyLegend');
  const rows = legend ? [...legend.querySelectorAll('.quota-legend-row')].map((r) => r.innerText.replace(/\\s+/g, ' ').trim()) : [];
  const chart = document.getElementById('rateChart');
  return {
    found: true,
    visible: panel.offsetParent !== null,
    height: Math.round(panel.getBoundingClientRect().height),
    rateRows: rows,
    weeklyRows: weeklyLegend ? [...weeklyLegend.querySelectorAll('.quota-legend-row')].map((r) => r.innerText.replace(/\\s+/g, ' ').trim()) : [],
    rateChart: chart ? { w: Math.round(chart.getBoundingClientRect().width), h: Math.round(chart.getBoundingClientRect().height), visible: chart.offsetParent !== null } : null,
    weeklyChart: (() => { const c = document.getElementById('weeklyChart'); return c ? { w: Math.round(c.getBoundingClientRect().width), h: Math.round(c.getBoundingClientRect().height), visible: c.offsetParent !== null } : null; })(),
    sectionText: panel.innerText.replace(/\\s+/g, ' ').slice(0, 400)
  };
})()`);

say('');
say('--- the quota panel, in the browser ---');
say('  found    : ' + quota.found);
if (quota.found) {
  say('  visible  : ' + quota.visible);
  say('  height   : ' + quota.height);
  say('  rate rows (' + quota.rateRows.length + '):');
  for (const row of quota.rateRows) say('    ' + row);
  say('  weekly rows (' + (quota.weeklyRows || []).length + '):');
  for (const row of quota.weeklyRows || []) say('    ' + row);
  say('  rate chart   : ' + JSON.stringify(quota.rateChart));
  say('  weekly chart : ' + JSON.stringify(quota.weeklyChart));
  say('  text: ' + quota.sectionText);
}
say('  screenshot: ' + (await shot('models-quota')));

socket.close();
chrome.kill();
say('');
say('DONE');
