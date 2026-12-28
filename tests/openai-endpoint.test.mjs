import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { PassThrough, Writable } from 'node:stream';
import { once } from 'node:events';
import * as endpoint from '../src/routes/openai.mjs';
import {
  gatewayPost,
  selectActiveAccount,
  markAccountRateLimited,
  clearExpiredCooldowns,
  parseQuotaResetMs,
  isAccountEligible
} from '../src/data/antigravity.mjs';

const requestBody = { model: 'grav/gemini-test', messages: [{ role: 'user', content: 'hello' }] };
const frame = (parts, finishReason = 'STOP', usageMetadata) => ({ response: {
  candidates: [{ content: { parts }, finishReason }], ...(usageMetadata ? { usageMetadata } : {})
} });
const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;
const usage = { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 7 };

// These tests drive the gateway path, so the agent path has to stay out of the
// way. The agent path is the default in production; here it is switched off
// so the stubbed gateway is the one that answers.
process.env.NOVAGRAVITY_AGENT_PATH = '0';

async function exchange(t, upstream, body = {}, overrides = {}) {
  assert.equal(typeof endpoint.createOpenAIChatHandler, 'function', 'injected handler factory must exist');
  const calls = { token: 0, gateway: [], activity: [] };
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async () => { calls.token++; return { account: { email: 'stub', projectId: 'stub-project' }, accessToken: 'stub-token' }; },
    gatewayPost: async (input) => { calls.gateway.push(input); return typeof upstream === 'function' ? upstream() : new Response(upstream); },
    appendActivity: async (entry) => { calls.activity.push(entry); },
    agentRequest: async () => { throw new Error('the agent path must not run in this test'); },
    ...overrides
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...requestBody, ...body })
  });
  const text = await response.text();
  return { response, text, calls };
}

function events(text) {
  return text.trim().split(/\r?\n\r?\n/)
    .filter((block) => block && !block.startsWith(':'))
    .map((block) => {
      assert.match(block, /^data: /);
      const value = block.slice(6);
      return value === '[DONE]' ? value : JSON.parse(value);
    });
}

test('preserves incoming request UTF8 split across transport chunks', async () => {
  const captured = [];
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async () => ({ account: {}, accessToken: 'stub' }),
    gatewayPost: async input => { captured.push(input); return new Response(sse(frame([{ text: 'ok' }]))); },
    appendActivity: async () => {}
  });
  const req = new PassThrough();
  const res = new Writable({ write(_chunk, _encoding, done) { done(); } });
  res.writeHead = () => {};
  const finished = once(res, 'finish');
  await handler(req, res);
  const bytes = Buffer.from(JSON.stringify({ messages: [{ role: 'user', content: '中文 🌏' }] }));
  for (const byte of bytes) req.write(Buffer.from([byte]));
  req.end();
  await finished;
  assert.equal(captured[0].body.request.contents[0].parts[0].text, '中文 🌏');
});

for (const stream of [false, true]) {
  for (const phase of ['token', 'gateway', 'read']) {
    test(`disconnect cancels ${phase} without later writes or success (stream=${stream})`, async () => {
      const deferred = () => {
        let resolve;
        const promise = new Promise(r => { resolve = r; });
        return { promise, resolve };
      };
      const entered = deferred();
      const release = deferred();
      let cancelled = false;
      let gatewaySignal;
      let gatewayCalls = 0;
      const activity = [];
      const writes = [];
      const upstream = new ReadableStream({
        pull() { if (phase === 'read') entered.resolve(); },
        cancel() { cancelled = true; }
      }, { highWaterMark: 0 });
      const handler = endpoint.createOpenAIChatHandler({
        activeToken: async () => {
          if (phase === 'token') { entered.resolve(); await release.promise; }
          return { account: {}, accessToken: 'stub' };
        },
        gatewayPost: async input => {
          gatewayCalls++;
          gatewaySignal = input.signal;
          if (phase === 'gateway') { entered.resolve(); await release.promise; }
          return { status: 200, body: upstream };
        },
        appendActivity: async entry => { activity.push(entry); }
      });
      const req = new PassThrough();
      const res = new Writable({ write(chunk, _encoding, done) { writes.push(String(chunk)); done(); } });
      res.writeHead = () => { writes.push('headers'); };
      const originalWrite = res.write.bind(res);
      const originalEnd = res.end.bind(res);
      let disconnected = false;
      let lateWrites = 0;
      res.write = (...args) => { if (disconnected) lateWrites++; return originalWrite(...args); };
      res.end = (...args) => { if (disconnected) lateWrites++; return originalEnd(...args); };
      await handler(req, res);
      req.end(JSON.stringify({ ...requestBody, stream }));
      await entered.promise;
      const closed = once(res, 'close');
      disconnected = true;
      res.destroy();
      await closed;
      const before = writes.length;
      release.resolve();
      // Flush the stub's promise continuations; no network or live gateway is involved.
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(lateWrites, 0);
      assert.equal(writes.length, before);
      assert.equal(activity.some(entry => entry.ok), false);
      if (phase === 'token') {
        assert.equal(gatewayCalls, 0);
      } else {
        assert.equal(gatewaySignal?.aborted, true);
        assert.equal(cancelled, true, 'pending reader or late response body must be cancelled');
        assert.equal(upstream.locked, false);
      }
    });
  }
}

