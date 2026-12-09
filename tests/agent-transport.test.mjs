import test from 'node:test';
import assert from 'node:assert/strict';

import { buildAgentRequest, normalizeAgentResult } from '../src/data/agent-transport.mjs';

// The agent transport is the one place that talks to the model, whichever
// way it goes.
//
//   print - agy -p --output-format stream-json. The whole response arrives
//           as one string, then it is split into the pieces the OpenAI route
//           expects: the text, the tool calls, the usage, the finish reason.
//
//   acp   - an ACP session. The text arrives in chunks, so it can be
//           streamed, and the caller's tools travel through the MCP server.
//
// Both have to produce the same shape, so the route above them does not
// have to know which one ran.

test('a_request_is_built_with_the_prompt_and_the_model', () => {
  const request = buildAgentRequest({
    prompt: 'hello',
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(request.prompt, 'hello');
  assert.equal(request.model, 'gemini-4-hydrogen-low');
});

test('the_system_prompt_travels_with_the_request', () => {
  const request = buildAgentRequest({
    prompt: 'hello',
    model: 'gemini-4-hydrogen-low',
    systemPrompt: 'You are a helpful assistant.'
  });

  assert.equal(request.systemPrompt, 'You are a helpful assistant.');
});

test('the_caller_tools_travel_with_the_request', () => {
  const tools = [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }];
  const request = buildAgentRequest({ prompt: 'hello', tools });

  assert.deepEqual(request.tools, tools);
});

test('the_result_of_the_print_transport_carries_the_text', () => {
  const result = normalizeAgentResult({
    ok: true,
    status: 200,
    ms: 1200,
    text: 'Hello there',
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }
  });

  assert.equal(result.ok, true);
  assert.equal(result.text, 'Hello there');
  assert.equal(result.finishReason, 'stop');
  assert.equal(result.usage.total_tokens, 110);
  assert.deepEqual(result.toolCalls, []);
});

test('the_result_of_the_acp_transport_carries_the_tool_calls', () => {
  const result = normalizeAgentResult({
    ok: true,
    status: 200,
    ms: 1200,
    text: 'Checking the weather',
    toolCalls: [{ name: 'get_weather', arguments: { city: 'Jakarta' } }],
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }
  });

  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].name, 'get_weather');
});

test('a_failed_request_keeps_its_status_and_its_error', () => {
  const result = normalizeAgentResult({
    ok: false,
    status: 429,
    ms: 400,
    error: 'RESOURCE_EXHAUSTED',
    text: ''
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 429);
  assert.equal(result.error, 'RESOURCE_EXHAUSTED');
});

test('a_request_with_no_text_but_with_tool_calls_is_still_a_success', () => {
  // The agent may end its turn by calling a tool rather than by answering.
  const result = normalizeAgentResult({
    ok: true,
    status: 200,
    ms: 900,
    text: '',
    toolCalls: [{ name: 'get_weather', arguments: {} }]
  });

  assert.equal(result.ok, true);
});

test('an_empty_response_with_nothing_at_all_is_a_failure', () => {
  const result = normalizeAgentResult({ ok: true, status: 200, ms: 100, text: '' });

  assert.equal(result.ok, false);
  assert.ok(result.error);
});

test('the_usage_is_read_from_whichever_transport_ran', () => {
  const fromPrint = normalizeAgentResult({ ok: true, status: 200, ms: 1, text: 'x', usage: { total_tokens: 42 } });
  const fromAcp = normalizeAgentResult({
    ok: true,
    status: 200,
    ms: 1,
    text: 'x',
    usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 42 }
  });

  assert.equal(fromPrint.usage.total_tokens, 42);
  assert.equal(fromAcp.usage.total_tokens, 42);
});

test('a_result_without_usage_reports_zero_rather_than_undefined', () => {
  const result = normalizeAgentResult({ ok: true, status: 200, ms: 1, text: 'x' });

  assert.equal(result.usage.total_tokens, 0);
  assert.equal(result.usage.prompt_tokens, 0);
  assert.equal(result.usage.completion_tokens, 0);
});
