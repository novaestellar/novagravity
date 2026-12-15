import test from 'node:test';
import assert from 'node:assert/strict';

import { agentDeltaToSseFrame, agentResultToSseFrames, agentResultToJsonPayload } from '../src/data/agent-wire.mjs';

// The route above reads the upstream response as SSE or JSON, because that
// is what the gateway sends. The agent path produces a plain result, so it
// has to be turned into the same frames the route already understands.
//
// Doing it this way means the route, the rotation, the rate guard and the
// audit log all keep working unchanged: only the bytes that leave the
// process differ.

test('a_text_answer_becomes_one_sse_frame', () => {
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
  assert.ok(frames[0].includes('data:'));
});

test('the_frame_carries_the_text', () => {
  const frames = agentResultToSseFrames({
    ok: true,
    status: 200,
    ms: 100,
    text: 'Hello there',
    toolCalls: [],
    usage: {},
    finishReason: 'stop'
  });

  assert.ok(frames[0].includes('Hello there'));
});

test('the_frame_carries_the_usage', () => {
  const frames = agentResultToSseFrames({
    ok: true,
    status: 200,
    ms: 100,
    text: 'x',
    toolCalls: [],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    finishReason: 'stop'
  });

  assert.ok(frames[0].includes('"totalTokenCount":12') || frames[0].includes('"total_tokens":12'));
});

test('a_tool_call_becomes_a_function_call_part', () => {
  const frames = agentResultToSseFrames({
    ok: true,
    status: 200,
    ms: 100,
    text: '',
    toolCalls: [{ name: 'get_weather', arguments: { city: 'Jakarta' } }],
    usage: {},
    finishReason: 'stop'
  });

  assert.ok(frames[0].includes('functionCall'));
  assert.ok(frames[0].includes('get_weather'));
  assert.ok(frames[0].includes('Jakarta'));
});

test('the_finish_reason_is_carried', () => {
  const frames = agentResultToSseFrames({
    ok: true,
    status: 200,
    ms: 100,
    text: 'x',
    toolCalls: [],
    usage: {},
    finishReason: 'length'
  });

  assert.ok(frames[0].includes('MAX_TOKENS'));
});

test('a_failed_answer_becomes_an_error_frame', () => {
  const frames = agentResultToSseFrames({
    ok: false,
    status: 429,
    ms: 100,
    text: '',
    toolCalls: [],
    usage: {},
    error: 'RESOURCE_EXHAUSTED'
  });

  assert.ok(frames.some((frame) => frame.includes('RESOURCE_EXHAUSTED')));
});

test('the_json_payload_carries_the_text', () => {
  const payload = agentResultToJsonPayload({
    ok: true,
    status: 200,
    ms: 100,
    text: 'Hello there',
    toolCalls: [],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    finishReason: 'stop'
  });

  const candidates = payload.candidates || [];
  assert.ok(candidates.length > 0);
  assert.ok(candidates[0].content?.parts?.some((part) => part.text === 'Hello there'));
});

test('the_json_payload_carries_the_tool_call', () => {
  const payload = agentResultToJsonPayload({
    ok: true,
    status: 200,
    ms: 100,
    text: '',
    toolCalls: [{ name: 'get_weather', arguments: { city: 'Jakarta' } }],
    usage: {},
    finishReason: 'stop'
  });

  const parts = payload.candidates?.[0]?.content?.parts || [];
  assert.ok(parts.some((part) => part.functionCall?.name === 'get_weather'));
});

test('the_json_payload_carries_the_finish_reason', () => {
  const payload = agentResultToJsonPayload({
    ok: true,
    status: 200,
    ms: 100,
    text: 'x',
    toolCalls: [],
    usage: {},
    finishReason: 'length'
  });

  assert.equal(payload.candidates?.[0]?.finishReason, 'MAX_TOKENS');
});

test('the_json_payload_carries_the_usage', () => {
  const payload = agentResultToJsonPayload({
    ok: true,
    status: 200,
    ms: 100,
    text: 'x',
    toolCalls: [],
    usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    finishReason: 'stop'
  });

  assert.equal(payload.usageMetadata?.totalTokenCount, 12);
});

test('a_reasoning_chunk_becomes_a_thought_part', () => {
  // The frame is in the gateway shape, so reasoning travels as a thought
  // part - the shape the route already converts.
  const frame = agentDeltaToSseFrame('', { reasoning: 'weighing it' });
  const payload = JSON.parse(frame.replace(/^data: /, ''));

  assert.deepEqual(payload.candidates[0].content.parts, [{ text: 'weighing it', thought: true }]);
});

test('a_reasoning_chunk_is_not_the_answer', () => {
  const frame = agentDeltaToSseFrame('', { reasoning: 'weighing it' });
  const payload = JSON.parse(frame.replace(/^data: /, ''));

  assert.ok(!payload.candidates[0].content.parts.some((part) => part.text && !part.thought));
});
