import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', '9r-tools-probe.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

// Does 9router forward the tools field? The answer decides whether the
// caller's functions survive the hop.
const BASE = 'http://127.0.0.1:20128';
const KEY = process.env.NINE_ROUTER_API_KEY || 'sk-novagravity-local';

say('9ROUTER TOOLS FORWARDING PROBE - ' + new Date().toISOString());
say('='.repeat(70));

const response = await fetch(`${BASE}/v1/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
  body: JSON.stringify({
    model: 'grav/gemini-4-hydrogen-low',
    messages: [{ role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' }],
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
    ],
    stream: false
  }),
  signal: AbortSignal.timeout(180_000)
});

say('HTTP ' + response.status);
const text = await response.text();
say('body: ' + text.slice(0, 900).replace(/\n/g, ' '));

say('');
say('--- what the novagravity audit log says about that request ---');
try {
  const activity = await fetch('http://127.0.0.1:7155/api/action/activity', {
    signal: AbortSignal.timeout(20000)
  });
  const payload = await activity.json();
  const entries = (payload.entries || []).slice(0, 4);
  for (const entry of entries) {
    say('  ' + JSON.stringify({
      model: entry.model,
      status: entry.status,
      account: entry.account,
      toolCalls: entry.toolCalls,
      upstreamCalls: entry.upstreamCalls,
      error: entry.error
    }).slice(0, 400));
  }
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 200));
}
