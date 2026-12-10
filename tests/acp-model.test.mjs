import test from 'node:test';
import assert from 'node:assert/strict';

// The agent path ignored the model the caller asked for.
//
// The ACP session was started without a model, so every request was
// answered by the agent's default - whatever the caller wrote. Two things
// broke because of that:
//
//   - a caller asking for Opus got the default model instead
//   - a combo's fallback never fired, because the router saw a success
//     instead of a failure, so it never moved to the next member
//
// The model has to reach the agent, and a model the agent does not know has
// to be an error rather than a silent default.

const session = await import('../src/data/acp-session.mjs');
const protocol = await import('../src/data/acp-protocol.mjs');

// --- the request the agent understands -------------------------------------

test('the_model_request_is_built_with_the_model_id', () => {
  const request = protocol.buildAcpSetModel({
    sessionId: 'session-1',
    modelId: 'claude-opus-5-5-high'
  });

  assert.equal(request.method, 'session/set_model');
  assert.equal(request.params.sessionId, 'session-1');
  assert.equal(request.params.modelId, 'claude-opus-5-5-high');
});

test('the_model_request_without_a_model_is_not_built', () => {
  // A request without a model would set the agent to nothing.
  assert.equal(protocol.buildAcpSetModel({ sessionId: 'session-1' }), null);
  assert.equal(protocol.buildAcpSetModel({ sessionId: 'session-1', modelId: '' }), null);
});

// --- the session applies it -------------------------------------------------

test('the_session_sets_the_model_before_the_first_prompt', async () => {
  const sent = [];

  const acp = new session.AcpSession({
    transport: {
      send() {},
      onMessage() {},
      close() {}
    },
    timeoutMs: 5000
  });

  // The requests are recorded here, because the session builds them and
  // hands them to the transport.
  acp.request = async (payload) => {
    sent.push(payload);
    if (payload.method === 'initialize') return { agentCapabilities: {} };
    if (payload.method === 'session/new') return { sessionId: 'session-1' };
    if (payload.method === 'session/set_model') return {};
    if (payload.method === 'session/prompt') return { stopReason: 'end_turn' };
    return {};
  };

  await acp.start({ cwd: '.', mcpServers: [], model: 'claude-opus-5-5-high' });
  await acp.prompt('hello');

  const methods = sent.map((payload) => payload.method);
  const modelAt = methods.indexOf('session/set_model');
  const promptAt = methods.indexOf('session/prompt');

  assert.ok(modelAt >= 0, 'the model must be set');
  assert.ok(promptAt >= 0, 'a prompt must be sent');
  assert.ok(modelAt < promptAt, 'the model must be set before the prompt');
});

test('the_session_does_not_set_a_model_when_none_was_asked_for', async () => {
  const sent = [];

  const acp = new session.AcpSession({
    transport: {
      send() {},
      onMessage() {},
      close() {}
    },
    timeoutMs: 5000
  });

  acp.request = async (payload) => {
    sent.push(payload);
    if (payload.method === 'initialize') return { agentCapabilities: {} };
    if (payload.method === 'session/new') return { sessionId: 'session-1' };
    if (payload.method === 'session/prompt') return { stopReason: 'end_turn' };
    return {};
  };

  await acp.start({ cwd: '.', mcpServers: [] });

  assert.equal(sent.filter((p) => p.method === 'session/set_model').length, 0);
});
