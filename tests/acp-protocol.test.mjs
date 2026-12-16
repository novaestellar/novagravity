import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseAcpMessage,
  classifyAcpToolCall,
  buildAcpInitialize,
  buildAcpSessionNew,
  buildAcpSetConfigOption,
  buildAcpPrompt,
  acpPermissionOptions,
  thoughtLevelFor
} from '../src/data/acp-protocol.mjs';

// The ACP exchange, observed against the real agent:
//
//   client -> agent  initialize
//   agent -> client  result (protocolVersion, agentCapabilities, authMethods)
//   client -> agent  session/new  { cwd, mcpServers }
//   agent -> client  result { sessionId, models }
//   client -> agent  session/prompt { sessionId, prompt }
//   agent -> client  session/update { update: { sessionUpdate, ... } }
//   agent -> client  session/request_permission { toolCall }
//   client -> agent  result { outcome: { outcome: 'selected', optionId } }
//   agent -> client  result { stopReason, usage }

test('a_result_message_is_parsed', () => {
  const parsed = parseAcpMessage(JSON.stringify({
    jsonrpc: '2.0',
    id: 2,
    result: { sessionId: 'sess-1', models: { availableModels: [] } }
  }));

  assert.equal(parsed.kind, 'result');
  assert.equal(parsed.id, 2);
  assert.equal(parsed.sessionId, 'sess-1');
});

test('an_error_message_is_parsed_with_its_code', () => {
  const parsed = parseAcpMessage(JSON.stringify({
    jsonrpc: '2.0',
    id: 3,
    error: { code: -32002, message: 'Session not found: unknown' }
  }));

  assert.equal(parsed.kind, 'error');
  assert.equal(parsed.code, -32002);
  assert.match(parsed.message, /Session not found/);
});

test('a_session_update_is_parsed', () => {
  const parsed = parseAcpMessage(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: 'sess-1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello' } }
    }
  }));

  assert.equal(parsed.kind, 'update');
  assert.equal(parsed.sessionUpdate, 'agent_message_chunk');
  assert.equal(parsed.text, 'hello');
});

test('a_tool_call_update_is_recognised', () => {
  const parsed = parseAcpMessage(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call-1',
        name: 'call_mcp_tool',
        args: { ServerName: 'novagravity', ToolName: 'get_weather', Arguments: { city: 'Jakarta' } },
        status: 'in_progress'
      }
    }
  }));

  assert.equal(parsed.kind, 'update');
  assert.equal(parsed.sessionUpdate, 'tool_call');
  assert.equal(parsed.toolCallId, 'call-1');
  assert.equal(parsed.toolName, 'call_mcp_tool');
});

test('a_permission_request_is_parsed', () => {
  const parsed = parseAcpMessage(JSON.stringify({
    jsonrpc: '2.0',
    id: 9,
    method: 'session/request_permission',
    params: {
      sessionId: 'sess-1',
      toolCall: { toolCallId: 'call-1', name: 'call_mcp_tool', status: 'pending' },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' }
      ]
    }
  }));

  assert.equal(parsed.kind, 'permission');
  assert.equal(parsed.id, 9);
  assert.equal(parsed.toolCallId, 'call-1');
  assert.equal(parsed.options.length, 2);
});

test('a_malformed_line_is_reported_rather_than_throwing', () => {
  const parsed = parseAcpMessage('{ not json');

  assert.equal(parsed.kind, 'error');
  assert.ok(parsed.message);
});

test('an_empty_line_is_skipped', () => {
  assert.equal(parseAcpMessage(''), null);
  assert.equal(parseAcpMessage('   '), null);
});

test('the_initialize_request_is_built_with_the_client_capabilities', () => {
  const message = buildAcpInitialize();

  assert.equal(message.method, 'initialize');
  assert.equal(message.id, 1);
  assert.equal(message.params.protocolVersion, 1);
  // The client offers the filesystem and the terminal, so agy can ask for
  // them.
  assert.equal(message.params.clientCapabilities.fs.readTextFile, true);
  assert.equal(message.params.clientCapabilities.terminal, true);
});

test('the_session_request_carries_the_workspace_and_the_mcp_servers', () => {
  const message = buildAcpSessionNew({
    cwd: 'D:\\work',
    mcpServers: [{ name: 'novagravity', type: 'http', url: 'http://127.0.0.1:7155/mcp', headers: [] }]
  });

  assert.equal(message.method, 'session/new');
  assert.equal(message.id, 2);
  assert.equal(message.params.cwd, 'D:\\work');
  assert.equal(message.params.mcpServers.length, 1);
  assert.equal(message.params.mcpServers[0].url, 'http://127.0.0.1:7155/mcp');
  assert.equal(message.params._meta, undefined, 'no append, no meta');
});