// No fallback to real token, gateway, or activity dependencies is allowed in tests.
test('factory requires all dependencies and preserves the production handler export', () => {
  assert.equal(typeof endpoint.handleOpenAIChat, 'function');
  assert.equal(typeof endpoint.createOpenAIChatHandler, 'function');
  for (const missing of ['activeToken', 'gatewayPost', 'appendActivity']) {
    const deps = { activeToken() {}, gatewayPost() {}, appendActivity() {} };
    delete deps[missing];
    assert.throws(() => endpoint.createOpenAIChatHandler(deps), /dependency/i);
  }
});

test('stream emits each final tool snapshot once so append-based assembly stays valid', async (t) => {
  const signature = 'later-upstream-signature-'.repeat(3);
  const raw = sse(frame([
    { functionCall: { id: 'call_a', name: 'lookup', args: {} } },
    { functionCall: { id: 'call_b', name: 'lookup', args: { q: 'second' } } },
    { text: 'checking' }
  ])) + sse(frame([
    { functionCall: { id: 'call_a', name: 'lookup', args: { q: 'first', limit: 2 } }, thoughtSignature: signature },
    { text: ' done' }
  ]));
  const result = await exchange(t, raw, { stream: true });
  const data = events(result.text);
  const assembled = new Map();
  const counts = new Map();
  for (const event of data) {
    for (const call of event.choices?.[0]?.delta.tool_calls || []) {
      const previous = assembled.get(call.index) || { arguments: '' };
      assembled.set(call.index, { id: call.id, signature: call.thought_signature, arguments: previous.arguments + call.function.arguments });
      counts.set(call.index, (counts.get(call.index) || 0) + 1);
    }
  }
  assert.equal(assembled.size, 2);
  assert.deepEqual([...counts.values()], [1, 1]);
  assert.equal(assembled.get(0).id, 'call_a');
  assert.deepEqual(JSON.parse(assembled.get(0).arguments), { q: 'first', limit: 2 });
  assert.equal(assembled.get(0).signature, signature);
  assert.equal(assembled.get(1).id, 'call_b');
  assert.deepEqual(JSON.parse(assembled.get(1).arguments), { q: 'second' });
  const firstTool = data.findIndex((e) => e.choices?.[0]?.delta.tool_calls);
  assert.equal(data.slice(0, firstTool).map((e) => e.choices?.[0]?.delta.content || '').join(''), 'checking done');
  assert.equal(data.at(-2).choices[0].finish_reason, 'tool_calls');
});

