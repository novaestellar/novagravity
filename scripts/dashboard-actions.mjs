// The dashboard review measured how the pages look. It did not check whether
// the buttons work.
//
// A panel that renders and a button that does nothing look the same in a
// screenshot. So the actions the dashboard offers are called here, against
// the running server, and their answers are checked.
//
// Nothing destructive is called: no account is removed, no logs are cleared.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = 'http://127.0.0.1:7155';
const OUT = path.join(os.tmpdir(), 'opencode', 'dashboard-actions.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

say('DASHBOARD ACTIONS - ' + new Date().toISOString());
say('='.repeat(70));

async function call(pathname, method = 'GET', body = null) {
  const started = Date.now();
  try {
    const response = await fetch(BASE + pathname, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch {}
    return {
      status: response.status,
      ms: Date.now() - started,
      ok: response.ok,
      json: parsed,
      text: text.slice(0, 120)
    };
  } catch (error) {
    return { status: 0, ms: Date.now() - started, ok: false, error: String(error?.message || error) };
  }
}

// The read-only actions the dashboard calls on a poll.
const READS = [
  ['the status the overview renders from', '/api/status'],
  ['the activity the log renders from', '/api/action/activity'],
  ['the settings the form renders from', '/api/action/settings'],
  ['the 9Router state the panel renders from', '/api/action/9router-status'],
  ['the client identity the panel renders from', '/api/action/user-agent'],
  ['the swap state the log renders from', '/api/action/swap-status'],
  ['the agent pool the settings render from', '/api/action/agent-pool'],
  ['the verification state the badge renders from', '/api/action/verify-status']
];

say('');
say('--- the actions the dashboard reads from ---');
for (const [label, pathname] of READS) {
  const result = await call(pathname);
  const shape = result.json && typeof result.json === 'object'
    ? Object.keys(result.json).slice(0, 6).join(',')
    : '(not json)';
  say('  ' + (result.ok ? 'PASS' : 'FAIL') + '  ' + label);
  say('        ' + result.status + ' in ' + result.ms + 'ms  keys: ' + shape);
  if (!result.ok) say('        ' + (result.error || result.text));
}

// The writes that are safe to call: they refresh a cache or read metadata.
// None of them removes an account or spends quota.
const WRITES = [
  ['the catalog refresh the panel offers', '/api/action/refresh-models', 'POST', null],
  ['the quota refresh the panel offers', '/api/action/refresh-rate-limits', 'POST', null],
  ['the account probe the panel offers', '/api/action/probe-accounts', 'POST', null],
  ['the account status check the panel offers', '/api/action/check-statuses', 'POST', null],
  ['the proxy check the settings offer', '/api/action/proxy-health', 'POST', null],
  ['the 9Router route test the panel offers', '/api/action/9router-test', 'POST', null]
];

say('');
say('--- the actions the dashboard writes through ---');
for (const [label, pathname, method, body] of WRITES) {
  const result = await call(pathname, method, body);
  say('  ' + (result.ok ? 'PASS' : 'FAIL') + '  ' + label);
  say('        ' + result.status + ' in ' + result.ms + 'ms  ' + (result.text || '').slice(0, 100));
}

// The chat path the playground offers.
say('');
say('--- the request the playground offers ---');
const chat = await call('/v1/chat/completions', 'POST', {
  model: 'gemini-4-hydrogen-low',
  stream: false,
  messages: [{ role: 'user', content: 'Reply with the single word OK.' }]
});
const answer = chat.json?.choices?.[0]?.message?.content || '';
say('  ' + (chat.ok ? 'PASS' : 'FAIL') + '  the model check the playground sends');
say('        ' + chat.status + ' in ' + chat.ms + 'ms');
say('        answer: ' + JSON.stringify(String(answer).slice(0, 60)));

// The chat path with a tool, because that is the part that used to break.
say('');
say('--- the tool call the playground cannot make but OpenCode makes ---');
const toolChat = await call('/v1/chat/completions', 'POST', {
  model: 'gemini-4-hydrogen-low',
  stream: false,
  messages: [{ role: 'user', content: 'What is the weather in Jakarta? Use the tool.' }],
  tools: [{
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'The weather in a city',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city']
      }
    }
  }]
});
const calls = toolChat.json?.choices?.[0]?.message?.tool_calls || [];
say('  ' + (toolChat.ok ? 'PASS' : 'FAIL') + '  the tool call the caller asks for');
say('        ' + toolChat.status + ' in ' + toolChat.ms + 'ms');
say('        tool calls: ' + calls.length + (calls[0] ? '  ' + calls[0].function?.name + ' ' + String(calls[0].function?.arguments).slice(0, 60) : ''));

say('');
say('DONE');
