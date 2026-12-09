import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'session-pool-live.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const BASE = 'http://127.0.0.1:7155';

say('SESSION POOL LIVE - ' + new Date().toISOString());
say('='.repeat(70));

async function ask(body, label) {
  const started = Date.now();
  try {
    const response = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000)
    });
    const text = await response.text();
    const ms = Date.now() - started;
    say(`  ${label}: HTTP ${response.status} in ${ms}ms`);
    try {
      const payload = JSON.parse(text);
      say(`    answer : ${JSON.stringify(payload.choices?.[0]?.message?.content)}`);
      say(`    usage  : ${JSON.stringify(payload.usage)}`);
    } catch {
      say(`    body   : ${text.slice(0, 200)}`);
    }
    return ms;
  } catch (error) {
    say(`  ${label}: FAILED ${String(error?.message || error).slice(0, 150)}`);
    return 0;
  }
}

say('');
say('--- three text requests, the same conversation ---');
const first = await ask({
  model: 'gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'Reply with exactly: POOL_ONE' }],
  stream: false
}, 'request 1 (cold)');

const second = await ask({
  model: 'gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'Reply with exactly: POOL_TWO' }],
  stream: false
}, 'request 2 (warm)');

const third = await ask({
  model: 'gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'Reply with exactly: POOL_THREE' }],
  stream: false
}, 'request 3 (warm)');

say('');
say('  cold start  : ' + first + 'ms');
say('  warm        : ' + second + 'ms / ' + third + 'ms');
if (first > 0 && second > 0) {
  const saved = Math.round((1 - (second + third) / (2 * first)) * 100);
  say('  saved       : ~' + saved + '% on the warm requests');
}

say('');
say('--- a different conversation must get its own session ---');
await ask({
  model: 'gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'Reply with exactly: OTHER_CONVERSATION' }],
  stream: false,
  user: 'a-different-conversation'
}, 'other conversation');

say('');
say('DONE');