for (const stream of [false, true]) {
  test(`restores original tool names with request-local mapping (stream=${stream})`, async (t) => {
    const upstream = sse(frame([{ functionCall: { name: 'default_api_read', args: { path: 'file.txt' } } }]));
    const tools = [{ type: 'function', function: { name: 'default_api:read', parameters: { type: 'object', properties: {} } } }];
    const restored = await exchange(t, upstream, { stream, tools });
    assert.equal(restored.calls.gateway[0].body.request.tools[0].functionDeclarations[0].name, 'default_api_read');
    const name = (result) => stream
      ? events(result.text).find((e) => e.choices?.[0]?.delta.tool_calls).choices[0].delta.tool_calls[0].function.name
      : JSON.parse(result.text).choices[0].message.tool_calls[0].function.name;
    assert.equal(name(restored), 'default_api:read');
    const independent = await exchange(t, upstream, { stream });
    assert.equal(name(independent), 'default_api_read');
  });

  test(`text completion, usage and upstream SSE request (stream=${stream})`, async (t) => {
    const result = await exchange(t, sse(frame([{ text: 'hello' }], 'STOP', usage)), {
      stream, stream_options: { include_usage: true }
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.calls.token, 1);
    assert.equal(result.calls.gateway.length, 1);
    assert.equal(result.calls.gateway[0].pathName, '/v1internal:streamGenerateContent?alt=sse');
    assert.equal(result.calls.gateway[0].body.model, 'gemini-test');
    assert.equal(result.calls.gateway[0].body.project, 'stub-project');
    assert.equal(result.calls.gateway[0].body.requestType, 'agent');
    assert.equal(result.calls.gateway[0].body.userAgent, 'antigravity');
    assert.match(result.calls.gateway[0].body.requestId, /^agent-[0-9a-f-]{36}$/);
    assert.match(result.calls.gateway[0].body.request.sessionId, /^-[0-9a-f-]{36}:gemini-test:stub-project:seed-[0-9a-f]{16}$/);
    const expectedUsage = { prompt_tokens: 2, completion_tokens: 3, total_tokens: 7 };
    if (stream) {
      const data = events(result.text);
      assert.equal(data.at(-1), '[DONE]');
      assert.equal(data.filter((e) => e.choices?.[0]?.delta.content).map((e) => e.choices[0].delta.content).join(''), 'hello');
      assert.equal(data.find((e) => e.choices?.[0]?.finish_reason)?.choices[0].finish_reason, 'stop');
      assert.deepEqual(data.find((e) => e.usage)?.usage, expectedUsage);
      assert.deepEqual(data.find((e) => e.usage)?.choices, []);
    } else {
      const data = JSON.parse(result.text);
      assert.equal(data.choices[0].message.content, 'hello');
      assert.equal(data.choices[0].finish_reason, 'stop');
      assert.deepEqual(data.usage, expectedUsage);
    }
  });

  test(`tool-only completion has no fabricated signature (stream=${stream})`, async (t) => {
    const result = await exchange(t, sse(frame([{ functionCall: { name: 'lookup', args: { q: 'x' } } }])), { stream });
    assert.equal(result.response.status, 200);
    const data = stream ? events(result.text) : JSON.parse(result.text);
    const call = stream ? data.find((e) => e.choices?.[0]?.delta.tool_calls).choices[0].delta.tool_calls[0] : data.choices[0].message.tool_calls[0];
    assert.equal(call.function.name, 'lookup');
    assert.deepEqual(JSON.parse(call.function.arguments), { q: 'x' });
    assert.equal(Object.hasOwn(call, 'thought_signature'), false);
    const reason = stream ? data.find((e) => e.choices?.[0]?.finish_reason).choices[0].finish_reason : data.choices[0].finish_reason;
    assert.equal(reason, 'tool_calls');
  });

  for (const [label, raw] of [
    ['empty body', ''], ['malformed JSON', 'data: {broken\n\n'], ['unrecognized body', '{}'],
    ['empty candidate', sse(frame([]))], ['empty text', sse(frame([{ text: '' }]))],
    ['thought-only', sse(frame([{ text: 'private', thought: true }]))],
    ['MAX_TOKENS without output', sse(frame([], 'MAX_TOKENS'))],
    ['SAFETY without output', sse(frame([], 'SAFETY'))],
    ['text EOF without finish reason', sse({ response: { candidates: [{ content: { parts: [{ text: 'partial' }] } }] } })],
    ['tool EOF without finish reason', sse({ response: { candidates: [{ content: { parts: [{ functionCall: { name: 'lookup', args: { q: 'partial' } } }] } }] } })],
    ['DONE without finish reason', sse({ response: { candidates: [{ content: { parts: [{ text: 'partial' }] } }] } }) + 'data: [DONE]\n\n'],
    ['unknown finish reason', sse(frame([{ text: 'partial' }], 'UNRECOGNIZED'))],
    ['partial tool arguments', sse(frame([{ functionCall: { name: 'lookup', partialArgs: [{ jsonPath: '$.q', stringValue: 'partial' }] } }]))],
    ...[null, [], 42, true, 'not-json', '[]', 'null'].map(args => [
      `invalid supplied tool args ${JSON.stringify(args)}`,
      sse(frame([{ functionCall: { name: 'lookup', args } }]))
    ]),
    ...[null, '', 42, [], {}].map(id => [
      `invalid explicit tool id ${JSON.stringify(id)}`,
      sse(frame([{ functionCall: { id, name: 'lookup', args: {} } }]))
    ]),
    ['same tool id changes name',
      sse(frame([{ functionCall: { id: 'call_a', name: 'lookup', args: {} } }]))
      + sse(frame([{ functionCall: { id: 'call_a', name: 'different', args: {} } }]))],
    ['usage-only', sse({ response: { usageMetadata: usage } })],
    ['upstream error frame', sse({ error: { message: 'upstream failure' } })],
    ['malformed after valid', sse(frame([{ text: 'partial' }])) + 'data: {bad\n\n'],
    ['unknown frame after valid', sse(frame([{ text: 'partial' }])) + sse({ unrelated: true })],
    ['invalid content after valid', sse(frame([{ text: 'partial' }])) + sse(frame([{ text: 42 }]))],
    ['new content inherits old STOP', sse(frame([{ text: 'first' }])) + sse(frame([{ text: 'unfinished' }], null))],
    ...[
      { candidates: [42] }, { candidates: [null] }, { candidates: [[]] },
      { candidates: [{ content: 42 }] }, { candidates: [{ content: [] }] },
      { candidates: [{ content: null }] },
      { candidates: [{ content: { parts: [[]] } }] },
      { candidates: [{ content: { parts: [null] } }] },
      { candidates: [{ content: { parts: [42] } }] },
      { candidates: [{ content: { parts: {} } }] }
    ].map((response, index) => [`malformed shape after STOP ${index}`, sse(frame([{ text: 'first' }])) + sse({ response })])
  ]) {
    test(`rejects ${label} (stream=${stream})`, async (t) => {
      const result = await exchange(t, raw, { stream });
      if (stream) {
        assert.equal(result.response.status, 200); // Headers already committed: error travels in SSE.
        const data = events(result.text);
        assert.ok(data.some((e) => e.error));
        assert.equal(data.some((e) => e.choices?.[0]?.finish_reason), false);
        assert.equal(data.some((e) => e.choices?.[0]?.delta.tool_calls), false);
        assert.equal(data.at(-1), '[DONE]');
      } else {
        assert.equal(result.response.status, 502);
        assert.ok(JSON.parse(result.text).error);
      }
      assert.equal(result.calls.activity.some((e) => e.ok === true), false);
    });
  }

  for (const stream of [false, true]) {
    test(`an upstream error frame keeps its message (stream=${stream})`, async (t) => {
      const result = await exchange(t, sse({ error: { message: 'quota credits exhausted' } }), { stream });
      if (stream) {
        const data = events(result.text);
        const failure = data.find((e) => e.error);
        assert.match(failure.error.message, /quota credits exhausted/, 'client sees the real reason');
      } else {
        assert.match(JSON.parse(result.text).error.message, /quota credits exhausted/, 'client sees the real reason');
      }
      const failed = result.calls.activity.find((e) => e.ok === false);
      assert.match(failed.error, /quota credits exhausted/, 'activity log keeps the real reason');
    });
  }

  for (const [finishReason, expected] of [['MAX_TOKENS', 'length'], ['SAFETY', 'content_filter'], ['IMAGE_PROHIBITED_CONTENT', 'content_filter']]) {
    test(`maps ${finishReason} with real partial output (stream=${stream})`, async (t) => {
      const result = await exchange(t, sse(frame([{ text: 'partial' }], finishReason)), { stream });
      assert.equal(result.response.status, 200);
      const reason = stream ? events(result.text).find((e) => e.choices?.[0]?.finish_reason)?.choices[0].finish_reason : JSON.parse(result.text).choices[0].finish_reason;
      assert.equal(reason, expected);
      assert.ok(!result.text.includes('successfully'));
    });
  }

  for (const [terminal, expected] of [['MAX_TOKENS', 'length'], ['SAFETY', 'content_filter']]) {
    test(`suppresses buffered tools on ${terminal}, retaining partial text (stream=${stream})`, async (t) => {
      const raw = sse(frame([{ text: 'partial' }, { functionCall: { name: 'lookup', args: { q: 'x' } } }], terminal));
      const result = await exchange(t, raw, { stream });
      assert.equal(result.response.status, 200);
      if (stream) {
        const data = events(result.text);
        assert.equal(data.some(e => e.choices?.[0]?.delta.tool_calls), false);
        assert.equal(data.filter(e => e.choices?.[0]?.delta.content).map(e => e.choices[0].delta.content).join(''), 'partial');
        assert.equal(data.find(e => e.choices?.[0]?.finish_reason)?.choices[0].finish_reason, expected);
      } else {
        const choice = JSON.parse(result.text).choices[0];
        assert.equal(choice.message.tool_calls, undefined);
        assert.equal(choice.message.content, 'partial');
        assert.equal(choice.finish_reason, expected);
      }
    });
  }

  test(`decodes split UTF8 and final frame without newline (stream=${stream})`, async (t) => {
    const bytes = new TextEncoder().encode(sse(frame([{ text: 'Halo 🌏 中文' }])).trimEnd());
    const result = await exchange(t, () => new Response(new ReadableStream({
      start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); }
    })), { stream });
    assert.equal(result.response.status, 200);
    const text = stream ? events(result.text).filter((e) => e.choices?.[0]?.delta.content).map((e) => e.choices[0].delta.content).join('') : JSON.parse(result.text).choices[0].message.content;
    assert.equal(text, 'Halo 🌏 中文');
  });

  test(`accepts terminal finish reason in a separate final frame (stream=${stream})`, async (t) => {
    const raw = sse({ response: { candidates: [{ content: { parts: [{ text: 'complete' }] } }] } })
      + sse({ response: { candidates: [{ finishReason: 'STOP' }] } });
    const result = await exchange(t, raw, { stream });
    assert.equal(result.response.status, 200);
    const reason = stream ? events(result.text).find((e) => e.choices?.[0]?.finish_reason)?.choices[0].finish_reason : JSON.parse(result.text).choices[0].finish_reason;
    assert.equal(reason, 'stop');
  });

  test(`accepts CRLF multiline SSE and separate final usage frame (stream=${stream})`, async (t) => {
    const content = JSON.stringify(frame([{ text: 'hello' }]), null, 2).split('\n').map((line) => `data: ${line}`).join('\r\n');
    const raw = `: keepalive\r\nevent: message\r\n${content}\r\n\r\n` + sse({ response: { usageMetadata: usage } }) + 'data: [DONE]';
    const result = await exchange(t, raw, { stream, stream_options: { include_usage: true } });
    assert.equal(result.response.status, 200);
    const data = stream ? events(result.text).find((e) => e.usage) : JSON.parse(result.text);
    assert.equal(data.usage.total_tokens, 7);
  });

  test(`preserves real tool signature (stream=${stream})`, async (t) => {
    const signature = 'real-upstream-signature-'.repeat(3);
    const result = await exchange(t, sse(frame([{ functionCall: { name: 'lookup', args: {} }, thoughtSignature: signature }])), { stream });
    const data = stream ? events(result.text) : JSON.parse(result.text);
    const call = stream ? data.find((e) => e.choices?.[0]?.delta.tool_calls).choices[0].delta.tool_calls[0] : data.choices[0].message.tool_calls[0];
    assert.equal(call.thought_signature, signature);
  });

  test(`upstream non-200 preserved even when activity logging fails (stream=${stream})`, async (t) => {
    const result = await exchange(t, () => new Response('quota exhausted', { status: 429 }), { stream }, {
      appendActivity: async () => { throw new Error('log unavailable'); }
    });
    assert.equal(result.response.status, 429);
    assert.equal(JSON.parse(result.text).error.code, 429);
  });

  test(`reader failure stays in the correct response protocol (stream=${stream})`, async (t) => {
    let reads = 0;
    const result = await exchange(t, () => ({ ok: true, status: 200, body: new ReadableStream({
      pull(controller) {
        if (reads++ === 0) controller.enqueue(new TextEncoder().encode(sse(frame([{ text: 'partial' }]))));
        else controller.error(new Error('stub read failed'));
      }
    }) }), { stream });
    if (stream) {
      assert.equal(result.response.status, 200);
      assert.match(result.response.headers.get('content-type'), /text\/event-stream/);
      const data = events(result.text);
      assert.match(data.find((e) => e.error).error.message, /stub read failed/);
      assert.equal(data.some((e) => e.choices?.[0]?.finish_reason), false);
      assert.equal(data.at(-1), '[DONE]');
    } else {
      assert.equal(result.response.status, 502);
      assert.match(JSON.parse(result.text).error.message, /stub read failed/);
    }
  });

  test(`automatically retries premature upstream EOF during thinking frames and succeeds without 502 (stream=${stream})`, async (t) => {
    let attempts = 0;
    const result = await exchange(t, () => {
      attempts++;
      if (attempts === 1) return new Response('');
      if (attempts === 2) {
        return new Response(sse({
          response: {
            candidates: [{ content: { parts: [{ thought: true, text: 'thinking about archive...' }] } }]
          }
        }));
      }
      return new Response(sse(frame([{ text: 'recovered on attempt 3' }], 'STOP', usage)));
    }, { stream });
    assert.equal(result.response.status, 200);
    assert.equal(attempts, 3);
    const text = stream
      ? events(result.text).filter((e) => e.choices?.[0]?.delta.content).map((e) => e.choices[0].delta.content).join('')
      : JSON.parse(result.text).choices[0].message.content;
    assert.equal(text, 'recovered on attempt 3');
    assert.equal(result.calls.activity[0].ok, true);
    assert.equal(result.calls.activity[0].upstreamTrace.retries.length, 2);
    assert.equal(result.calls.activity[0].upstreamTrace.retries[1].thoughtPartsCount, 1);
  });

  test(`records a failed retry attempt with its upstream status (stream=${stream})`, async (t) => {
    let attempts = 0;
    const result = await exchange(t, () => {
      attempts++;
      if (attempts === 1) {
        // Thinking-only frame: a signature without text, then EOF and no finish reason.
        return new Response(sse({ response: {
          candidates: [{ content: { role: 'model', parts: [{ thoughtSignature: 'sig-'.repeat(20) }] } }]
        } }));
      }
      return new Response('upstream overloaded', { status: 503 });
    }, { stream });
    assert.equal(attempts, 2);
    const entry = result.calls.activity.at(-1);
    assert.equal(entry.ok, false);
    const retries = entry.upstreamTrace.retries;
    assert.equal(retries.length, 2);
    assert.equal(retries[0].signaturePartsCount, 1);
    assert.equal(retries[0].error, 'Upstream ended without a terminal finish reason');
    assert.equal(retries[1].upstreamStatus, 503);
    assert.match(retries[1].upstreamMessage, /upstream overloaded/);
    assert.match(entry.error, /HTTP 503/);
    if (stream) {
      // Headers were committed on the first 200: the failure must stay inside SSE.
      assert.equal(result.response.status, 200);
      const data = events(result.text);
      assert.ok(data.some((e) => e.error));
      assert.equal(data.at(-1), '[DONE]');
    } else {
      assert.equal(result.response.status, 503);
      assert.ok(JSON.parse(result.text).error);
    }
  });
}

