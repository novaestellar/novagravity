import test from 'node:test';
import assert from 'node:assert/strict';

import { looksLikeWaitingForCaller } from '../src/data/agent-runtime.mjs';

// An answer that only waits for the caller - with nothing for the caller to
// run - is a dead end, and the route reports it as a failure.

test('the marker itself is a waiting answer', () => {
  assert.equal(looksLikeWaitingForCaller('The tool is executed by the caller. Await its answer.'), true);
});

test('the ways the model says it waits are waiting answers', () => {
  assert.equal(looksLikeWaitingForCaller('I am awaiting the result of the tool.'), true);
  assert.equal(looksLikeWaitingForCaller("Waiting for the caller's tool results before proceeding."), true);
});

test('a real answer is not a waiting answer', () => {
  assert.equal(looksLikeWaitingForCaller('The file has 42 lines and the test passes.'), false);
  assert.equal(looksLikeWaitingForCaller(''), false);
  assert.equal(looksLikeWaitingForCaller(null), false);
});

test('a paragraph that quotes the marker is an answer, not a wait', () => {
  // A real reply about this gateway can quote the marker sentence. Failing
  // it after it was streamed cuts the paragraph off and loops the turn.
  const quoted = 'The gateway answers a caller-owned tool with the banner "The tool is executed by the caller. Await its answer." and then the model ends its turn so the caller can run the tool and send the result back. That is the whole round trip.';
  assert.equal(looksLikeWaitingForCaller(quoted), false);
  const longer = quoted + ' A real explanation runs for a full paragraph and may quote the marker more than once; none of that makes it a turn that is only waiting.';
  assert.ok(longer.length > 240, 'the longer sample is a paragraph');
  assert.equal(looksLikeWaitingForCaller(longer), false);
});

test('the marker loosened by punctuation is still a waiting answer', () => {
  assert.equal(looksLikeWaitingForCaller('"The tool is executed by the caller. Await its answer."'), true);
  assert.equal(looksLikeWaitingForCaller('The tool is executed by the caller. Await its answer. ...'), true);
});
