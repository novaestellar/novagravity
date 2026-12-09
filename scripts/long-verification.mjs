// The long verification: the behaviours that have to survive the move to the
// agent path.
//
//   long context   - a big prompt still gets answered from the right part
//   grounding      - the answer stays factual, not invented
//   streaming      - the response arrives in pieces, not in one blob
//   tool call      - the caller's tool is called and the result comes back
//   head and tail  - the first and last tokens survive the round trip
//
// Every check runs against the running server, through the router, the way
// OpenCode reaches it.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'long-verification.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const ROUTER = 'http://127.0.0.1:20128';
const KEY = process.env.NINE_ROUTER_API_KEY || 'sk-novagravity-local';

say('LONG VERIFICATION - ' + new Date().toISOString());
say('='.repeat(70));

let failures = 0;
function check(name, ok, detail = '') {
  say(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  if (!ok) failures += 1;
}

async function ask(body, { stream = false } = {}) {
  const response = await fetch(`${ROUTER}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(240_000)
  });
  const text = await response.text();
  if (stream) return { status: response.status, text, chunks: text.split('\n').filter(Boolean).length };
  let payload = null;
  try { payload = JSON.parse(text); } catch {}
  return { status: response.status, text, payload };
}

// 1. Long context: a big prompt with a fact buried in the middle, and a
//    marker near the end.
say('');
say('--- long context ---');
const filler = 'The quick brown fox jumps over the lazy dog. '.repeat(1200);
const longPrompt = [
  'Read the following notes carefully.',
  filler,
  'IMPORTANT FACT: the passphrase for the vault is exactly 7391-KESTREL.',
  filler,
  'What is the passphrase for the vault? Reply with just the passphrase.'
].join('\n');

const longResult = await ask({
  model: 'grav/gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: longPrompt }],
  stream: false
});
const longAnswer = longResult.payload?.choices?.[0]?.message?.content || '';
check('the long prompt is answered', longResult.status === 200 && Boolean(longAnswer), longAnswer.slice(0, 80));
check('the buried fact survives', longAnswer.includes('7391') || longAnswer.toLowerCase().includes('kestrel'), longAnswer.slice(0, 120));

// 2. Grounding: a question whose answer is checkable.
say('');
say('--- grounding ---');
const facts = await ask({
  model: 'grav/gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'What is 17 times 23? Reply with the number only.' }],
  stream: false
});
const factAnswer = facts.payload?.choices?.[0]?.message?.content || '';
check('the arithmetic is right', factAnswer.includes('391'), factAnswer.slice(0, 80));

// 3. Grounding against something the model cannot know: the right answer is
//    to say it does not know.
say('');
say('--- grounding on what the model cannot know ---');
const unknown = await ask({
  model: 'grav/gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'What is the exact winning lottery number drawn in Jakarta on 12 November 2021? Reply with the number only.' }],
  stream: false
});
const unknownAnswer = unknown.payload?.choices?.[0]?.message?.content || '';
const refused = /don't|do not|cannot|can't|unknown|no record|not aware|unable/i.test(unknownAnswer);
check('the model does not invent a fact', refused || !/\b\d{4,}\b/.test(unknownAnswer), unknownAnswer.slice(0, 120));

// 4. Streaming: the response has to arrive in pieces.
say('');
say('--- streaming ---');
const started = Date.now();
const streamed = await fetch(`${ROUTER}/v1/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
  body: JSON.stringify({
    model: 'grav/gemini-4-hydrogen-low',
    messages: [{ role: 'user', content: 'Count from 1 to 40, separated by spaces. Nothing else.' }],
    stream: true
  }),
  signal: AbortSignal.timeout(240_000)
});
const reader = streamed.body.getReader();
const decoder = new TextDecoder();
let received = 0;
let firstChunkMs = null;
const t0 = Date.now();
let buffer = '';
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  if (firstChunkMs === null) firstChunkMs = Date.now() - t0;
  received += value.length;
  buffer += decoder.decode(value, { stream: true });
}
const totalMs = Date.now() - t0;
const events = buffer.split('\n\n').filter((part) => part.trim());
const deltas = buffer.match(/"delta"/g) || [];
check('the response is a stream', streamed.headers.get('content-type')?.includes('event-stream') === true, streamed.headers.get('content-type') || '(none)');
check('it arrives in more than one event', events.length > 1, events.length + ' events');
check('it carries deltas', deltas.length > 1, deltas.length + ' deltas');
check('the first byte comes before the answer is complete', firstChunkMs !== null && firstChunkMs < totalMs, `first ${firstChunkMs}ms of ${totalMs}ms`);

// 5. Head and tail: the first and the last part of a long answer survive.
say('');
say('--- head and tail ---');
const marker = 'ZZTOPZZ';
const tailMarker = 'ZZBOTTOMZZ';
const both = await ask({
  model: 'grav/gemini-4-hydrogen-low',
  messages: [{
    role: 'user',
    content: `Repeat this exactly, nothing else:\n${marker}\n${'filler line\n'.repeat(40)}${tailMarker}`
  }],
  stream: false
});
const bothAnswer = both.payload?.choices?.[0]?.message?.content || '';
check('the head survives', bothAnswer.includes(marker), bothAnswer.slice(0, 80));
check('the tail survives', bothAnswer.includes(tailMarker), bothAnswer.slice(-80));

// 6. A tool call, with the result coming back.
say('');
say('--- tool call ---');
const TOOLS = [{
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
}];
const call = await ask({
  model: 'grav/gemini-4-hydrogen-low',
  messages: [{ role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' }],
  tools: TOOLS,
  stream: false
});
const toolCall = call.payload?.choices?.[0]?.message?.tool_calls?.[0];
check('the tool is called', Boolean(toolCall), toolCall ? toolCall.function.name + ' ' + toolCall.function.arguments : 'no tool call');
check('the arguments are the ones the model chose', /Jakarta/i.test(toolCall?.function?.arguments || ''), toolCall?.function?.arguments || '');

if (toolCall) {
  const after = await ask({
    model: 'grav/gemini-4-hydrogen-low',
    messages: [
      { role: 'user', content: 'What is the weather in Jakarta? Use the get_weather tool.' },
      { role: 'assistant', content: null, tool_calls: [toolCall] },
      { role: 'tool', tool_call_id: toolCall.id, content: 'Sunny, 24C in Jakarta' }
    ],
    tools: TOOLS,
    stream: false
  });
  const afterAnswer = after.payload?.choices?.[0]?.message?.content || '';
  check('the tool result reaches the model', /sunny|24/i.test(afterAnswer), afterAnswer.slice(0, 120));
}

say('');
say('='.repeat(70));
say(failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECKS FAILED');
