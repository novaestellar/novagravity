// The size question, measured.
//
// "Check proxy" looked undersized next to "Save Settings". Before changing
// the shared .small-btn rule - which every panel toolbar uses - the actual
// box of the field it sits next to has to be known, because a button beside
// an input has to match the input, and a button beside nothing has to match
// the other buttons.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'button-size.txt');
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
  '--remote-debugging-port=9225', '--user-data-dir=' + profile, '--window-size=1440,1100', 'about:blank'
], { stdio: 'ignore', windowsHide: true });

async function waitForDevtools() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch('http://127.0.0.1:9225/json/version');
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
await evaluate(`switchPage('settings')`);
await new Promise((resolve) => setTimeout(resolve, 2500));

const result = await evaluate(`(() => {
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return {
      tag: el.tagName,
      text: (el.innerText || el.value || el.id || '').replace(/\\s+/g, ' ').trim().slice(0, 40),
      w: Math.round(r.width), h: Math.round(r.height),
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      fontSize: s.fontSize, padding: s.padding
    };
  };
  const proxyInput = document.getElementById('setEgressProxyUrl');
  const proxyBtn = [...document.querySelectorAll('button')].find((b) => /check proxy/i.test(b.innerText));
  const tempInput = document.getElementById('setTemp');
  const numberInputs = [...document.querySelectorAll('input[type=number]')].slice(0, 3).map(box);
  const allButtons = [...document.querySelectorAll('button')].map(box);
  const smallButtons = allButtons.filter((b) => b.h < 32);
  return {
    proxyInput: box(proxyInput),
    proxyBtn: box(proxyBtn),
    tempInput: box(tempInput),
    numberInputs,
    buttonCount: allButtons.length,
    smallButtons: smallButtons.map((b) => b.text + ' ' + b.h + 'px'),
    tallestButton: Math.max(...allButtons.map((b) => b.h))
  };
})()`);

say('BUTTON SIZE MEASUREMENT - ' + new Date().toISOString());
say('='.repeat(70));
say('');
say('  proxy input : ' + JSON.stringify(result.proxyInput));
say('  proxy button: ' + JSON.stringify(result.proxyBtn));
say('  temp slider : ' + JSON.stringify(result.tempInput));
say('  number inputs: ' + JSON.stringify(result.numberInputs));
say('  buttons: ' + result.buttonCount + ', tallest: ' + result.tallestButton + 'px');
say('  buttons under 32px (' + result.smallButtons.length + '):');
for (const b of result.smallButtons) say('    ' + b);

socket.close();
chrome.kill();
say('');
say('DONE');
