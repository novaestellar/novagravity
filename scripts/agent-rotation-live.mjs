import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'agent-rotation-live.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const BASE = 'http://127.0.0.1:20128';
const KEY = process.env.NINE_ROUTER_API_KEY || 'sk-novagravity-local';

say('AGENT ROTATION LIVE - ' + new Date().toISOString());
say('='.repeat(70));

// Which account is active before the request?
async function activeAccount() {
  try {
    const response = await fetch('http://127.0.0.1:7155/api/action/swap-status', {
      signal: AbortSignal.timeout(20000)
    });
    const payload = await response.json();
    return payload.active;
  } catch {
    return null;
  }
}

async function ask(model, label) {
  say('');
  say('--- ' + label + ' ---');
  say('  active before: ' + (await activeAccount()));
  try {
    const response = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply with exactly: ROTATION_OK' }],
        stream: false
      }),
      signal: AbortSignal.timeout(180_000)
    });
    const text = await response.text();
    say('  HTTP ' + response.status);
    say('  ' + text.slice(0, 500).replace(/\n/g, ' '));
  } catch (error) {
    say('  FAILED: ' + String(error?.message || error).slice(0, 300));
  }
  say('  active after : ' + (await activeAccount()));
}

// A Gemini model: every account can serve it, so the active one stays.
await ask('grav/gemini-4-hydrogen-low', 'a Gemini model');

// A Claude model: only the paid accounts can serve it, so the daemon has to
// move to one of them.
await ask('grav/claude-opus-5-5-high', 'a Claude model');

say('');
say('DONE');
