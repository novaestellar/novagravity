// The tool call, all the way through: turn one, then the tool result.
//
// The caller's tool result travels as a message, not through the MCP
// response, so the second turn has to carry it. This runs both turns
// against the running gateway and prints what came back.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = 'http://127.0.0.1:7155';
const MODEL = process.env.NOVAGRAVITY_PROBE_MODEL || 'gemini-4-hydrogen-medium';
const OUTPUT = process.env.NOVAGRAVITY_PROBE_OUT || 'tool-call-two-turns.txt';

const TOOLS = [
  {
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
  }
];

const lines = [];
const say = (line) => lines.push(String(line));

async function post(body) {
  const response = await fetch(`${BASE}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, json: await response.json() };
}

say('THE TOOL CALL, BOTH TURNS');
say('='.repeat(70));
say('');

// Turn one: the caller asks, the agent asks for the tool.
const first = await post({
  model: MODEL,
  stream: false,
  messages: [{ role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' }],
  tools: TOOLS
});

const calls = first.json.choices?.[0]?.message?.tool_calls || [];
say('--- turn one ---');
say('  HTTP       : ' + first.status);
say('  tool calls : ' + calls.length);
say('  finish     : ' + first.json.choices?.[0]?.finish_reason);
if (calls[0]) {
  say('  call       : ' + calls[0].function.name + ' ' + calls[0].function.arguments);
}
say('');

if (!calls.length) {
  say('  no tool call came back, so the second turn cannot be tested');
} else {
  // Turn two: the caller runs the tool and sends the answer back.
  const second = await post({
    model: MODEL,
    stream: false,
    messages: [
      { role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' },
      { role: 'assistant', content: null, tool_calls: [calls[0]] },
      { role: 'tool', tool_call_id: calls[0].id, content: 'Sunny, 24C in Jakarta' }
    ],
    tools: TOOLS
  });

  say('--- turn two: the caller sends the tool result back ---');
  say('  HTTP       : ' + second.status);
  say('  answer     : ' + String(second.json.choices?.[0]?.message?.content || '').slice(0, 220));
  say('  finish     : ' + second.json.choices?.[0]?.finish_reason);
  say('');

  const denied = /denied permission|permission was denied/i.test(
    String(second.json.choices?.[0]?.message?.content || '')
  );
  say('  the answer says the permission was denied: ' + denied);
  say('  the answer uses the tool result             : ' +
    /24C|Sunny/i.test(String(second.json.choices?.[0]?.message?.content || '')));
}

fs.writeFileSync(
  path.join(os.tmpdir(), 'opencode', OUTPUT),
  lines.join('\n'),
  'utf8'
);
process.stdout.write(lines.join('\n') + '\n');

