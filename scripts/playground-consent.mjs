// The playground's consent, checked by clicking.
//
// The button used to look ready - a filled violet pill - and did nothing
// when the consent box was empty. That is the worst of both: it looks
// broken and it is. So the button now stays disabled until the box is
// ticked, and this drives that: it ticks the box, waits, and reads the
// button's state before and after.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'playground-consent.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const CHROME = [
  path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
].find((candidate) => fs.existsSync(candidate));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-profile-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=9226', '--user-data-dir=' + profile, '--window-size=1440,1100', 'about:blank'
], { stdio: 'ignore', windowsHide: true });

async function waitForDevtools() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:9226/json/version');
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

await send('Page.navigate', { url: 'http://127.0.0.1:7155/' }, sessionId);
await new Promise((resolve) => setTimeout(resolve, 3500));
await evaluate(`switchPage('playground')`);
await new Promise((resolve) => setTimeout(resolve, 2000));

const before = await evaluate(`(() => {
  const button = document.getElementById('pgRun');
  const box = document.getElementById('pgConsent');
  return {
    exists: !!button,
    disabled: button ? button.disabled : null,
    opacity: button ? getComputedStyle(button).opacity : null,
    cursor: button ? getComputedStyle(button).cursor : null,
    checked: box ? box.checked : null
  };
})()`);

say('PLAYGROUND CONSENT - ' + new Date().toISOString());
say('='.repeat(70));
say('');
say('  before the box is ticked: ' + JSON.stringify(before));

// Tick the box the way a person does, and let the handler run.
await evaluate(`(() => {
  const box = document.getElementById('pgConsent');
  box.checked = true;
  box.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await new Promise((resolve) => setTimeout(resolve, 800));

const after = await evaluate(`(() => {
  const button = document.getElementById('pgRun');
  return {
    disabled: button ? button.disabled : null,
    opacity: button ? getComputedStyle(button).opacity : null,
    cursor: button ? getComputedStyle(button).cursor : null
  };
})()`);

say('  after the box is ticked : ' + JSON.stringify(after));

// And back again, the way a person un-ticks it.
await evaluate(`(() => {
  const box = document.getElementById('pgConsent');
  box.checked = false;
  box.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await new Promise((resolve) => setTimeout(resolve, 800));

const unticked = await evaluate(`(() => {
  const button = document.getElementById('pgRun');
  return { disabled: button ? button.disabled : null };
})()`);

say('  after the box is cleared : ' + JSON.stringify(unticked));

say('');
say('  ' + (before.disabled === true && after.disabled === false && unticked.disabled === true
  ? 'PASS  the button waits for the consent'
  : 'FAIL  the button does not follow the consent'));

socket.close();
chrome.kill();
say('');
say('DONE');
