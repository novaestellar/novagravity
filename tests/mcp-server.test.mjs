import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { handleMcpRequest, setSessionTools, beginToolTurn, takeTurnToolCalls, endToolTurn, dropMcpSession } from '../src/routes/mcp.mjs';

// agy connects to the MCP server over Streamable HTTP. The exchange it
// performs, observed during the probe:
//
//   POST /mcp  server/discover
//   POST /mcp  initialize
//   POST /mcp  notifications/initialized
//   GET  /.well-known/oauth-protected-resource/mcp
//   POST /mcp  tools/list
//   POST /mcp  tools/call
//
// The server has to answer the OAuth discovery probes too, or agy treats the
// endpoint as protected and never gets to the tools.

function callServer(handler, { method = 'POST', path = '/mcp', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        handler(req, res, raw).catch(reject);
      });
    });
    server.listen(0, '127.0.0.1', async () => {
      try {
        const port = server.address().port;
        const response = await fetch(`http://127.0.0.1:${port}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json', ...headers },
          body: method === 'GET' ? undefined : (body ? JSON.stringify(body) : undefined)
        });
        const text = await response.text();
        resolve({ status: response.status, headers: Object.fromEntries(response.headers), body: text });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

test('the_oauth_discovery_probe_is_answered', async () => {
  const handler = createHandler();

  const response = await callServer(handler, {
    method: 'GET',
    path: '/.well-known/oauth-protected-resource/mcp'
  });

  assert.equal(response.status, 200);
});

test('the_initialize_request_is_answered_with_a_protocol_version', async () => {
  const handler = createHandler();

  const response = await callServer(handler, {
    body: { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-11-25' } }
  });

  const payload = JSON.parse(response.body);
  assert.equal(payload.id, 2);
  assert.ok(payload.result.protocolVersion);
  assert.equal(payload.result.capabilities.tools.listChanged, false);
  assert.ok(payload.result.serverInfo.name);
});

test('the_tools_list_holds_the_client_function_declarations', async () => {
  const handler = createHandler({
    tools: [
      {
        type: 'function',
        function: {
          name: 'get_weather',
          description: 'Get the weather.',
          parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] }
        }
      }
    ]
  });

  const response = await callServer(handler, {
    body: { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }
  });

  const payload = JSON.parse(response.body);
  assert.equal(payload.result.tools.length, 1);
  assert.equal(payload.result.tools[0].name, 'get_weather');
  assert.deepEqual(payload.result.tools[0].inputSchema.required, ['city']);
});

test('a_tool_call_is_recorded_rather_than_executed_here', async () => {
  // The caller owns the tool: in OpenCode's case the editor process runs it.
  // So the server records the call and hands it back to the route, which
  // returns it to the caller in the OpenAI shape.
  const key = 'tools:get_weather';
  const seen = [];
  const handler = createHandler({
    conversationKey: key,
    tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }],
    executor: async (name, args) => {
      seen.push({ name, args });
      return 'sunny';
    }
  });
  const turn = beginToolTurn(key);

  try {
    const response = await callServer(handler, {
      body: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'get_weather', arguments: { city: 'Jakarta' } }
      }
    });

    const payload = JSON.parse(response.body);
    assert.equal(seen.length, 0, 'the server must not run the caller tool');
    assert.ok(payload.result.content[0].text.length > 0);
    assert.deepEqual(takeTurnToolCalls(turn).map((call) => call.name), ['get_weather'], 'the call is kept for the caller');
  } finally {
    endToolTurn(key, turn);
    dropMcpSession(key);
  }
});

test('two tool calls in one turn are both kept for the caller', async () => {
  // A turn can call several tools at once. One pending slot would keep only
  // the last one, and the caller would answer with a missing result.
  const key = 'tools:a,b';
  setSessionTools(key, [
    { type: 'function', function: { name: 'a', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: { name: 'b', parameters: { type: 'object', properties: {} } } }
  ]);
  const handler = createHandler({ conversationKey: key });
  const turn = beginToolTurn(key);

  try {
    for (const [id, name] of [[10, 'a'], [11, 'b']]) {
      await callServer(handler, {
        body: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: { n: id } } }
      });
    }

    const pending = takeTurnToolCalls(turn);
    assert.deepEqual(pending.map((call) => call.name), ['a', 'b'], 'both, in the order the agent made them');
    assert.deepEqual(pending[0].arguments, { n: 10 });
    assert.deepEqual(takeTurnToolCalls(turn), [], 'a call is handed to the caller once');
  } finally {
    endToolTurn(key, turn);
    dropMcpSession(key);
  }
});

test('a_tool_call_without_a_running_turn_fails_loudly', async () => {
  // Nobody is there to run the tool. Answering the marker anyway would tell
  // the model the call is on its way when no caller will ever see it.
  const key = 'tools:c';
  setSessionTools(key, [
    { type: 'function', function: { name: 'c', parameters: { type: 'object', properties: {} } } }
  ]);
  const handler = createHandler({ conversationKey: key });

  try {
    const response = await callServer(handler, {
      body: { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'c', arguments: {} } }
    });
    const payload = JSON.parse(response.body);
    assert.equal(payload.result.isError, true, 'the model must be told the call cannot run');
    assert.doesNotMatch(payload.result.content[0].text, /executed by the caller/);
  } finally {
    dropMcpSession(key);
  }
});

test('the calls of one turn are not handed to another', async () => {
  // A retry or a concurrent request opens its own turn. Reading the wrong
  // turn would return a call the agent made for a different prompt.
  const key = 'tools:d';
  setSessionTools(key, [
    { type: 'function', function: { name: 'd', parameters: { type: 'object', properties: {} } } }
  ]);
  const handler = createHandler({ conversationKey: key });
  const first = beginToolTurn(key);

  try {
    await callServer(handler, {
      body: { jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'd', arguments: { from: 'first' } } }
    });

    const second = beginToolTurn(key);
    await callServer(handler, {
      body: { jsonrpc: '2.0', id: 31, method: 'tools/call', params: { name: 'd', arguments: { from: 'second' } } }
    });

    assert.deepEqual(takeTurnToolCalls(second).map((call) => call.arguments.from), ['second']);
    assert.deepEqual(takeTurnToolCalls(first).map((call) => call.arguments.from), ['first']);
    endToolTurn(key, second);
  } finally {
    endToolTurn(key, first);
    dropMcpSession(key);
  }
});

test('a_finished_turn_leaves_nothing_behind', async () => {
  // The turn ended without the caller taking the call (it was refused,
  // cancelled or failed). The next turn must not inherit it.
  const key = 'tools:e';
  setSessionTools(key, [
    { type: 'function', function: { name: 'e', parameters: { type: 'object', properties: {} } } }
  ]);
  const handler = createHandler({ conversationKey: key });
  const turn = beginToolTurn(key);

  try {
    await callServer(handler, {
      body: { jsonrpc: '2.0', id: 40, method: 'tools/call', params: { name: 'e', arguments: {} } }
    });
    endToolTurn(key, turn);

    const next = beginToolTurn(key);
    assert.deepEqual(takeTurnToolCalls(next), [], 'a discarded call never comes back');
    endToolTurn(key, next);
  } finally {
    dropMcpSession(key);
  }
});

test('a_tool_call_for_an_unknown_tool_is_an_error_not_a_crash', async () => {
  const handler = createHandler({
    tools: [{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: {} } } }],
    executor: async () => 'should not run'
  });

  const response = await callServer(handler, {
    body: { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope', arguments: {} } }
  });

  const payload = JSON.parse(response.body);
  assert.equal(payload.result.isError, true);
  assert.ok(payload.result.content[0].text.length > 0);
});

test('a_tool_call_for_a_tool_the_caller_did_not_declare_is_an_error', async () => {
  // The agent may ask for a tool that is not in the caller's list. That has
  // to be an error the model can read, not a crash.
  const handler = createHandler({
    tools: [{ type: 'function', function: { name: 'boom', parameters: { type: 'object', properties: {} } } }],
    executor: async () => {
      throw new Error('the tool exploded');
    }
  });

  const response = await callServer(handler, {
    body: { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'not_declared', arguments: {} } }
  });

  const payload = JSON.parse(response.body);
  assert.equal(payload.result.isError, true);
  assert.match(payload.result.content[0].text, /not_declared/);
});

test('a_notification_gets_an_accepted_response_with_no_body', async () => {
  const handler = createHandler();

  const response = await callServer(handler, {
    body: { jsonrpc: '2.0', method: 'notifications/initialized', params: {} }
  });

  assert.ok(response.status === 202 || response.status === 200);
});

test('an_unknown_method_gets_a_method_not_found_error', async () => {
  const handler = createHandler();

  const response = await callServer(handler, {
    body: { jsonrpc: '2.0', id: 7, method: 'something/unknown', params: {} }
  });

  const payload = JSON.parse(response.body);
  assert.equal(payload.error.code, -32601);
});

function createHandler(options = {}) {
  const state = {
    tools: options.tools || [],
    executor: options.executor || null,
    conversationKey: options.conversationKey
  };
  return (req, res, raw) => handleMcpRequest(req, res, raw, state);
}
