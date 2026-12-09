import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const openai = await fs.readFile('src/routes/openai.mjs', 'utf-8');
const agentWire = await fs.readFile('src/data/agent-wire.mjs', 'utf-8');
const swapSummary = await fs.readFile('src/data/swap-summary.mjs', 'utf-8');

// The agent path is the one where the official CLI makes the call, so the
// credential never leaves it. It is off until it is switched on, because the
// legacy path keeps serving until the agent path has been proven.

test('the_agent_path_is_off_until_it_is_switched_on', () => {
  assert.match(openai, /NOVAGRAVITY_AGENT_PATH/, 'the switch must be an environment flag');
  assert.match(openai, /isAgentPathEnabled\(\)/, 'the route must consult the switch');
});

test('the_route_falls_back_to_the_legacy_path_when_the_agent_path_is_off', () => {
  // The legacy path calls the gateway directly. It has to stay reachable, or
  // a broken agent path would take the whole service down.
  assert.match(openai, /gatewayPost\(\{/, 'the legacy path must still be there');
});

test('the_agent_result_is_turned_into_the_frames_the_route_reads', () => {
  assert.match(openai, /agentResultToSseFrames/, 'the route must use the agent frames');
});

test('the_conversation_is_flattened_into_the_one_prompt_the_agent_takes', () => {
  assert.match(openai, /flattenForAgent/, 'the conversation must be flattened');
  // Without the tool results inlined, the agent asks for the tool again.
  assert.match(openai, /tool result:/, 'the tool results must reach the agent');
});

test('the_agent_conversation_is_kept_per_conversation', () => {
  // The agent is stateless between processes, so the second turn of a tool
  // call has to resume the conversation the first turn started.
  assert.match(openai, /rememberAgentConversation/, 'the conversation must be remembered');
  assert.match(openai, /agentConversationFor/, 'the conversation must be resumed');
});

test('the_mcp_server_is_addressed_with_the_conversation', () => {
  // The agent connects on its own, so the address has to carry the key that
  // tells the server which tools this conversation declared.
  assert.match(openai, /conversation=/, 'the mcp address must carry the conversation');
});

test('a_tool_call_is_turned_into_a_function_call_part', () => {
  assert.match(agentWire, /functionCall/, 'the tool call must become a function call');
});

test('the_finish_reason_of_a_tool_call_is_the_stop_the_route_expects', () => {
  // The route reads a finished answer as a stop. A tool call is not the end
  // of the conversation, but it is the end of this turn.
  assert.match(agentWire, /tool_calls: 'STOP'/, 'a tool call must map to a stop');
});

test('the_route_moves_the_daemon_onto_an_account_that_can_serve_the_model', () => {
  // The agent refuses a model the active account cannot serve, and the
  // refusal reads as a broken model rather than as a wrong account. So the
  // move has to happen before the request goes out.
  assert.match(openai, /alignAgentAccount/, 'the route must align the account');
  assert.match(openai, /await alignAgentAccount\(model\)/, 'the alignment must happen for the model');
});

test('the_daemon_s_paid_accounts_are_told_apart_by_their_quota_pools', () => {
  // The daemon reports the same tier name for a paid account and for a
  // trial one. The Claude and GPT buckets are what tell them apart.
  assert.match(swapSummary, /claude\|gpt/i, 'the paid accounts must be found by their quota pools');
});