test('gatewayPost sends Accept: text/event-stream only on streamGenerateContent requests', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response('{}', { status: 200 });
  };
  await gatewayPost({
    accessToken: 'tok-123',
    pathName: '/v1internal:streamGenerateContent?alt=sse',
    body: { test: 1 }
  }, fakeFetch);
  await gatewayPost({
    accessToken: 'tok-123',
    pathName: '/v1internal:fetchAvailableModels',
    body: { test: 2 }
  }, fakeFetch);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.headers.Accept, 'text/event-stream');
  assert.equal(calls[1].init.headers.Accept, undefined);
});

test('commits stream headers during long upstream thinking to survive client connect timeouts', async (t) => {
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async () => ({ account: {}, accessToken: 'stub' }),
    gatewayPost: async () => {
      await new Promise(resolve => setTimeout(resolve, 250));
      return new Response(sse(frame([{ text: 'late answer' }])));
    },
    appendActivity: async () => {},
    earlyHeadersMs: 40,
    // The pre-request jitter (200-800ms) is real production behaviour but it has
    // nothing to do with this assertion, and on a slow machine it alone can push
    // header arrival past the 200ms bound. Pin it off so the test measures the
    // early-header timer only.
    jitterMaxMs: 0
  });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const started = Date.now();
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...requestBody, stream: true })
  });
  const headerMs = Date.now() - started;
  const text = await response.text();
  const totalMs = Date.now() - started;

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  assert.ok(headerMs < 200, `headers must arrive before the upstream responds, got ${headerMs}ms`);
  assert.ok(totalMs >= 240, `body must still wait for real upstream output, got ${totalMs}ms`);
  const data = events(text);
  assert.equal(data.filter((e) => e.choices?.[0]?.delta.content).map((e) => e.choices[0].delta.content).join(''), 'late answer');
  assert.equal(data.at(-1), '[DONE]');
});

