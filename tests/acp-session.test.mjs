import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { AcpSession, classifyStopReason } from '../src/data/acp-session.mjs';

// The ACP session drives the agent process: the handshake, the session, the
// prompt, and the answers that come back.
//
// The agent and the client both send messages, so the session has to pair
// requests with their replies and route the notifications that arrive in
// between. The transport is injected, so the rules can be proved without the
// CLI installed.

class FakeTransport {
  constructor() {
    this.sent = [];
    this.listeners = [];
  }

  send(message) {
    this.sent.push(message);
  }

  onMessage(listener) {
    this.listeners.push(listener);
  }

  exitListeners = [];

  onExit(listener) {
    this.exitListeners.push(listener);
  }

  emitExit(code) {
    for (const listener of this.exitListeners) listener(code);
  }

  deliver(message) {
    for (const listener of this.listeners) listener(message);
  }
}

// The session registers what it is waiting for inside a promise, so a reply
// has to arrive after the current turn has finished. Delivering it too early
// would find nothing waiting and be dropped.
function flush() {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

async function startedSession(options = {}) {
  const transport = new FakeTransport();
  const session = new AcpSession({ transport, ...options });
  const pending = session.start({ cwd: 'D:\\work', mcpServers: [] });
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } }));
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { sessionId: 'sess-9' } }));
  await pending;
  return { transport, session };
}

test('the_stop_reason_is_mapped_to_the_openai_finish_reason', () => {
  assert.equal(classifyStopReason('end_turn'), 'stop');
  assert.equal(classifyStopReason('max_tokens'), 'length');
  assert.equal(classifyStopReason('refusal'), 'content_filter');
  assert.equal(classifyStopReason('cancelled'), 'stop');
  assert.equal(classifyStopReason('unknown_reason'), 'stop');
});

test('the_session_answers_the_handshake_and_learns_the_session_id', async () => {
  const { session } = await startedSession();
  assert.equal(session.sessionId, 'sess-9');
});

test('a_session_error_is_reported_rather_than_hanging', async () => {
  const transport = new FakeTransport();
  const session = new AcpSession({ transport, timeoutMs: 500 });

  const pending = session.start({ cwd: 'D:\\work', mcpServers: [] });
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'no auth' } }));

  await assert.rejects(pending, /no auth/);
});

test('a_timeout_is_reported_rather_than_hanging', async () => {
  const transport = new FakeTransport();
  const session = new AcpSession({ transport, timeoutMs: 120 });

  await assert.rejects(session.start({ cwd: 'D:\\work', mcpServers: [] }), /within 120ms/);
});

test('the_prompt_collects_the_text_the_agent_produced', async () => {
  const { transport, session } = await startedSession();

  const prompting = session.prompt('hello');
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello ' } } }
  }));
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'there' } } }
  }));
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 3,
    result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
  }));

  const result = await prompting;
  assert.equal(result.text, 'Hello there');
  assert.equal(result.finishReason, 'stop');
  assert.equal(result.usage.total_tokens, 15);
});

test('an_mcp_tool_call_reaches_the_executor_and_the_result_goes_back', async () => {
  const seen = [];
  const { transport, session } = await startedSession({
    executor: async (name, args) => {
      seen.push({ name, args });
      return 'sunny';
    }
  });

  const prompting = session.prompt('what is the weather');
  await flush();
  transport.deliver(JSON.stringify({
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
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 3,
    result: { stopReason: 'end_turn', usage: {} }
  }));

  await prompting;

  assert.equal(seen.length, 1);
  assert.equal(seen[0].name, 'get_weather');
  assert.deepEqual(seen[0].args, { city: 'Jakarta' });
});

