import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', '9r-e2e.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const BASE = 'http://127.0.0.1:20128';
const KEY = process.env.NINE_ROUTER_API_KEY || 'sk-novagravity-local';

say('9ROUTER END-TO-END - ' + new Date().toISOString());
say('='.repeat(70));

async function ask(model, label, extra = {}) {
  say('');
  say('--- ' + label + ' (' + model + ') ---');
  try {
    const response = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply with exactly: VIA_9ROUTER_OK' }],
        stream: false,
        ...extra
      }),
      signal: AbortSignal.timeout(180_000)
    });
    const text = await response.text();
    say('  HTTP ' + response.status);
    say('  ' + text.slice(0, 700).replace(/\n/g, ' '));
    return { status: response.status, text };
  } catch (error) {
    say('  FAILED: ' + String(error?.message || error).slice(0, 300));
    return { status: 0, text: '' };
  }
}

// A plain text request through the router.
await ask('grav/gemini-4-hydrogen-low', 'plain text through 9router');

// A request that declares a function, so the agent path runs.
await ask('grav/gemini-4-hydrogen-low', 'with the caller function', {
  tools: [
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
  ]
});

say('');
say('='.repeat(70));
say('DONE');
