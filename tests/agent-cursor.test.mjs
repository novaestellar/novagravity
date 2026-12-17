import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cursorIsValid,
  deltaContents,
  messageFingerprint,
  nextCursor,
  textFingerprint
} from '../src/data/agent-cursor.mjs';

const turn = (text) => ({ role: 'user', parts: [{ text }] });

test('the first turn sends the whole conversation', () => {
  // No cursor yet: the agent has seen nothing.
  const contents = [turn('one'), turn('two')];
  assert.equal(cursorIsValid(contents, null), false);
  assert.deepEqual(deltaContents(contents, null), contents);
});

test('a later turn sends only what the agent has not read', () => {
  // The agent keeps its own memory; the prompt carries the new messages only.
  const contents = [turn('one'), turn('two'), turn('three')];
  const cursor = nextCursor(contents.slice(0, 2));

  assert.equal(cursorIsValid(contents, cursor), true);
  assert.deepEqual(deltaContents(contents, cursor), [turn('three')]);
});

test('a tool round trip sends the tool result, not the history', () => {
  const toolCall = { role: 'model', parts: [{ functionCall: { name: 'bash', args: { command: 'ls' } } }] };
  const toolResult = { role: 'user', parts: [{ functionResponse: { name: 'bash', response: { output: 'a.txt' } } }] };

  const afterTurn1 = [turn('list the files'), toolCall];
  const cursor = nextCursor(afterTurn1);

  const turn2 = [...afterTurn1, toolResult];
  assert.deepEqual(deltaContents(turn2, cursor), [toolResult]);
});

test('a rewritten history is not mistaken for an appended one', () => {
  // A compaction replaces the history with a summary. The last message the
  // agent read is no longer there, so the cursor must not be trusted.
  const original = [turn('one'), turn('two')];
  const cursor = nextCursor(original);

  const compacted = [turn('summary of the conversation'), turn('three')];
  assert.equal(cursorIsValid(compacted, cursor), false);
  assert.deepEqual(deltaContents(compacted, cursor), compacted);
});

test('a shorter history invalidates the cursor', () => {
  const cursor = nextCursor([turn('one'), turn('two'), turn('three')]);
  assert.equal(cursorIsValid([turn('one')], cursor), false);
});

test('a changed last message invalidates the cursor', () => {
  const cursor = nextCursor([turn('one'), turn('two')]);
  assert.equal(cursorIsValid([turn('one'), turn('two edited')], cursor), false);
});

test('the cursor records the system prompt it was sent with', () => {
  const contents = [turn('one')];
  const cursor = nextCursor(contents, { systemPrompt: 'you are a helper' });
  assert.equal(cursor.sysHash, textFingerprint('you are a helper'));
  assert.notEqual(cursor.sysHash, textFingerprint('you are another helper'));
});

test('the fingerprint is stable for equal messages and different for others', () => {
  assert.equal(messageFingerprint(turn('same')), messageFingerprint(turn('same')));
  assert.notEqual(messageFingerprint(turn('same')), messageFingerprint(turn('other')));
});

test('an empty conversation has no cursor', () => {
  assert.equal(nextCursor([]), null);
});

test('a repeated request with nothing new is not resumed as an empty delta', () => {
  // The caller sent the same conversation again (a retry of a request that
  // already reached the agent). An empty prompt is an error, so the cursor is
  // not trusted and the conversation is sent fresh.
  const contents = [turn('one'), turn('two')];
  const cursor = nextCursor(contents);

  assert.equal(cursorIsValid(contents, cursor), false);
  assert.deepEqual(deltaContents(contents, cursor), contents);
});
