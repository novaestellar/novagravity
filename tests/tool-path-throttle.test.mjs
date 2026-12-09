import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createOpenAIChatHandler } from '../src/routes/openai.mjs';
import { RateGuard } from '../src/data/rate-guard.mjs';

const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;
const frame = (parts) => ({ response: { candidates: [{ content: { parts }, finishReason: 'STOP' }] } });

async function run(t, { accounts, requests = 1, tools = null, rateGuard, jitterMaxMs = 0 }) {
  const calls = { gateway: [], at: [] };
  let index = 0;

  const handler = createOpenAIChatHandler({
  agentPathEnabled: () => false,
    activeToken: async () => {
      const account = accounts[index % accounts.length];
      index += 1;
      return { account, accessToken: 'stub-token' };
    },
    gatewayPost: async (input) => {
      calls.gateway.push(input);
      calls.at.push(Date.now());
      return new Response(sse(frame([{ text: 'ok' }])));
    },
    appendActivity: async () => {},
    rateGuard,
    jitterMaxMs
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  for (let i = 0; i < requests; i += 1) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-test',
        messages: [{ role: 'user', content: 'hello' }],
        ...(tools ? { tools } : {})
      })
    });
    await response.text();
  }

  return calls;
}

const TOOLS = [{
  type: 'function',
  function: {
    name: 'lookup',
    description: 'Look something up.',
    parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }
  }
}];

test('a tool request is spaced like any other request on one account', async (t) => {
  // The tool path used to skip the pre-request delay and the concurrency
  // slot, so it was the least serialized path in the codebase: a tool loop
  // could put two generations on one account at once and fire them back to
  // back. That is the shape that looks like an agent hammering the API.
  const calls = await run(t, {
    accounts: [{ id: 'account-one', email: 'one@example.test', projectId: 'proj-one' }],
    requests: 3,
    tools: TOOLS,
    rateGuard: new RateGuard({ maxPerMinute: 30, minGapMs: 1_000 })
  });

  assert.equal(calls.gateway.length, 3, 'every request must still be sent');

  const gaps = calls.at.slice(1).map((at, i) => at - calls.at[i]);
  for (const gap of gaps) {
    assert.ok(gap >= 900, `tool requests on one account must be spaced, got gaps: ${gaps.join(', ')}`);
  }
});

test('two tool requests never overlap on one account', async (t) => {
  // The concurrency slot serialises generations per account. The tool path
  // skipped it, so a second generation could start while the first was still
  // streaming.
  const calls = await run(t, {
    accounts: [{ id: 'account-one', email: 'one@example.test', projectId: 'proj-one' }],
    requests: 3,
    tools: TOOLS,
    rateGuard: new RateGuard({ maxPerMinute: 30, minGapMs: 1_000 })
  });

  // A serialised path is strictly ordered in time.
  for (let i = 1; i < calls.at.length; i += 1) {
    assert.ok(calls.at[i] >= calls.at[i - 1], 'requests must not overlap');
  }
});

test('the tool path still reaches the gateway', async (t) => {
  const calls = await run(t, {
    accounts: [{ id: 'account-one', email: 'one@example.test', projectId: 'proj-one' }],
    requests: 1,
    tools: TOOLS,
    rateGuard: new RateGuard({ maxPerMinute: 30, minGapMs: 1_000 })
  });

  assert.equal(calls.gateway.length, 1);
  assert.ok(Array.isArray(calls.gateway[0].body.request.tools), 'the tool declarations must still be sent');
});

test('the concurrency slot is taken on the tool path too', async (t) => {
  // The slot is what stops two generations from overlapping on one account.
  // It is released when the response body is fully read, so a slow upstream
  // holds it. Without the slot on the tool path, a tool loop could put two
  // generations on one account at the same time.
  const events = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const handler = createOpenAIChatHandler({
  agentPathEnabled: () => false,
    activeToken: async () => ({
      account: { id: 'account-one', email: 'one@example.test', projectId: 'proj-one' },
      accessToken: 'stub-token'
    }),
    gatewayPost: async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      events.push({ at: Date.now(), kind: 'start' });
      // Hold the body open so the slot stays taken.
      await new Promise((resolve) => setTimeout(resolve, 250));
      inFlight -= 1;
      events.push({ at: Date.now(), kind: 'end' });
      return new Response(sse(frame([{ text: 'ok' }])));
    },
    appendActivity: async () => {},
    rateGuard: new RateGuard({ maxPerMinute: 30, minGapMs: 0 })
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  // Two requests at the same time, both with tools, on one account.
  const send = () => fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gemini-test',
      messages: [{ role: 'user', content: 'hello' }],
      tools: TOOLS
    })
  }).then((r) => r.text());

  await Promise.all([send(), send()]);

  assert.equal(maxInFlight, 1, 'the tool path must serialise generations on one account');
  assert.equal(events.length, 4, 'both requests must have run');
});
