// Does the agent path pick the model the caller asked for?
//
// The answer was no: the ACP session was started without a model, so every
// request was answered by the agent's default, whatever the caller asked
// for. That is why a combo's fallback never fired - the router saw a
// success, so it never moved on.
//
// The agent has a session/set_model method. This drives it: it starts an
// ACP session, asks for a model, and reads back which model the session
// reports.
//
// The agent is started by hand here so the exchange can be seen.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const AGY = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-model-probe-'));

const child = spawn(AGY, ['acp'], {
  cwd: work,
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true
});

let buffer = '';
const replies = new Map();
let nextId = 1;

child.stdout.on('data', (chunk) => {
  buffer += chunk.toString('utf8');
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    if (message.id && replies.has(message.id)) {
      replies.get(message.id)(message);
      replies.delete(message.id);
    } else if (message.method === 'session/update') {
      const update = message.params?.update || {};
      if (update.sessionUpdate === 'available_commands_update') {
        const commands = update.availableCommands || [];
        console.log('  the session offers these commands:');
        for (const command of commands) {
          console.log('    ' + command.name + '  ' + JSON.stringify(command.description || '').slice(0, 90));
        }
      }
    }
  }
});

function send(method, params) {
  const id = nextId++;
  const message = { jsonrpc: '2.0', id, method, params };
  child.stdin.write(JSON.stringify(message) + '\n');
  return new Promise((resolve, reject) => {
    replies.set(id, resolve);
    setTimeout(() => {
      if (replies.has(id)) {
        replies.delete(id);
        reject(new Error(method + ' timed out'));
      }
    }, 30000);
  });
}

console.log('THE ACP SESSION, AND WHAT IT OFFERS');
console.log('='.repeat(70));
console.log('');

const handshake = await send('initialize', {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true }
});
console.log('  initialize -> ' + JSON.stringify(handshake.result?.agentCapabilities || {}).slice(0, 300));

const created = await send('session/new', { cwd: work, mcpServers: [] });
const sessionId = created.result?.sessionId;
console.log('  session/new -> sessionId=' + (sessionId ? 'yes' : 'no'));
console.log('  the session reports models:');
console.log('    ' + JSON.stringify(created.result?.models).slice(0, 600));

// Try to set the model.
console.log('');
console.log('SETTING THE MODEL');
console.log('-'.repeat(70));
for (const params of [
  { modelId: 'claude-opus-5-5-high' },
  { model: 'claude-opus-5-5-high' },
  { modelId: 'gemini-4-hydrogen-low' }
]) {
  const result = await send('session/set_model', { sessionId, ...params }).catch((error) => ({ error: error.message }));
  console.log('  session/set_model ' + JSON.stringify(params));
  console.log('    -> ' + (result.error ? 'error: ' + result.error : JSON.stringify(result.result || result.error || {}).slice(0, 200)));
}

// Does the model actually take effect? A prompt is sent after the model is
// set, and the answer is read. If the model is ignored, the answer comes
// from the agent's default.
console.log('');
console.log('DOES THE MODEL TAKE EFFECT');
console.log('-'.repeat(70));

async function promptWith(text) {
  const reply = await send('session/prompt', {
    sessionId,
    prompt: [{ type: 'text', text }]
  });
  const updates = [];
  return reply.result || updates;
}

for (const modelId of ['gemini-4-hydrogen-low', 'claude-opus-5-5-high']) {
  await send('session/set_model', { sessionId, modelId });
  const started = Date.now();
  const reply = await send('session/prompt', {
    sessionId,
    prompt: [{ type: 'text', text: 'Reply with the single word OK.' }]
  });
  const ms = Date.now() - started;
  let text = '';
  try {
    const body = reply.result;
    text = typeof body === 'string' ? body : JSON.stringify(body).slice(0, 160);
  } catch {
    text = '';
  }
  console.log('  ' + modelId.padEnd(28) + ' -> ' + JSON.stringify(text).slice(0, 100) + '  (' + ms + 'ms)');
}

child.kill();
console.log('');
console.log('DONE');
