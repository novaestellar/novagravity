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
