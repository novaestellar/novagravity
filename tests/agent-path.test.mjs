import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const openai = await fs.readFile('src/routes/openai.mjs', 'utf-8');
const serverAddress = await fs.readFile('src/data/server-address.mjs', 'utf-8');
const agentWire = await fs.readFile('src/data/agent-wire.mjs', 'utf-8');
const swapSummary = await fs.readFile('src/data/swap-summary.mjs', 'utf-8');
const acpSession = await fs.readFile('src/data/acp-session.mjs', 'utf-8');

// The agent path is the one where the official CLI makes the call, so the
// credential never leaves it. It is off until it is switched on, because the
// legacy path keeps serving until the agent path has been proven.

test('the_agent_path_can_be_switched_off', () => {
  // The terms allow the official CLI to hold the credential, so the agent
  // path is the default. The legacy path stays reachable, so a problem in the
  // agent path can be routed around without a code change.
  assert.match(openai, /NOVAGRAVITY_AGENT_PATH/, 'the switch must exist');
  assert.match(openai, /'0'.*'false'|'false'.*'0'/, 'the switch must be able to turn it off');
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
  //
  // The address itself lives in one place, so the route and the address
  // builder have to agree on it.
  assert.match(openai, /mcpServerUrl/, 'the route must use the shared address');
  assert.match(serverAddress, /conversation=/, 'the mcp address must carry the conversation');
  assert.match(serverAddress, /\/mcp/, 'the address must point at the mcp server');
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

test('the_agent_path_never_asks_for_an_access_token', () => {
  // The credential belongs to the official CLI. novagravity must not fetch
  // one for it, or it would be holding the credential after all.
  assert.match(
    openai,
    /if \(isAgentPathEnabled\(\)\) \{\s*return \{ vault, account, accessToken: null \};/,
    'the agent path must not ask for an access token'
  );
});

test('the_legacy_path_still_asks_for_an_access_token', () => {
  // The legacy path is the fallback. It has to keep working, so it keeps
  // its own credential.
  assert.match(openai, /const token = await getAccessToken\(account\.refreshToken\)/, 'the legacy path must keep its credential');
});

test('the_agent_path_is_the_default', () => {
  // The terms allow the official CLI to hold the credential. The legacy
  // path is the fallback, so it is the one that has to be switched off.
  assert.match(openai, /NOVAGRAVITY_AGENT_PATH/, 'the switch must exist');
  assert.doesNotMatch(
    openai,
    /return flag === '1' \|\| flag === 'true'/,
    'the agent path must not have to be switched on'
  );
});

test('a_second_turn_resumes_the_conversation_the_first_turn_started', () => {
  // The agent is stateless between processes. Without the resume the second
  // turn starts a fresh conversation, the tool result never reaches the
  // agent, and the request comes back empty.
  assert.match(openai, /agentConversationId/, 'the resume needs the conversation id');
  assert.match(openai, /agentConversationFor\(conversationKey\)/, 'the route must look the conversation up');
  assert.match(acpSession, /session\/load/, 'the session must be loaded, not created');
  assert.match(acpSession, /resumeConversationId/, 'the session load needs the conversation id');
});

test('the_conversation_key_does_not_follow_the_tool_list', () => {
  // A tool change between the turn that called a tool and the turn that
  // carries its result must not forget the conversation id - that loses the
  // agent's memory in the middle of a round trip.
  assert.doesNotMatch(openai, /const signature = tools/, 'the tools must not build the key');
  assert.match(openai, /return `chat:\$\{start \|\| 'none'\}\$\{suffix\}`/, 'the key is the first message and the caller id');
});

test('a_request_with_the_caller_tools_steers_the_agent_to_them', async () => {
  // The caller's tools are the way to change files: the agent's own writes and
  // commands are refused by default. So when the request carries the caller's
  // tools, the agent has to be told to use those.
  const agentRuntime = await fs.readFile('src/data/agent-runtime.mjs', 'utf-8');
  assert.match(agentRuntime, /callerToolsSteering/, 'the steering text must exist');
  assert.match(agentRuntime, /systemPromptAppend/, 'the steering must travel through the append channel');
  assert.match(agentRuntime, /\(tools \|\| \[\]\)\.length \? callerToolsSteering\(\) : null/, 'only a request with tools is steered');
});

test('the_agent_runs_in_the_caller_s_folder_when_the_request_names_one', () => {
  // The request has no cwd field, but the caller's system prompt names its
  // folder. Running the agent there makes its own file tools see the same
  // workspace the caller does. The gateway's folder is only the fallback.
  assert.match(openai, /resolveCallerCwd\(/, 'the route must resolve the caller folder');
  assert.doesNotMatch(openai, /cwd: process\.cwd\(\)/, 'the agent must not be pinned to the gateway folder');
});

test('a_retry_starts_with_a_clean_streamed_text', () => {
  // The text of one attempt is not the text of the next. Without the reset
  // the second attempt appends to the first one's, and the answer is written
  // twice.
  const resets = (openai.match(/streamedText = '';/g) || []).length;
  assert.ok(resets >= 2, `the loop must reset streamedText (found ${resets} resets)`);
});

test('a_resumed_conversation_sends_only_the_new_messages', () => {
  // The agent keeps its own memory of the conversation. Sending the whole
  // history again on every turn shows it twice and grows the prompt by the
  // whole history each turn - it was cut off in a long conversation.
  assert.match(openai, /cursorIsValid\(agentContents, agentCursor\)/, 'the route must check the cursor');
  assert.match(openai, /deltaContents\(agentContents, agentCursor\)/, 'the route must send the delta');
  assert.match(openai, /contents: freshContents/, 'the flattening must use the delta');
});

test('a_rewritten_history_starts_a_fresh_session', () => {
  // After a compaction or an edit the agent's memory of the old history is
  // stale. The cursor no longer matches, and both the conversation id and
  // the pooled session have to go, or the agent would answer from the old
  // history while the caller shows the new one.
  assert.match(openai, /forgetAgentConversation\(conversationKey\)/);
  assert.match(openai, /dropAgentSession\(conversationKey\)/);
});

test('the_cursor_moves_only_after_a_delivered_turn', () => {
  // A failed turn leaves the cursor where it was: resending is safe,
  // skipping is not.
  assert.match(openai, /if \(result\?\.ok\) \{\s*rememberAgentCursor\(/s);
});

test('a_session_that_fails_to_start_is_closed', async () => {
  // A failed start never reaches the pool, so nothing else would close its
  // agent process - every failed start would leave one behind.
  const agentRuntime = await fs.readFile('src/data/agent-runtime.mjs', 'utf-8');
  assert.match(agentRuntime, /catch \(error\) \{\s*try \{ created\.close\(\); \} catch \{\}\s*throw error;/s);
});

test('the_agent_pool_is_capped_at_four_and_swept_on_a_timer', async () => {
  // Four processes keeps the machine from collecting a fleet of idle agents,
  // and the timer drops them even when no new request arrives to trigger it.
  const agentRuntime = await fs.readFile('src/data/agent-runtime.mjs', 'utf-8');
  assert.match(agentRuntime, /NOVAGRAVITY_AGENT_MAX_SESSIONS \|\| 4/, 'the default session cap is four');
  assert.match(agentRuntime, /sweepIntervalMs/, 'the pool sweeps on a timer');
  const server = await fs.readFile('server.mjs', 'utf-8');
  assert.match(server, /startAgyOrphanReaper/, 'the server reaps orphan agy acp processes');
});

test('agent_runtime_protects_startup_pids_and_releases_held_sessions', async () => {
  const agentRuntime = await fs.readFile('src/data/agent-runtime.mjs', 'utf-8');
  assert.match(agentRuntime, /pendingPids/, 'startup PIDs must be tracked before session/new finishes');
  assert.match(agentRuntime, /activePids\(\)/, 'reaper PID list must include draining retired sessions');
  assert.match(agentRuntime, /hold:\s*true/, 'runViaAcp must hold its pooled session during the turn');
  assert.match(agentRuntime, /agentPool\.release\(session\)/, 'runViaAcp must release its session in finally');
});

test('an_unresumable_session_gets_the_full_prompt_once', async () => {
  // The load can fail (the conversation is gone, or it lives on another
  // account). The fresh session then has no memory, and a delta alone would
  // arrive without context. The full prompt is kept and used once.
  const agentRuntime = await fs.readFile('src/data/agent-runtime.mjs', 'utf-8');
  assert.match(openai, /const fullPrompt = resumingAgent \? flattenForAgent\(payloadReq, systemPrompt\) : prompt;/, 'the route must keep the full prompt for a delta turn');
  assert.match(openai, /fullPromptChunks,/, 'the full prompt chunks must reach the runtime');
  assert.match(agentRuntime, /promptChunksFor\(\{/, 'the runtime must choose between the delta and the full prompt');
  assert.match(agentRuntime, /resumeFailed: session\.resumeFailed/, 'the choice follows the failed resume');
});