test('sends an opening stream frame and repeated keepalives while upstream is silent', async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async () => ({ account: {}, accessToken: 'stub' }),
    gatewayPost: async () => {
      await gate;
      return new Response(sse(frame([{ text: 'late answer' }])));
    },
    appendActivity: async () => {},
    earlyHeadersMs: 30,
    keepaliveMs: 40,
    jitterMaxMs: 0
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  const started = Date.now();
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...requestBody, stream: true })
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const first = await reader.read();
  const firstMs = Date.now() - started;
  if (!first.done) text += decoder.decode(first.value, { stream: true });

  const readDeadline = Date.now() + 800;
  while ((text.match(/: keepalive/g) || []).length < 2 && Date.now() < readDeadline) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value, { stream: true });
  }
  const beforeUpstream = text;
  release();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value, { stream: true });
  }

  assert.equal(response.status, 200);
  assert.ok(firstMs < 1000, `the opening bytes must arrive early, got ${firstMs}ms`);
  assert.match(beforeUpstream, /"role":"assistant"/, 'an opening data frame travels before any upstream content');
  assert.ok((beforeUpstream.match(/: keepalive/g) || []).length >= 2, 'keepalives repeat while upstream is silent');
  const data = events(text);
  assert.equal(data.filter((e) => e.choices?.[0]?.delta.content).map((e) => e.choices[0].delta.content).join(''), 'late answer');
  assert.equal(data.at(-1), '[DONE]');
});

