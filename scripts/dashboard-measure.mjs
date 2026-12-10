// The measured counterpart of the screenshot audit.
//
// The screenshot review said the settings headings look bluer than the
// violet token, the slider is a native blue, and the proxy button is
// undersized. Those are claims about pixels, so they are measured instead:
// the browser reports the computed colour and the box of every element
// that was called out.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'dashboard-measure.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const CHROME = [
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
].find((candidate) => fs.existsSync(candidate));

const BASE = 'http://127.0.0.1:7155';

say('DASHBOARD MEASUREMENT - ' + new Date().toISOString());
say('='.repeat(70));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-profile-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=9224', '--user-data-dir=' + profile, '--window-size=1440,1100', 'about:blank'
], { stdio: 'ignore', windowsHide: true });

async function waitForDevtools() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:9224/json/version');
      if (response.ok) return (await response.json()).webSocketDebuggerUrl;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('no debugging port');
}

const wsUrl = await waitForDevtools();
const socket = new globalThis.WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let nextId = 1;
const pending = new Map();
socket.addEventListener('message', (message) => {
  const payload = JSON.parse(message.data);
  if (payload.id && pending.has(payload.id)) {
    const waiter = pending.get(payload.id);
    pending.delete(payload.id);
    waiter.resolve(payload.result);
  }
});
function send(method, params = {}, sessionId) {
  const id = nextId++;
  const message = { id, method, params };
  if (sessionId) message.sessionId = sessionId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify(message));
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error(method + ' timed out')); }
    }, 60000);
  });
}

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sessionId);
await send('Runtime.enable', {}, sessionId);

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate failed');
  return result.result?.value;
}
async function goto(url) {
  await send('Page.navigate', { url }, sessionId);
  await new Promise((resolve) => setTimeout(resolve, 3500));
}
async function openPage(id) {
  await goto(`${BASE}/`);
  await evaluate(`switchPage('${id}')`);
  await new Promise((resolve) => setTimeout(resolve, 2500));
}

// ---- the settings page: the colours and the boxes that were called out ----
await openPage('settings');

const settings = await evaluate(`(() => {
  const styleOf = (el) => {
    if (!el) return null;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      text: (el.innerText || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 70),
      color: s.color,
      background: s.backgroundColor,
      fontSize: s.fontSize,
      fontFamily: s.fontFamily.slice(0, 40),
      padding: s.padding,
      w: Math.round(r.width),
      h: Math.round(r.height)
    };
  };
  const headings = [...document.querySelectorAll('h3')].map(styleOf);
  const slider = document.getElementById('setTemp');
  const sliderStyle = slider ? getComputedStyle(slider) : null;
  const proxyBtn = [...document.querySelectorAll('button')].find((b) => /check proxy/i.test(b.innerText));
  const saveBtn = [...document.querySelectorAll('button')].find((b) => /save/i.test(b.innerText));
  const tokens = {};
  const rootStyle = getComputedStyle(document.documentElement);
  for (const name of ['--primary', '--text', '--text-muted', '--border', '--accent', '--surface-hi']) {
    tokens[name] = rootStyle.getPropertyValue(name).trim();
  }
  return {
    tokens,
    headings,
    slider: sliderStyle ? {
      accentColor: sliderStyle.accentColor,
      background: sliderStyle.backgroundColor,
      height: sliderStyle.height,
      w: Math.round(slider.getBoundingClientRect().width)
    } : null,
    proxyBtn: styleOf(proxyBtn),
    saveBtn: styleOf(saveBtn)
  };
})()`);

say('');
say('--- settings ---');
say('  tokens: ' + JSON.stringify(settings.tokens));
say('  headings:');
for (const h of settings.headings) say('    ' + JSON.stringify(h));
say('  slider: ' + JSON.stringify(settings.slider));
say('  proxy button: ' + JSON.stringify(settings.proxyBtn));
say('  save button:  ' + JSON.stringify(settings.saveBtn));

// ---- the activity page: the columns that were called out ----
await openPage('activity');