test('the_system_prompt_append_travels_nested_under_meta_antigravity', () => {
  // The CLI ignores any other shape: the text has to be under
  // _meta.antigravity.systemPrompt.append.
  const message = buildAcpSessionNew({ cwd: 'D:\\work', systemPromptAppend: 'use only the caller tools' });

  assert.deepEqual(message.params._meta, {
    antigravity: { systemPrompt: { append: 'use only the caller tools' } }
  });
});

test('the_prompt_request_carries_the_session_and_the_text', () => {
  const message = buildAcpPrompt({ sessionId: 'sess-1', prompt: 'hello', id: 3 });

  assert.equal(message.method, 'session/prompt');
  assert.equal(message.params.sessionId, 'sess-1');
  assert.equal(message.params.prompt[0].text, 'hello');
});

test('a_permission_reply_picks_the_option_the_caller_approved', () => {
  const reply = acpPermissionOptions({ allowed: true, optionId: 'allow' });

  assert.equal(reply.outcome.outcome, 'selected');
  assert.equal(reply.outcome.optionId, 'allow');
});

test('a_refused_permission_picks_the_reject_option', () => {
  const reply = acpPermissionOptions({ allowed: false, optionId: 'reject' });

  assert.equal(reply.outcome.outcome, 'selected');
  assert.equal(reply.outcome.optionId, 'reject');
});

test('a_permission_reply_without_an_option_falls_back_to_rejecting', () => {
  // Fail closed: an unanswered permission must not become an approval.
  const reply = acpPermissionOptions({ allowed: true, optionId: null });

  assert.equal(reply.outcome.optionId, 'reject');
});

test('a_mcp_tool_call_is_recognised_and_its_target_read', () => {
  const classified = classifyAcpToolCall({
    toolName: 'call_mcp_tool',
    args: { ServerName: 'novagravity', ToolName: 'get_weather', Arguments: { city: 'Jakarta' } }
  });

  assert.equal(classified.kind, 'mcp-call');
  assert.equal(classified.server, 'novagravity');
  assert.equal(classified.tool, 'get_weather');
  assert.deepEqual(classified.arguments, { city: 'Jakarta' });
});

test('a_native_agy_tool_call_is_recognised_as_such', () => {
  const classified = classifyAcpToolCall({
    toolName: 'read_file',
    args: { Path: 'C:\\x.txt' }
  });

  assert.equal(classified.kind, 'native');
  assert.equal(classified.tool, 'read_file');
});

test('a_mcp_call_for_another_server_is_not_ours', () => {
  const classified = classifyAcpToolCall({
    toolName: 'call_mcp_tool',
    args: { ServerName: 'someone-else', ToolName: 'x', Arguments: {} }
  });

  assert.equal(classified.kind, 'foreign');
});

test('the_caller_s_effort_is_mapped_to_the_agent_s_thinking_levels', () => {
  // The agent offers low, medium, high and xhigh. The caller's extra levels
  // are folded onto the nearest one; an unknown value is not guessed.
  assert.equal(thoughtLevelFor('none'), 'low');
  assert.equal(thoughtLevelFor('minimal'), 'low');
  assert.equal(thoughtLevelFor('low'), 'low');
  assert.equal(thoughtLevelFor('medium'), 'medium');
  assert.equal(thoughtLevelFor('high'), 'high');
  assert.equal(thoughtLevelFor('xhigh'), 'xhigh');
  assert.equal(thoughtLevelFor('max'), 'xhigh');
  assert.equal(thoughtLevelFor('ultra'), null);
  assert.equal(thoughtLevelFor(null), null);
});

test('the_config_option_request_names_the_session_the_option_and_the_value', () => {
  const message = buildAcpSetConfigOption({ sessionId: 'sess-1', configId: 'thought_level', value: 'high', id: 5 });

  assert.equal(message.method, 'session/set_config_option');
  assert.deepEqual(message.params, { sessionId: 'sess-1', configId: 'thought_level', value: 'high' });
  assert.equal(buildAcpSetConfigOption({ sessionId: 'sess-1', configId: '', value: 'high' }), null);
});

test('the_prompt_carries_the_images_beside_the_text', () => {
  // The agent declared it takes images (promptCapabilities.image), so an
  // image the caller sent travels as its own block, not dropped.
  const message = buildAcpPrompt({
    sessionId: 'sess-1',
    prompt: 'what is this?',
    images: [{ mimeType: 'image/png', data: 'AAAA' }]
  });

  assert.deepEqual(message.params.prompt, [
    { type: 'text', text: 'what is this?' },
    { type: 'image', mimeType: 'image/png', data: 'AAAA' }
  ]);
});

test('a_prompt_without_text_still_has_a_block', () => {
  const message = buildAcpPrompt({ sessionId: 'sess-1', prompt: '' });
  assert.deepEqual(message.params.prompt, [{ type: 'text', text: '' }]);
});
