// The live test of the agent path through the real route.
//
// It sends an OpenAI-shaped request to the running server and checks that
// the agent answered. With the agent path on, the credential never leaves
// the official CLI.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'route-agent-test.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const BASE = process.env.NOVAGRAVITY_BASE || 'http://127.0.0.1:7155';

say('ROUTE AGENT TEST - ' + new Date().toISOString());
say('='.repeat(70));
say('base: ' + BASE);

async function ask(body, label) {
  say('');
  say('--- ' + label + ' ---');
  try {
    const response = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const text = await response.text();
    say('  HTTP ' + response.status);
    say('  body: ' + text.slice(0, 900).replace(/\n/g, ' '));
    return { status: response.status, text };
  } catch (error) {
    say('  FAILED: ' + String(error?.message || error).slice(0, 300));
    return { status: 0, text: '' };
  }
}

// 1. A plain text request.
await ask({
  model: 'gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'Reply with exactly: ROUTE_AGENT_OK' }],
  stream: false
}, 'plain text request');

// 2. A request with the caller's own function. The agent must call it, and
//    the call must come back to the caller in the OpenAI shape.
await ask({
  model: 'gemini-4-hydrogen-low',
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
}, 'request with the caller function');

say('');
say('DONE');