test('the default keepalive interval leaves headroom under a 20s client timeout', async () => {
  const source = await fs.readFile('src/routes/openai.mjs', 'utf-8');
  const match = source.match(/const DEFAULT_KEEPALIVE_MS = ([\d_]+);/);
  assert.ok(match, 'the default keepalive interval must be declared');
  const interval = Number(match[1].replace(/_/g, ''));
  assert.ok(interval <= 5_000, `keepalive must repeat within 5s, got ${interval}ms`);
});

test('keeps the SSE protocol valid when upstream fails after early headers', async (t) => {
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async () => ({ account: {}, accessToken: 'stub' }),
    gatewayPost: async () => {
      await new Promise(resolve => setTimeout(resolve, 120));
      return new Response('quota exhausted', { status: 429 });
    },
    appendActivity: async () => {},
    earlyHeadersMs: 30
  });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...requestBody, stream: true })
  });
  const text = await response.text();

  // The status line is already on the wire, so the failure travels as an SSE error.
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const data = events(text);
  assert.equal(data.find((e) => e.error)?.error.code, 429);
  assert.equal(data.some((e) => e.choices?.[0]?.finish_reason), false);
});

test('does not commit early headers for non-stream completions', async (t) => {
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async () => ({ account: {}, accessToken: 'stub' }),
    gatewayPost: async () => {
      await new Promise(resolve => setTimeout(resolve, 120));
      return new Response(sse(frame([{ text: 'buffered' }])));
    },
    appendActivity: async () => {},
    earlyHeadersMs: 20
  });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...requestBody, stream: false })
  });
  const text = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.equal(JSON.parse(text).choices[0].message.content, 'buffered');
});

test('rotates to next eligible account on 429 QUOTA_EXHAUSTED and recovers when reset expires', async (t) => {
  const futureResetIso = new Date(Date.now() + 3600_000).toISOString();
  const vault = {
    activeIndex: 0,
    activeIndexByFamily: { gemini: 0 },
    accounts: [
      { id: 'acc-0', email: 'first@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'proj-0' },
      { id: 'acc-1', email: 'second@example.com', enabled: true, refreshToken: 'rt-1', projectId: 'proj-1' }
    ]
  };
  const activities = [];
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async (model, excludeIds = new Set()) => {
      clearExpiredCooldowns(vault);
      const picked = selectActiveAccount(vault, model, { excludeIds });
      if (!picked) throw new Error('No active account');
      return { vault, account: picked.account, accessToken: `tok-${picked.account.id}` };
    },
    markRateLimited: async (account, model, resetAtMs) => {
      markAccountRateLimited(vault, account, model, resetAtMs);
    },
    gatewayPost: async ({ accessToken }) => {
      if (accessToken === 'tok-acc-0') {
        return new Response(JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            details: [{ metadata: { quotaResetTimeStamp: futureResetIso } }]
          }
        }), { status: 429 });
      }
      return new Response(sse(frame([{ text: 'from second account' }], 'STOP', usage)));
    },
    appendActivity: async (entry) => { activities.push(entry); }
  });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'grav/gemini-3.8-flash-high', stream: false, messages: [{ role: 'user', content: 'hi' }] })
  });
  const data = JSON.parse(await response.text());
  assert.equal(response.status, 200);
  assert.equal(data.choices[0].message.content, 'from second account');
  assert.equal(activities.at(-1).account, 'second@example.com');
  assert.equal(vault.activeIndexByFamily.gemini, 1);
  assert.equal(vault.accounts[0].rateLimitResetTimes['gemini-3.8-flash-high'], Date.parse(futureResetIso));

  // Simulate cooldown expiration: first account becomes selectable again.
  const afterExpiry = selectActiveAccount(vault, 'gemini-3.8-flash-high', {
    now: Date.parse(futureResetIso) + 1000,
    excludeIds: new Set(['acc-1'])
  });
  assert.equal(afterExpiry?.account?.id, 'acc-0');
});

