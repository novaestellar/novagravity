import test from 'node:test';
import assert from 'node:assert/strict';

import { buildAgyArgs, AGY_MODEL_MAP, toAgyModel } from '../src/data/agy-runner.mjs';

test('the_agy_call_asks_for_the_stream_json_format', () => {
  // The text format gives one blob at the end. The streaming format gives
  // the deltas, so the OpenAI route can stream the way it does today.
  const args = buildAgyArgs({ prompt: 'hello' });
  assert.ok(args.includes('--output-format'));
  assert.ok(args.includes('stream-json'));
  assert.ok(args.includes('--print'));
});

test('the_prompt_follows_the_print_flag_immediately', () => {
  // agy reads the value that follows --print as the prompt. A flag in
  // between would be taken as the prompt instead, and agy refuses the call.
  const args = buildAgyArgs({ prompt: 'hello' });
  assert.equal(args[0], '--print');
  assert.equal(args[1], 'hello');
});

test('a_model_is_passed_through_when_it_is_known', () => {
  const args = buildAgyArgs({ prompt: 'hello', model: 'gemini-4-hydrogen-low' });
  assert.ok(args.includes('--model'));
  assert.ok(args.includes('gemini-4-hydrogen-low'));
});

test('an_unknown_model_is_not_passed_so_agy_can_use_its_default', () => {
  // agy rejects a model it does not know, which would fail the request
  // instead of falling back.
  const args = buildAgyArgs({ prompt: 'hello', model: 'not-a-real-model' });
  assert.equal(args.includes('--model'), false);
});

test('a_disabled_model_suffix_is_stripped_before_the_model_is_passed', () => {
  // The gateway lists a disabled row as "claude-opus-5-5-disabled". agy
  // knows the model as "claude-opus-5-5-high" and would reject the suffixed
  // name outright.
  assert.equal(toAgyModel('claude-opus-5-5-disabled'), 'claude-opus-5-5-high');
  assert.equal(toAgyModel('gemini-4-neon-disabled'), 'gemini-4-neon-high');
});

test('a_gateway_model_that_agy_also_knows_is_passed_through', () => {
  assert.equal(toAgyModel('gemini-4-hydrogen-low'), 'gemini-4-hydrogen-low');
});

test('a_model_the_gateway_knows_but_agy_does_not_is_dropped', () => {
  // gemini-3.1-flash-image has no CLI counterpart. Passing it would make
  // agy reject the whole request.
  assert.equal(toAgyModel('gemini-3.1-flash-image'), null);
});

test('the_model_map_holds_the_disabled_rows_that_agy_can_serve', () => {
  assert.equal(AGY_MODEL_MAP['claude-opus-5-5-disabled'], 'claude-opus-5-5-high');
  assert.equal(AGY_MODEL_MAP['claude-sonnet-5-5-disabled'], 'claude-sonnet-5-5-high');
});

test('a_conversation_id_resumes_the_same_session', () => {
  const args = buildAgyArgs({ prompt: 'hello', conversationId: 'conv-1' });
  assert.ok(args.includes('--conversation'));
  assert.ok(args.includes('conv-1'));
});

test('the_system_prompt_needs_no_flag_because_agy_reads_a_context_file', () => {
  // agy has no system-prompt flag. It reads its instructions from a file in
  // the working directory, so the prompt is written there and the run
  // happens in its own directory. A flag would only make agy reject the
  // call, so none is added.
  const args = buildAgyArgs({ prompt: 'hello', systemPrompt: 'You are a helpful assistant.' });
  assert.equal(args.includes('--system-prompt'), false);
  assert.equal(args.includes('--context-file'), false);
  assert.ok(args.includes('--print'));
});

test('no_system_prompt_means_no_extra_flag', () => {
  const args = buildAgyArgs({ prompt: 'hello' });
  assert.equal(args.includes('--system-prompt'), false);
});

test('the_effort_flag_is_passed_when_it_is_known', () => {
  const args = buildAgyArgs({ prompt: 'hello', effort: 'high' });
  assert.ok(args.includes('--effort'));
  assert.ok(args.includes('high'));
});

test('an_unknown_effort_is_not_passed', () => {
  const args = buildAgyArgs({ prompt: 'hello', effort: 'turbo' });
  assert.equal(args.includes('--effort'), false);
});
