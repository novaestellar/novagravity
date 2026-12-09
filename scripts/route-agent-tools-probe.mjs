// The two-phase tool call, through the real route.
//
// The caller sends a function declaration, the agent calls it, the caller
// runs it and sends the answer back, and the agent finishes its turn. That
// is the shape OpenCode expects, so it has to work end to end.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'route-agent-tools.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const BASE = process.env.NOVAGRAVITY_BASE || 'http://127.0.0.1:7155';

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

async function post(body, label) {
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
    say('  ' + text.slice(0, 1100).replace(/\n/g, ' '));
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  } catch (error) {
    say('  FAILED: ' + String(error?.message || error).slice(0, 300));
    return null;
  }
}

// The first turn: the agent asks for the tool.
const first = await post({
  model: 'gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' }],
  tools: TOOLS,
  stream: false
}, 'turn 1: the agent asks for the tool');

const call = first?.choices?.[0]?.message?.tool_calls?.[0];
if (!call) {
  say('');
  say('no tool call came back, so the second turn cannot be tested');
  process.exit(0);
}

say('');
say('  the tool call: ' + call.function.name + ' ' + call.function.arguments);

// The second turn: the caller runs the tool and sends the answer back.
const second = await post({
  model: 'gemini-4-hydrogen-low',
  messages: [
    { role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' },
    { role: 'assistant', content: null, tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: 'Sunny, 24C in Jakarta' }
  ],
  tools: TOOLS,
  stream: false
}, 'turn 2: the caller sends the tool result back');

say('');
say('='.repeat(70));
say('turn 1 finish : ' + first?.choices?.[0]?.finish_reason);
say('turn 2 finish : ' + second?.choices?.[0]?.finish_reason);
say('turn 2 answer : ' + JSON.stringify(second?.choices?.[0]?.message?.content));
say('DONE');