test('a_permission_request_is_answered_with_the_caller_decision', async () => {
  const decisions = [];
  const { transport, session } = await startedSession({
    permissionHandler: async (request) => {
      decisions.push(request);
      return { allowed: true, optionId: 'allow' };
    }
  });

  const prompting = session.prompt('do it');
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 50,
    method: 'session/request_permission',
    params: {
      sessionId: 'sess-9',
      toolCall: { toolCallId: 'call-1', name: 'call_mcp_tool', status: 'pending' },
      options: [{ optionId: 'allow', kind: 'allow_once' }]
    }
  }));

  await flush();
  const reply = transport.sent.find((m) => m.id === 50);
  assert.ok(reply, 'the permission must be answered');
  assert.equal(reply.result.outcome.optionId, 'allow');
  assert.equal(decisions.length, 1);

  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));
  await prompting;
});

test('a_permission_the_caller_does_not_answer_is_refused', async () => {
  const { transport, session } = await startedSession({ permissionHandler: null });

  const prompting = session.prompt('do it');
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 50,
    method: 'session/request_permission',
    params: {
      sessionId: 'sess-9',
      toolCall: { toolCallId: 'call-1', name: 'call_mcp_tool', status: 'pending' },
      options: [{ optionId: 'allow', kind: 'allow_once' }]
    }
  }));

  await flush();
  const reply = transport.sent.find((m) => m.id === 50);
  assert.ok(reply);
  assert.equal(reply.result.outcome.optionId, 'reject');

  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));
  await prompting;
});

test('the_tool_calls_are_reported_so_the_caller_can_show_them', async () => {
  const { transport, session } = await startedSession({ executor: async () => 'ok' });

  const prompting = session.prompt('do it');
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call-1',
        name: 'call_mcp_tool',
        args: { ServerName: 'novagravity', ToolName: 'get_weather', Arguments: {} },
        status: 'in_progress'
      }
    }
  }));
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));

  const result = await prompting;
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].name, 'get_weather');
});

test('a_native_agy_tool_is_reported_as_native', async () => {
  const { transport, session } = await startedSession();

  const prompting = session.prompt('do it');
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call-2',
        name: 'read_file',
        args: { Path: 'C:\\x.txt' },
        status: 'in_progress'
      }
    }
  }));
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));

  const result = await prompting;
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].native, true);
});

test('the_usage_is_mapped_to_the_openai_shape', async () => {
  const { transport, session } = await startedSession();

  const prompting = session.prompt('hi');
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 3,
    result: {
      stopReason: 'end_turn',
      usage: { inputTokens: 100, outputTokens: 20, cachedReadTokens: 50, totalTokens: 120 }
    }
  }));

  const result = await prompting;
  assert.equal(result.usage.prompt_tokens, 100);
  assert.equal(result.usage.completion_tokens, 20);
  assert.equal(result.usage.total_tokens, 120);
  assert.equal(result.usage.cached_tokens, 50);
});

test('the_text_chunks_are_handed_to_the_caller_as_they_arrive', async () => {
  const { transport, session } = await startedSession();
  const chunks = [];

  const prompting = session.prompt('hello', { onText: (text) => chunks.push(text) });
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'one' } } }
  }));
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'two' } } }
  }));
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));

  await prompting;
  assert.deepEqual(chunks, ['one', 'two']);
});

test('an_aborted_turn_tells_the_agent_to_stop', async () => {
  // Without the cancel, a client that goes away leaves the agent working
  // for its whole timeout, and the next turn of the conversation waits
  // behind it.
  const { transport, session } = await startedSession();
  const controller = new AbortController();

  const prompting = session.prompt('a long task', { signal: controller.signal });
  await flush();
  controller.abort();
  await flush();

  const cancel = transport.sent.find((message) => message.method === 'session/cancel');
  assert.ok(cancel, 'the agent must be told to stop');
  assert.equal(cancel.params.sessionId, 'sess-9');

  // The agent answers the cancelled prompt, so the session stays usable.
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'cancelled', usage: {} } }));
  const result = await prompting;
  assert.equal(result.stopReason, 'cancelled');
});

test('a_signal_already_aborted_cancels_before_the_prompt_is_sent', async () => {
  const { transport, session } = await startedSession();
  const controller = new AbortController();
  controller.abort();

  const prompting = session.prompt('a long task', { signal: controller.signal });
  await flush();

  assert.ok(transport.sent.find((message) => message.method === 'session/cancel'));

  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'cancelled', usage: {} } }));
  await prompting;
});

