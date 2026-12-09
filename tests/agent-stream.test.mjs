import test from 'node:test';
import assert from 'node:assert/strict';

import { agentDeltaToSseFrame, agentResultToSseFrames, agentUsageToSseFrame } from '../src/data/agent-wire.mjs';

// The frames have to be in the gateway's shape, not the OpenAI shape: the
// route reads the upstream response as gateway frames and converts them. A
// frame in any other shape is dropped there without a word, which is exactly
// what an empty stream looks like from the outside.

function payloadOf(frame) {
  return JSON.parse(frame.replace(/^data: /, '').trim());
}

test('a_text_delta_becomes_one_frame', () => {
  const frame = agentDeltaToSseFrame('Hello');

  assert.ok(frame.startsWith('data: '));
  const payload = payloadOf(frame);
  assert.equal(payload.candidates[0].content.parts[0].text, 'Hello');
});

test('the_delta_frame_carries_the_role', () => {
  const payload = payloadOf(agentDeltaToSseFrame('Hello'));

  assert.equal(payload.candidates[0].content.role, 'model');
});

test('the_delta_frame_has_no_finish_reason', () => {
  // A finish reason ends the turn. A delta must not carry one, or the client
  // stops reading at the first chunk.
  const payload = payloadOf(agentDeltaToSseFrame('Hello'));

  assert.equal(payload.candidates[0].finishReason, undefined);
});

test('an_empty_delta_produces_no_frame', () => {
  assert.equal(agentDeltaToSseFrame(''), null);
  assert.equal(agentDeltaToSseFrame(null), null);
});

test('the_usage_comes_in_its_own_frame_at_the_end', () => {
  const frame = agentUsageToSseFrame({ prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 });

  assert.ok(frame.startsWith('data: '));
  const payload = payloadOf(frame);
  assert.equal(payload.usageMetadata.totalTokenCount, 12);
  assert.equal(payload.usageMetadata.promptTokenCount, 10);
  assert.equal(payload.usageMetadata.candidatesTokenCount, 2);
});

test('the_usage_frame_carries_the_finish_reason', () => {
  const payload = payloadOf(agentUsageToSseFrame({ total_tokens: 1 }, 'stop'));

  assert.equal(payload.candidates[0].finishReason, 'STOP');
});

test('a_tool_call_becomes_a_frame_with_the_call', () => {
  const frame = agentDeltaToSseFrame('', {
    toolCalls: [{ id: 'call-1', name: 'get_weather', arguments: '{"city":"Jakarta"}' }]
  });

  const payload = payloadOf(frame);
  const call = payload.candidates[0].content.parts[0].functionCall;
  assert.equal(call.name, 'get_weather');
  assert.equal(call.args.city, 'Jakarta');
});

test('the_frames_of_a_whole_result_still_hold_everything', () => {
  const frames = agentResultToSseFrames({
    ok: true,
    status: 200,
    ms: 100,
    text: 'Hello there',
    toolCalls: [],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    finishReason: 'stop'
  });

  assert.equal(frames.length, 1);
  assert.ok(frames[0].includes('Hello there'));
});
