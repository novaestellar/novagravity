import test from 'node:test';
import assert from 'node:assert/strict';

import { parseAgyStreamLine, agyStreamToChunks } from '../src/data/agy-bridge.mjs';

// agy --output-format stream-json writes one NDJSON object per line:
//
//   {"event":"init","conversation_id":"...","init":{...}}
//   {"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"OK"}}
//   {"event":"step_update","step_update":{"step_type":"tool","tool_name":"run_command","tool_info":{...}}}
//   {"event":"result","result":{"status":"SUCCESS","response":"OK\n","usage":{...}}}
//
// The bridge turns that into the OpenAI chunk shape novagravity already
// emits, so the route above it does not change.

test('a_text_delta_becomes_an_openai_content_delta', () => {
  const parsed = parseAgyStreamLine(
    JSON.stringify({
      event: 'step_update',
      step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: 'Hello' }
    })
  );

  assert.equal(parsed.kind, 'text');
  assert.equal(parsed.text, 'Hello');
});

test('a_tool_step_is_recognised_as_a_tool_call', () => {
  const parsed = parseAgyStreamLine(
    JSON.stringify({
      event: 'step_update',
      step_update: {
        step_type: 'tool',
        state: 'DONE',
        tool_name: 'run_command',
        tool_info: { name: 'run_command', parameters: { command_line: 'echo hi' } },
        output: 'hi'
      }
    })
  );

  assert.equal(parsed.kind, 'tool');
  assert.equal(parsed.toolName, 'run_command');
  assert.deepEqual(parsed.parameters, { command_line: 'echo hi' });
});

test('a_tool_that_starts_and_then_finishes_is_counted_once', () => {
  // agy reports the same call twice: ACTIVE when it starts, DONE when it
  // finishes. A caller must not see it twice.
  const lines = [
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { command_line: 'echo hi' } } } }),
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', state: 'DONE', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { command_line: 'echo hi' } }, output: 'hi' } })
  ];

  const out = agyStreamToChunks(lines);

  assert.equal(out.toolCalls.length, 1);
  assert.equal(out.toolCalls[0].output, 'hi');
});

test('the_result_event_carries_the_final_text_and_the_usage', () => {
  const parsed = parseAgyStreamLine(
    JSON.stringify({
      event: 'result',
      result: {
        status: 'SUCCESS',
        response: 'OK\n',
        usage: { input_tokens: 11164, output_tokens: 2, total_tokens: 11166 }
      }
    })
  );

  assert.equal(parsed.kind, 'result');
  assert.equal(parsed.text, 'OK\n');
  assert.equal(parsed.status, 'SUCCESS');
  assert.equal(parsed.usage.input_tokens, 11164);
  assert.equal(parsed.usage.output_tokens, 2);
});

test('the_init_event_is_ignored_but_its_conversation_id_is_kept', () => {
  const parsed = parseAgyStreamLine(
    JSON.stringify({ event: 'init', conversation_id: 'conv-1', init: { model: 'gemini-4-hydrogen-low' } })
  );

  assert.equal(parsed.kind, 'init');
  assert.equal(parsed.conversationId, 'conv-1');
});

test('a_malformed_line_is_reported_rather_than_throwing', () => {
  const parsed = parseAgyStreamLine('{ not json');

  assert.equal(parsed.kind, 'error');
  assert.ok(parsed.message);
});

test('an_empty_line_is_skipped', () => {
  assert.equal(parseAgyStreamLine(''), null);
  assert.equal(parseAgyStreamLine('   '), null);
});

test('a_stream_becomes_the_text_deltas_the_result_and_the_tool_calls', () => {
  const lines = [
    JSON.stringify({ event: 'init', conversation_id: 'conv-1', init: { model: 'm' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: 'He' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: 'llo' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'tool', state: 'DONE', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { a: 1 } } } }),
    JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Hello\n', usage: { input_tokens: 5, output_tokens: 2 } } })
  ];

  const out = agyStreamToChunks(lines);

  assert.equal(out.conversationId, 'conv-1');
  assert.equal(out.text, 'Hello');
  assert.equal(out.status, 'SUCCESS');
  assert.deepEqual(out.deltas, ['He', 'llo']);
  assert.equal(out.toolCalls.length, 1);
  assert.equal(out.toolCalls[0].name, 'run_command');
  assert.deepEqual(out.toolCalls[0].arguments, { a: 1 });
  assert.equal(out.usage.input_tokens, 5);
});

test('a_failed_result_keeps_the_status_so_the_caller_can_rotate', () => {
  const lines = [
    JSON.stringify({ event: 'result', result: { status: 'ERROR', response: '', error: '429 RESOURCE_EXHAUSTED' } })
  ];

  const out = agyStreamToChunks(lines);

  assert.equal(out.status, 'ERROR');
  assert.equal(out.error, '429 RESOURCE_EXHAUSTED');
});

test('a_stream_without_a_result_still_reports_what_it_saw', () => {
  const lines = [
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: 'partial' } })
  ];

  const out = agyStreamToChunks(lines);

  assert.equal(out.text, 'partial');
  assert.equal(out.status, 'unknown');
});