function deliverChunk(transport, text) {
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text }
      }
    }
  }));
}

test('a_quota_refusal_is_a_failure_and_is_not_streamed_as_content', async () => {
  // The CLI answers a prompt on an exhausted account with a refusal text and
  // an ordinary end_turn. If it were treated as content, the client would get
  // the refusal as the answer and no account would ever be changed.
  const { transport, session } = await startedSession();
  const chunks = [];

  const prompting = session.prompt('do it', { onText: (text) => chunks.push(text) });
  await flush();
  deliverChunk(transport, 'Your AI credits balance is too low to continue.');
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));

  const result = await prompting;
  assert.equal(result.refused, true);
  assert.deepEqual(chunks, [], 'the refusal must not reach the client as content');
});

test('a_refusal_streamed_in_chunks_is_held_back_in_full', async () => {
  // The CLI streamed the refusal in pieces. Holding back only from the chunk
  // that completes the phrase would leak its opening as answer content.
  const { transport, session } = await startedSession();
  const chunks = [];

  const prompting = session.prompt('do it', { onText: (text) => chunks.push(text) });
  await flush();
  deliverChunk(transport, 'Your AI credits ');
  await flush();
  deliverChunk(transport, 'balance is too low ');
  await flush();
  deliverChunk(transport, 'to continue.');
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));

  const result = await prompting;
  assert.equal(result.refused, true);
  assert.deepEqual(chunks, [], 'no part of the refusal may reach the client');
  assert.equal(result.text, 'Your AI credits balance is too low to continue.');
});

test('a_normal_answer_quoting_rate_limits_streams_in_full', async () => {
  // Explaining rate limits is a normal answer, not the CLI refusing the turn.
  // Breaking the stream at the first matching phrase cut real answers off.
  const { transport, session } = await startedSession();
  const chunks = [];
  const answer = [
    '1. An API rate limit restricts how many requests a client can send within a given time window.',
    '2. If a client goes past that threshold, the server blocks extra calls and returns a quota exceeded response such as HTTP 429.',
    '3. This protects backend services from overload while prompting clients to wait.'
  ].join('\n');

  const prompting = session.prompt('explain rate limits', { onText: (text) => chunks.push(text) });
  await flush();
  for (const piece of [
    '1. An API ',
    'rate limit restricts how many requests a client can send within a given time window.\n',
    '2. If a client goes past that threshold, the server blocks extra calls and returns a quota exceeded response such as HTTP 429.\n',
    '3. This protects backend services from overload while prompting clients to wait.'
  ]) {
    deliverChunk(transport, piece);
    await flush();
  }
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));

  const result = await prompting;
  assert.equal(result.refused, false);
  assert.equal(result.text, answer);
  assert.equal(chunks.join(''), answer, 'the whole answer must be streamed');
});

test('a_refusal_looking_prefix_that_becomes_a_normal_answer_is_flushed', async () => {
  // The opening looked like the credit refusal, but the sentence continued as
  // an explanation. Nothing was refused, so the held chunks have to arrive.
  const { transport, session } = await startedSession();
  const chunks = [];

  const prompting = session.prompt('explain credits', { onText: (text) => chunks.push(text) });
  await flush();
  deliverChunk(transport, 'Your AI credits ');
  await flush();
  deliverChunk(transport, 'balance is shown on the dashboard; here is how the number is calculated each month.');
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));

  const result = await prompting;
  assert.equal(result.refused, false);
  assert.equal(
    chunks.join(''),
    'Your AI credits balance is shown on the dashboard; here is how the number is calculated each month.'
  );
});

