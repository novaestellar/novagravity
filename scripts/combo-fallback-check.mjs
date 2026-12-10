// Does a combo's fallback fire now?
//
// Before the fix, the agent path answered with its own default model
// whatever the caller asked for. The router therefore never saw a failure,
// so it never moved on to the next member of the combo. The combo was a
// single model with extra steps.
//
// Now an unknown model is an error, so the router has something to fall
// back from. This checks that it actually does.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = path.join(os.homedir(), 'AppData', 'Roaming', '9router');
const machineId = fs.readFileSync(path.join(dir, 'machine-id'), 'utf8').trim();
const cliSecret = fs.readFileSync(path.join(dir, 'auth', 'cli-secret'), 'utf8').trim();
const token = crypto.createHash('sha256').update(machineId + '9r-cli-auth' + cliSecret).digest('hex').slice(0, 16);
const headers = { 'x-9r-cli-token': token, 'Content-Type': 'application/json' };
const base = 'http://127.0.0.1:20128';

async function call(pathname, method = 'GET', body = null, apiKey = null) {
  const requestHeaders = { ...headers };
  if (apiKey) requestHeaders.Authorization = `Bearer ${apiKey}`;
  const response = await fetch(base + pathname, {
    method,
    headers: requestHeaders,
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: response.status, json, text };
}

const keys = await call('/api/keys');
const keyList = keys.json?.keys || keys.json?.apiKeys || (Array.isArray(keys.json) ? keys.json : []);
const apiKey = (keyList.find((k) => k.isActive) || keyList[0])?.key;

// A combo whose first member cannot work, and whose second can.
const created = await call('/api/combos', 'POST', {
  name: 'probe-fallback-now',
  models: ['grav/no-such-model-xyz', 'grav/gemini-4-hydrogen-low']
});
console.log('  probe combo created: HTTP ' + created.status);

if (created.status < 300) {
  const started = Date.now();
  const result = await call('/v1/chat/completions', 'POST', {
    model: 'probe-fallback-now',
    stream: false,
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }]
  }, apiKey);
  const ms = Date.now() - started;
  let answer = '';
  let servedBy = '';
  try {
    const body = JSON.parse(result.text);
    answer = body.choices?.[0]?.message?.content?.slice(0, 60) || body.error?.message?.slice(0, 120) || '';
    servedBy = body.model || '';
  } catch {
    answer = result.text.slice(0, 120);
  }
  console.log('  call -> HTTP ' + result.status + ' in ' + ms + 'ms');
  console.log('    answer   : ' + JSON.stringify(answer));
  console.log('    served by: ' + (servedBy || '(none)'));
  console.log('    ' + (result.status === 200 && /hydrogen/i.test(servedBy)
    ? 'PASS  the router fell through to the second member'
    : 'FAIL  the router did not fall through'));

  await call('/api/combos/' + created.json.id, 'DELETE');
  console.log('  probe combo removed');
}

// The two real combos must still work.
console.log('');
console.log('  the two real combos:');
for (const name of ['code', 'think']) {
  const started = Date.now();
  const result = await call('/v1/chat/completions', 'POST', {
    model: name,
    stream: false,
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }]
  }, apiKey);
  const ms = Date.now() - started;
  let servedBy = '';
  let answer = '';
  try {
    const body = JSON.parse(result.text);
    servedBy = body.model || '';
    answer = body.choices?.[0]?.message?.content?.slice(0, 40) || body.error?.message?.slice(0, 100) || '';
  } catch {
    answer = result.text.slice(0, 100);
  }
  console.log('    ' + name.padEnd(6) + 'HTTP ' + result.status + ' in ' + ms + 'ms  served by: ' + (servedBy || '?') + '  ' + JSON.stringify(answer));
}

const finalState = await call('/api/combos');
console.log('');
console.log('  combos now: ' + (finalState.json?.combos || []).length);
