// How fine-grained is the streaming?
//
// The route sends the agent's frames as the gateway would have sent them. If
// the whole answer arrives in one frame, the client sees a response, not a
// stream - and a tool-heavy agent loop waits for everything before it starts
// working.
//
// This measures the frame sizes and the gaps between them.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'stream-granularity.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const ROUTER = 'http://127.0.0.1:20128';
const KEY = process.env.NINE_ROUTER_API_KEY || 'sk-novagravity-local';

say('STREAM GRANULARITY - ' + new Date().toISOString());
say('='.repeat(70));

const started = Date.now();
const response = await fetch(`${ROUTER}/v1/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
  body: JSON.stringify({
    model: 'grav/gemini-4-hydrogen-low',
    messages: [{ role: 'user', content: 'Count from 1 to 60, separated by spaces. Nothing else.' }],
    stream: true
  }),
  signal: AbortSignal.timeout(240_000)
});

const reader = response.body.getReader();
const decoder = new TextDecoder();
const chunks = [];
let buffer = '';
const t0 = Date.now();

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  chunks.push({ at: Date.now() - t0, bytes: value.length });
  buffer += decoder.decode(value, { stream: true });
}

const totalMs = Date.now() - t0;
const frames = buffer.split('\n\n').filter((part) => part.trim());

say('');
say('  content-type : ' + response.headers.get('content-type'));
say('  network chunks: ' + chunks.length);
say('  sse frames   : ' + frames.length);
say('  total        : ' + totalMs + 'ms');
say('');
say('  --- the frames ---');
for (const [index, frame] of frames.entries()) {
  const text = (frame.match(/"content":"([^"]*)"/) || [])[1] || '';
  say(`  frame ${index}: ${text.length} chars  ${JSON.stringify(text.slice(0, 70))}`);
}

say('');
say('  --- the chunk timeline ---');
for (const [index, chunk] of chunks.slice(0, 20).entries()) {
  say(`  chunk ${index}: +${chunk.at}ms  ${chunk.bytes} bytes`);
}
if (chunks.length > 20) say('  ... and ' + (chunks.length - 20) + ' more');

say('');
say('  the gaps between chunks (ms):');
const gaps = chunks.slice(1).map((chunk, index) => chunk.at - chunks[index].at);
say('    ' + gaps.slice(0, 20).join(', '));

const textFrames = frames.filter((frame) => /"delta"/.test(frame)).length;
say('');
say('  frames with a delta: ' + textFrames);
say('  frames that carry the whole answer: ' + (frames.length - textFrames));