test('the_system_prompt_append_is_sent_with_the_session_request', async () => {
  // The agent's own tools act on the gateway's folder, so a request that
  // carries the caller's tools steers the agent to them. The text travels
  // through the append channel, not through the user's message.
  const transport = new FakeTransport();
  const session = new AcpSession({ transport, timeoutMs: 500 });

  const pending = session.start({ cwd: 'D:\\work', mcpServers: [], systemPromptAppend: 'use the caller tools' });
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } }));
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { sessionId: 'sess-9' } }));
  await pending;

  const sessionNew = transport.sent.find((message) => message.method === 'session/new');
  assert.deepEqual(sessionNew.params._meta, {
    antigravity: { systemPrompt: { append: 'use the caller tools' } }
  });
});

test('an_unimplemented_agent_request_is_answered_with_an_error_instead_of_left_open', async () => {
  // The client advertises no terminal of its own, but the agent may still ask
  // for something the session does not implement. A request without a reply
  // keeps the agent waiting for its whole timeout.
  const { transport } = await startedSession();

  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 77,
    method: 'terminal/create',
    params: { command: 'dir' }
  }));
  await flush();

  const reply = transport.sent.find((message) => message.id === 77);
  assert.equal(reply?.error?.code, -32601);
  assert.match(reply.error.message, /terminal\/create/);
});

test('a_file_the_agent_asks_for_is_read_for_it', async () => {
  // The handshake advertises the file read, so the request has to be
  // answered with the file - not ignored, and not an error.
  const { transport } = await startedSession();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-fs-'));
  const file = path.join(dir, 'a.txt');
  fs.writeFileSync(file, 'line1\nline2\nline3', 'utf8');

  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 80,
    method: 'fs/read_text_file',
    params: { path: file, line: 2, limit: 1 }
  }));
  await flush();

  const reply = transport.sent.find((message) => message.id === 80);
  assert.equal(reply.result.content, 'line2');
});

test('a_file_the_agent_writes_is_written_for_it', async () => {
  const { transport } = await startedSession();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-fs-'));
  const file = path.join(dir, 'sub', 'b.txt');

  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 81,
    method: 'fs/write_text_file',
    params: { path: file, content: 'written by the agent' }
  }));
  await flush();

  const reply = transport.sent.find((message) => message.id === 81);
  assert.equal(reply.result, null);
  assert.equal(fs.readFileSync(file, 'utf8'), 'written by the agent');
});

test('a_file_request_that_fails_is_an_error_reply_not_a_hang', async () => {
  const { transport } = await startedSession();
  const missing = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'acp-fs-')), 'nope.txt');

  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    id: 82,
    method: 'fs/read_text_file',
    params: { path: missing }
  }));
  await flush();

  const reply = transport.sent.find((message) => message.id === 82);
  assert.equal(reply.error.code, -32603);
});

test('the_reasoning_chunks_reach_the_caller_but_not_the_answer', async () => {
  // agy sends its thinking as agent_thought_chunk (proven live with the
  // thought level set to high). It is output the caller shows in its
  // thinking panel, but it is not the answer and must not be counted as one.
  const { transport, session } = await startedSession();
  const reasoning = [];
  const text = [];

  const prompting = session.prompt('think', {
    onText: (chunk) => text.push(chunk),
    onReasoning: (chunk) => reasoning.push(chunk)
  });
  await flush();
  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      update: {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'weighing the options' }
      }
    }
  }));
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));

  const result = await prompting;
  assert.deepEqual(reasoning, ['weighing the options']);
  assert.deepEqual(text, []);
  assert.equal(result.text, '');
});

test('two_turns_of_one_session_run_one_after_the_other', async () => {  // The answer is kept in the session's own fields. A second turn starting
  // while the first runs would overwrite the text and the tool calls of the
  // first one.
  const { transport, session } = await startedSession();

  const first = session.prompt('first');
  await flush();
  const second = session.prompt('second');
  await flush();

  const prompts = () => transport.sent.filter((message) => message.method === 'session/prompt');
  assert.equal(prompts().length, 1, 'the second turn must wait for the first');

  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello' } } }
  }));
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn', usage: {} } }));
  const firstResult = await first;
  await flush();
  assert.equal(prompts().length, 2, 'the second turn goes out after the first is done');

  transport.deliver(JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'world' } } }
  }));
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 4, result: { stopReason: 'end_turn', usage: {} } }));
  const secondResult = await second;

  assert.equal(firstResult.text, 'hello');
  assert.equal(secondResult.text, 'world', 'the second turn must not inherit the first turn\'s text');
});

