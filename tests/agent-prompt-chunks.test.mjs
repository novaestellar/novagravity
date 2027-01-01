import test from 'node:test';
import assert from 'node:assert/strict';

import { splitAgentPrompt, primingPromptText, finalPromptText, primeSessionWithHistory, promptChunksFor } from '../src/data/agent-runtime.mjs';

// agy truncates one prompt at 192,001 characters and keeps the head. A long
// conversation flattened into one prompt therefore loses its newest messages
// and the instruction at the end. The bridge sends the history as several
// prompts instead, each under a safe cap.

test('a short prompt stays one chunk', () => {
  assert.deepEqual(splitAgentPrompt('hello', 100), ['hello']);
  assert.deepEqual(splitAgentPrompt('', 100), []);
  assert.deepEqual(splitAgentPrompt(null, 100), []);
});

test('a long prompt is split into chunks that each fit the cap', () => {
  const paragraph = 'x'.repeat(100);
  const text = Array.from({ length: 50 }, (_, i) => `paragraph ${i} ${paragraph}`).join('\n\n');
  const chunks = splitAgentPrompt(text, 1000);
  assert.ok(chunks.length > 1, 'a long text must be split');
  for (const chunk of chunks) assert.ok(chunk.length <= 1000, `chunk of ${chunk.length} exceeds the cap`);
  // Nothing is lost: joining the chunks gives the original text back.
  assert.equal(chunks.join('\n\n').replace(/\n{3,}/g, '\n\n'), text.replace(/\n{3,}/g, '\n\n'));
});

test('the split prefers paragraph boundaries', () => {
  const text = `${'a'.repeat(400)}\n\n${'b'.repeat(400)}\n\n${'c'.repeat(400)}`;
  const chunks = splitAgentPrompt(text, 500);
  assert.equal(chunks[0], 'a'.repeat(400), 'the first paragraph is the first chunk');
  assert.equal(chunks[1], 'b'.repeat(400));
});

test('one paragraph longer than the cap is split anyway', () => {
  const chunks = splitAgentPrompt('y'.repeat(2500), 1000);
  assert.equal(chunks.length, 3);
  for (const chunk of chunks) assert.ok(chunk.length <= 1000);
  assert.equal(chunks.join(''), 'y'.repeat(2500));
});

test('a priming prompt says it is history and avoids training a bare OK reply', () => {
  const text = primingPromptText('the history', 2, 5);
  assert.match(text, /2 of 5/);
  assert.match(text, /the history/);
  assert.match(text, /NOTED_PART_2/);
  assert.doesNotMatch(text, /Reply with exactly: OK/);
});

test('the final chunk after priming marks the end of history and asks for a full answer', () => {
  assert.equal(finalPromptText('only chunk', 1), 'only chunk');
  const wrapped = finalPromptText('actual question', 4);
  assert.match(wrapped, /4 parts/);
  assert.match(wrapped, /actual question/);
  assert.match(wrapped, /NOTED_PART/);
});

test('a session is primed with every chunk but the last', async () => {
  const sent = [];
  const session = { prompt: async (text, options) => { sent.push({ text, options }); return { text: 'OK', refused: false }; } };
  const result = await primeSessionWithHistory(session, ['one', 'two', 'three'], { signal: null });
  assert.equal(result, null);
  assert.equal(sent.length, 2, 'the last chunk is the real turn, not a prime');
  assert.match(sent[0].text, /1 of 3/);
  assert.match(sent[0].text, /one/);
  assert.match(sent[1].text, /2 of 3/);
});

test('a priming turn that is refused is returned, not ignored', async () => {
  const session = { prompt: async () => ({ text: 'quota', refused: true }) };
  const result = await primeSessionWithHistory(session, ['one', 'two'], {});
  assert.equal(result.refused, true);
});

test('a single chunk is not primed', async () => {
  let calls = 0;
  const session = { prompt: async () => { calls += 1; return { refused: false }; } };
  assert.equal(await primeSessionWithHistory(session, ['only'], {}), null);
  assert.equal(calls, 0);
});

test('priming stops at the time budget so the real turn beats the client timeout', async () => {
  // A long re-prime sends each history chunk as a silent turn, and no content
  // reaches the client while it runs. 9router drops a combo stream whose first
  // content never arrives (STREAM_FIRST_CHUNK_TIMEOUT_MS = 200s), so priming
  // must yield to the real turn before that: partial context with an answer
  // beats a timeout with no answer.
  let primed = 0;
  let clock = 0;
  const session = { prompt: async () => { primed += 1; clock += 100; return { refused: false }; } };
  const chunks = Array.from({ length: 10 }, (_, i) => `chunk ${i}`); // 9 primeable + 1 real
  await primeSessionWithHistory(session, chunks, { budgetMs: 250, now: () => clock });
  assert.ok(primed < 9, `priming must stop at the budget, not run all ${chunks.length - 1} chunks (ran ${primed})`);
  assert.ok(primed >= 1, 'at least the oldest chunk is still primed');
});

test('the full prompt is used for priming only when the resume failed', () => {
  const delta = ['delta'];
  const full = ['full one', 'full two'];
  assert.deepEqual(promptChunksFor({ resumeFailed: false, promptChunks: delta, fullPromptChunks: full }), delta);
  assert.deepEqual(promptChunksFor({ resumeFailed: true, promptChunks: delta, fullPromptChunks: full }), full);
  // A caller that sends no chunks at all still gets a safe split.
  const fallback = promptChunksFor({ resumeFailed: false, prompt: 'z'.repeat(2500), maxChars: 1000 });
  assert.equal(fallback.length, 3);
});

test('the runtime primes the session and streams only the last chunk', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile('src/data/agent-runtime.mjs', 'utf-8');
  assert.match(source, /primeSessionWithHistory\(session, chunks/, 'the history must be primed in pieces');
  assert.match(source, /chunks\[chunks\.length - 1\]/, 'the newest chunk is the real turn');
  // The priming turns must not stream into the client's answer.
  const priming = source.slice(source.indexOf('export async function primeSessionWithHistory'), source.indexOf('export function promptChunksFor'));
  assert.doesNotMatch(priming, /onText|onReasoning/, 'a priming turn must not stream');
});

test('the print fallback primes its chunks too', async () => {
  // The same cap applies to one `agy -p` run, so the fallback has to send a
  // long history in pieces as well, each run resuming the one before it.
  const fs = await import('node:fs/promises');
  const source = await fs.readFile('src/data/agent-runtime.mjs', 'utf-8');
  const print = source.slice(source.indexOf('async function runViaPrint'), source.indexOf('export const AGENT_PROMPT_MAX_CHARS'));
  assert.match(print, /promptChunksFor\(/, 'the print path must split too');
  assert.match(print, /primingPromptText\(/, 'its history runs are priming runs');
  assert.match(print, /conversationId: resumeId/, 'each run must resume the previous one');
  // The prompt travels on the command line, which Windows caps near 32k.
  const cap = Number((/PRINT_PROMPT_MAX_CHARS = ([\d_]+)/.exec(source)?.[1] || '').replace(/_/g, ''));
  assert.ok(cap > 0 && cap <= 24_000, `the print cap (${cap}) must fit the command line`);
});