test('a generic RESOURCE_EXHAUSTED 429 keeps a short model cooldown and rotates without affecting other models', async (t) => {
  const now = Date.now();
  const vault = {
    activeIndex: 0,
    activeIndexByFamily: { gemini: 0 },
    accounts: [
      { id: 'acc-0', email: 'first@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'p0' },
      { id: 'acc-1', email: 'second@example.com', enabled: true, refreshToken: 'rt-1', projectId: 'p1' }
    ]
  };
  const calls = [];
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async (model, excludeIds = new Set()) => {
      clearExpiredCooldowns(vault);
      const selected = selectActiveAccount(vault, model, { excludeIds });
      if (!selected) throw new Error('No eligible accounts');
      return { vault, account: selected.account, accessToken: `tok-${selected.account.id}` };
    },
    markRateLimited: async (account, model, resetAtMs) => {
      markAccountRateLimited(vault, account, model, resetAtMs);
    },
    gatewayPost: async ({ accessToken }) => {
      calls.push(accessToken);
      if (accessToken === 'tok-acc-0') {
        return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Resource has been exhausted (e.g. check quota).' } }), { status: 429 });
      }
      return new Response(sse(frame([{ text: 'rotated successfully' }], 'STOP', usage)));
    },
    appendActivity: async () => {}
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'grav/gemini-3.8-flash-medium', stream: false, messages: [{ role: 'user', content: 'hi' }] })
  });
  const data = JSON.parse(await response.text());
  assert.equal(response.status, 200);
  assert.equal(data.choices[0].message.content, 'rotated successfully');
  assert.deepEqual(calls, ['tok-acc-0', 'tok-acc-1']);
  const reset = vault.accounts[0].rateLimitResetTimes['gemini-3.8-flash-medium'];
  assert.ok(reset > now && reset - now <= 90_000, `generic throttle must remain short despite request/rotation overhead, got ${reset - now}ms`);
  assert.equal(vault.accounts[0].rateLimitResetTimes.gemini, undefined);
  assert.equal(isAccountEligible(vault.accounts[0], 'gemini-3.8-flash-medium'), false);
  assert.equal(isAccountEligible(vault.accounts[0], 'gemini-3.8-flash-low'), true);
  assert.equal(isAccountEligible(vault.accounts[0], 'gpt-oss-120b-medium'), true);
});

test('a quota-reset 429 cools only the rejected model with the explicit reset and uses the next peer', async (t) => {
  const resetIso = new Date(Date.now() + 90 * 60_000).toISOString();
  const vault = {
    activeIndex: 0,
    activeIndexByFamily: { gemini: 0 },
    accounts: [
      { id: 'acc-0', email: 'first@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'p0' },
      { id: 'acc-1', email: 'second@example.com', enabled: true, refreshToken: 'rt-1', projectId: 'p1' }
    ]
  };
  const calls = [];
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async (model, excludeIds = new Set()) => {
      clearExpiredCooldowns(vault);
      const selected = selectActiveAccount(vault, model, { excludeIds });
      if (!selected) throw new Error('No eligible accounts');
      return { vault, account: selected.account, accessToken: `tok-${selected.account.id}` };
    },
    markRateLimited: async (account, model, resetAtMs) => {
      markAccountRateLimited(vault, account, model, resetAtMs);
    },
    gatewayPost: async ({ accessToken }) => {
      calls.push(accessToken);
      if (accessToken === 'tok-acc-0') {
        return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ metadata: { quotaResetTimeStamp: resetIso } }] } }), { status: 429 });
      }
      return new Response(sse(frame([{ text: 'peer remains healthy' }], 'STOP', usage)));
    },
    appendActivity: async () => {}
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'grav/gemini-3.8-flash-medium', stream: false, messages: [{ role: 'user', content: 'hi' }] })
  });
  const data = JSON.parse(await response.text());
  assert.equal(response.status, 200);
  assert.equal(data.choices[0].message.content, 'peer remains healthy');
  assert.deepEqual(calls, ['tok-acc-0', 'tok-acc-1']);
  assert.equal(vault.accounts[0].rateLimitResetTimes['gemini-3.8-flash-medium'], Date.parse(resetIso));
  assert.equal(vault.accounts[0].rateLimitResetTimes.gemini, undefined, 'individual model quota must not poison the whole family');
  assert.equal(isAccountEligible(vault.accounts[0], 'gemini-3.8-flash-medium'), false);
  assert.equal(isAccountEligible(vault.accounts[0], 'gemini-3.8-flash-low'), true);
  assert.equal(isAccountEligible(vault.accounts[1], 'gemini-3.8-flash-medium'), true, 'the peer remains eligible');
});