const activity = await evaluate(`(() => {
  const table = document.querySelector('.panel table');
  if (!table) return { found: false };
  const heads = [...table.querySelectorAll('thead th')].map((th) => {
    const r = th.getBoundingClientRect();
    return { label: th.innerText.trim(), w: Math.round(r.width) };
  });
  const rows = [...table.querySelectorAll('tbody tr')].slice(0, 40);
  // A cell that wraps shows up as a height above one line.
  const timeCells = rows.map((tr) => tr.children[0]);
  const eventCells = rows.map((tr) => tr.children[1]);
  const heightOf = (el) => Math.round(el.getBoundingClientRect().height);
  const lineOf = (el) => Math.round(parseFloat(getComputedStyle(el).lineHeight) || 18);
  const wrappedTimes = timeCells.filter((el) => heightOf(el) > lineOf(el) * 1.6).length;
  const wrappedEvents = eventCells.filter((el) => heightOf(el) > lineOf(el) * 1.6).length;
  const firstTime = timeCells[0] ? timeCells[0].innerText.replace(/\\s+/g, ' ').trim() : '';
  const firstEvent = eventCells[0] ? eventCells[0].innerText.replace(/\\s+/g, ' ').trim() : '';
  const timeStyle = timeCells[0] ? getComputedStyle(timeCells[0]) : null;
  const eventStyle = eventCells[0] ? getComputedStyle(eventCells[0]) : null;
  const tableBox = table.getBoundingClientRect();
  const panelBox = table.closest('.panel').getBoundingClientRect();
  return {
    found: true,
    heads,
    rows: rows.length,
    wrappedTimes,
    wrappedEvents,
    firstTime,
    firstEvent,
    timeWhiteSpace: timeStyle ? timeStyle.whiteSpace : null,
    eventWordBreak: eventStyle ? eventStyle.wordBreak : null,
    eventOverflowWrap: eventStyle ? eventStyle.overflowWrap : null,
    timeWidth: timeCells[0] ? Math.round(timeCells[0].getBoundingClientRect().width) : 0,
    tableWidth: Math.round(tableBox.width),
    panelWidth: Math.round(panelBox.width)
  };
})()`);

say('');
say('--- activity ---');
say('  ' + JSON.stringify(activity, null, 2).split('\n').join('\n  '));

// ---- the accounts page: the callout and the two actives ----
await openPage('accounts');

const accounts = await evaluate(`(() => {
  const panel = document.querySelector('.panel');
  const boxes = [...panel.querySelectorAll('.notice-panel-inline, p.muted')].map((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return {
      tag: el.tagName,
      cls: el.className,
      text: (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      left: Math.round(r.left),
      right: Math.round(r.right),
      border: s.borderTopWidth + ' ' + s.borderTopColor,
      bg: s.backgroundColor
    };
  });
  const panelBox = panel.getBoundingClientRect();
  const badges = [...panel.querySelectorAll('tbody .badge')].map((b) => b.innerText.trim()).slice(0, 12);
  const swapPanel = document.getElementById('swapPanel');
  const swapLine = swapPanel ? [...swapPanel.querySelectorAll('p')].map((p) => p.innerText.replace(/\\s+/g, ' ').trim()).filter(Boolean) : [];
  const swapTable = swapPanel ? swapPanel.querySelector('table') : null;
  const swapBox = swapTable ? swapTable.getBoundingClientRect() : null;
  return {
    panelBox: { top: Math.round(panelBox.top), bottom: Math.round(panelBox.bottom), left: Math.round(panelBox.left), right: Math.round(panelBox.right) },
    boxes,
    badges,
    swapLine,
    swapTableWidth: swapBox ? Math.round(swapBox.width) : null,
    swapPanelWidth: swapPanel ? Math.round(swapPanel.getBoundingClientRect().width) : null
  };
})()`);

say('');
say('--- accounts ---');
say('  panel: ' + JSON.stringify(accounts.panelBox));
for (const box of accounts.boxes) say('  box: ' + JSON.stringify(box));
say('  badges: ' + JSON.stringify(accounts.badges));
say('  swap line: ' + JSON.stringify(accounts.swapLine));
say('  swap table width: ' + accounts.swapTableWidth + '  panel width: ' + accounts.swapPanelWidth);

socket.close();
chrome.kill();
say('');
say('DONE');