test('an_abort_that_the_agent_ignores_frees_the_session_after_the_grace_period', async () => {
  // A cancel usually ends the turn at once. If the agent ignores it, the
  // session must not stay busy for its whole timeout: after the grace period
  // the turn fails and the session is retired.
  const { transport, session } = await startedSession({ abortGraceMs: 30 });
  const controller = new AbortController();

  const prompting = session.prompt('a long task', { signal: controller.signal });
  await flush();
  controller.abort();

  assert.ok(transport.sent.find((message) => message.method === 'session/cancel'), 'the agent must be told to stop');
  await new Promise((resolve) => setTimeout(resolve, 70));

  assert.equal(session.dead, true, 'the session must be retired');
  await assert.rejects(prompting, /aborted/);
});

test('the_thinking_level_is_sent_once_and_remembered', async () => {
  // The level is a session config option, not a model setting: it is sent
  // once and stays for the session.
  const { transport, session } = await startedSession();

  const setting = session.setThoughtLevel('high');
  await flush();

  const sent = transport.sent.find((message) => message.method === 'session/set_config_option');
  assert.deepEqual(sent.params, { sessionId: 'sess-9', configId: 'thought_level', value: 'high' });

  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: sent.id, result: { configOptions: [] } }));
  await setting;

  await session.setThoughtLevel('high');
  assert.equal(transport.sent.filter((message) => message.method === 'session/set_config_option').length, 1, 'the same level is not asked twice');
});

test('the_turn_opens_with_the_prompt_and_closes_when_it_settles', async () => {
  // The turn owns the calls the agent makes; it is opened right before the
  // prompt goes out and closed when it settles, inside the prompt queue.
  const { transport, session } = await startedSession();
  const events = [];
  const prompting = session.prompt('hello', {
    onTurnStart: () => { events.push('start'); return { id: 'turn-1' }; },
    onTurnEnd: (turn) => events.push(`end:${turn?.id}`)
  });
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { stopReason: 'end_turn' } }));
  await prompting;
  assert.deepEqual(events, ['start', 'end:turn-1']);
});

test('a_failed_turn_is_closed_too', async () => {
  // A cancelled or broken turn must not leave its calls behind.
  const { transport, session } = await startedSession();
  const events = [];
  const prompting = session.prompt('hello', {
    onTurnStart: () => { events.push('start'); return { id: 'turn-2' }; },
    onTurnEnd: (turn) => events.push(`end:${turn?.id}`)
  });
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, error: { code: -1, message: 'boom' } }));
  await assert.rejects(prompting);
  assert.deepEqual(events, ['start', 'end:turn-2']);
});

test('a_dead_agent_process_fails_the_request_instead_of_hanging', async () => {
  // Without the exit listener the session looks alive, the pool hands it out
  // again, and every request waits for the whole 600s timeout.
  const { transport, session } = await startedSession();
  const prompting = session.prompt('hello');
  await flush();
  transport.emitExit(1);
  await assert.rejects(prompting, /exited/);
  assert.equal(session.dead, true);
});

test('a_failed_resume_is_remembered', async () => {
  // The conversation could not be loaded: the fresh session has no memory of
  // it, so the caller must send the whole prompt once instead of the delta.
  const transport = new FakeTransport();
  const session = new AcpSession({ transport });
  const pending = session.start({ cwd: 'D:\\work', resumeConversationId: 'conv-1' });
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: 1 } }));
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 2, error: { code: -1, message: 'no such session' } }));
  await flush();
  transport.deliver(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { sessionId: 'sess-new' } }));
  await pending;
  assert.equal(session.resumeFailed, true);
});