test('MAX_TOKENS without usable content does not mark the account rate-limited', async (t) => {
  const accounts = [
    { id: 'acc-0', email: 'first@example.com', projectId: 'p0' },
    { id: 'acc-1', email: 'second@example.com', projectId: 'p1' }
  ];
  const marks = [];
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async () => ({ account: accounts[0], accessToken: 'tok-acc-0' }),
    gatewayPost: async () => new Response(sse({ response: {
      candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }]
    } }), { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    markRateLimited: async (...args) => { marks.push(args); },
    appendActivity: async () => {}
  });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...requestBody, stream: false })
  });
  await response.text();
  assert.equal(marks.length, 0, 'MAX_TOKENS is an output-budget/request result, not quota exhaustion');
});

test('a 429 cooldown on one model leaves the account eligible for a different model', () => {
  const vault = {
    activeIndex: 0,
    accounts: [{ id: 'a', email: 'a@example.com', enabled: true, refreshToken: 'rt-a', projectId: 'p' }]
  };
  const account = vault.accounts[0];
  markAccountRateLimited(vault, account, 'gemini-3.8-flash-medium', Date.now() + 3_600_000);
  assert.equal(isAccountEligible(account, 'gemini-3.8-flash-medium'), false, 'the throttled model stays benched');
  assert.equal(isAccountEligible(account, 'gemini-3.8-flash-low'), true, 'a sibling model must not inherit the cooldown');
  assert.equal(isAccountEligible(account, 'gpt-oss-120b-medium'), true, 'another family must not inherit the cooldown');
});

test('retries with next account when gatewayPost throws transient network error', async (t) => {
  const accounts = [
    { id: 'acc-0', email: 'first@example.com', projectId: 'p0' },
    { id: 'acc-1', email: 'second@example.com', projectId: 'p1' }
  ];
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async (_model, excludeIds = new Set()) => {
      const account = accounts.find(a => !excludeIds.has(a.id));
      if (!account) throw new Error('No accounts');
      return { account, accessToken: `tok-${account.id}` };
    },
    gatewayPost: async ({ accessToken }) => {
      if (accessToken === 'tok-acc-0') {
        throw Object.assign(new Error('fetch failed'), { code: 'ECONNRESET' });
      }
      return new Response(sse(frame([{ text: 'recovered network' }], 'STOP', usage)));
    },
    appendActivity: async () => {}
  });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...requestBody, stream: false })
  });
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(await response.text()).choices[0].message.content, 'recovered network');
});

test('emits SSE keepalive comments while upstream is thinking', async (t) => {
  const handler = endpoint.createOpenAIChatHandler({
    activeToken: async () => ({ account: {}, accessToken: 'stub' }),
    gatewayPost: async () => {
      await new Promise(resolve => setTimeout(resolve, 140));
      return new Response(sse(frame([{ text: 'done' }])));
    },
    appendActivity: async () => {},
    earlyHeadersMs: 20,
    keepaliveMs: 35
  });
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...requestBody, stream: true })
  });
  const text = await response.text();
  assert.ok(text.includes(': keepalive\n\n'), 'SSE keepalive comment must be sent while waiting');
  const data = events(text);
  assert.equal(data.filter((e) => e.choices?.[0]?.delta.content).map((e) => e.choices[0].delta.content).join(''), 'done');
});

test('parseQuotaResetMs extracts timestamp or delay from Google 429 error payloads', () => {
  const now = 1_700_000_000_000;
  const iso = '2026-11-12T11:31:13Z';
  assert.equal(parseQuotaResetMs(`"quotaResetTimeStamp": "${iso}"`, null, now), Date.parse(iso));
  assert.equal(parseQuotaResetMs('Resets in 1h30m10s.', null, now), now + (90 * 60 + 10) * 1000);
  assert.equal(parseQuotaResetMs('generic 429', '15', now), now + 15_000);
});

test('retries premature EOF when upstream sends thoughtSignature with empty text ""', async (t) => {
  let attempts = 0;
  const result = await exchange(t, () => {
    attempts++;
    if (attempts === 1) {
      return new Response(sse({
        response: {
          candidates: [{ content: { role: 'model', parts: [{ thoughtSignature: 'sig-'.repeat(20), text: '' }] } }]
        }
      }));
    }
    return new Response(sse(frame([{ text: 'recovered after empty text signature frame' }], 'STOP', usage)));
  }, { stream: true });

  assert.equal(attempts, 2);
  assert.equal(result.response.status, 200);
  const data = events(result.text);
  assert.equal(data.filter((e) => e.choices?.[0]?.delta.content).map((e) => e.choices[0].delta.content).join(''), 'recovered after empty text signature frame');
  assert.equal(result.calls.activity[0].ok, true);
  assert.equal(result.calls.activity[0].upstreamTrace.retries[0].signaturePartsCount, 1);
});
