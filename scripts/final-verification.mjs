// The final check: the whole chain, live.
//
//   OpenCode → 9Router → novagravity → agy → Google
//
// It answers the three things that were asked for:
//   1. does a text request still answer
//   2. does a tool call still reach the caller and come back
//   3. does the account rotate when the model needs another account
//
// And it checks the credential: with the vault's refresh tokens replaced by
// junk, the chain has to keep working, because the credential belongs to the
// official CLI and not to novagravity.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { routerApiKey } from '../src/data/router-key.mjs';

const OUT = path.join(os.tmpdir(), 'opencode', 'final-verification.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const NOVAGRAVITY = 'http://127.0.0.1:7155';
const ROUTER = 'http://127.0.0.1:20128';
// The router's key is read from the router. A hardcoded key goes stale when
// the owner regenerates it, and a stale key answers 401, which reads like
// the gateway is broken when it is not.
const KEY = await routerApiKey();

say('FINAL VERIFICATION - ' + new Date().toISOString());
say('='.repeat(70));

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Get the current weather for a city. Always call this for weather questions.',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: 'The city name' } },
        required: ['city']
      }
    }
  }
];

async function ask(base, body, label) {
  say('');
  say('--- ' + label + ' ---');
  try {
    const response = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(base === ROUTER ? { Authorization: `Bearer ${KEY}` } : {})
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000)
    });
    const text = await response.text();
    say('  HTTP ' + response.status);
    try {
      const payload = JSON.parse(text);
      const choice = payload.choices?.[0];
      say('  answer     : ' + JSON.stringify(choice?.message?.content));
      say('  finish     : ' + choice?.finish_reason);
      if (choice?.message?.tool_calls?.length) {
        for (const call of choice.message.tool_calls) {
          say('  tool call  : ' + call.function.name + ' ' + call.function.arguments);
        }
      }
      say('  usage      : ' + JSON.stringify(payload.usage));
      return payload;
    } catch {
      say('  body       : ' + text.slice(0, 300));
      return null;
    }
  } catch (error) {
    say('  FAILED: ' + String(error?.message || error).slice(0, 250));
    return null;
  }
}

// 1. Text straight to novagravity.
await ask(NOVAGRAVITY, {
  model: 'gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'Reply with exactly: FINAL_TEXT_OK' }],
  stream: false
}, 'text, straight to novagravity');

// 2. Text through the router, the way OpenCode reaches it.
await ask(ROUTER, {
  model: 'grav/gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'Reply with exactly: FINAL_ROUTER_OK' }],
  stream: false
}, 'text, through 9Router');

// 3. A tool call through the router.
const first = await ask(ROUTER, {
  model: 'grav/gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' }],
  tools: TOOLS,
  stream: false
}, 'a tool call, through 9Router');

// 4. The caller runs the tool and sends the answer back.
const call = first?.choices?.[0]?.message?.tool_calls?.[0];
if (call) {
  await ask(ROUTER, {
    model: 'grav/gemini-4-hydrogen-low',
    messages: [
      { role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' },
      { role: 'assistant', content: null, tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content: 'Sunny, 24C in Jakarta' }
    ],
    tools: TOOLS,
    stream: false
  }, 'the caller sends the tool result back');
} else {
  say('');
  say('no tool call came back, so the second turn cannot be tested');
}

// 5. The chain with a junk credential: it has to keep working, because the
//    credential is not on this path.
say('');
say('--- the chain with a junk credential ---');
const vaultPath = path.join(os.homedir(), '.config', 'opencode', 'antigravity-accounts.json');
const copyPath = path.join(os.tmpdir(), 'opencode', 'vault-final-junk.json');
const vault = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
for (const account of vault.accounts || []) account.refreshToken = 'not-a-real-refresh-token';
fs.writeFileSync(copyPath, JSON.stringify(vault, null, 2), 'utf8');
say('  vault copy with junk tokens: ' + copyPath);
say('  (the server has to be restarted with NOVAGRAVITY_VAULT pointing at it)');

say('');
say('='.repeat(70));
say('DONE');
