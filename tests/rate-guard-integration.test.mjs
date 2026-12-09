import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createOpenAIChatHandler } from '../src/routes/openai.mjs';
import { RateGuard } from '../src/data/rate-guard.mjs';

const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;
const frame = (parts) => ({ response: { candidates: [{ content: { parts }, finishReason: 'STOP' }] } });

async function run(t, { accounts, requests = 1, body = {}, rateGuard } = {}) {
  const calls = { gateway: [], token: 0, started: [] };
  let index = 0;

  const handler = createOpenAIChatHandler({
  agentPathEnabled: () => false,
    activeToken: async () => {
      calls.token += 1;
      const account = accounts[index % accounts.length];
      index += 1;
      return { account, accessToken: 'stub-token' };
    },
    gatewayPost: async (input) => {
      calls.gateway.push({ at: Date.now(), sessionId: input.body.request.sessionId });
      return new Response(sse(frame([{ text: 'ok' }])));
    },
    appendActivity: async () => {},
    ...(rateGuard ? { rateGuard } : {})
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  for (let i = 0; i < requests; i += 1) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-test', messages: [{ role: 'user', content: 'hello' }], ...body })
    });
    await response.text();
  }

  return calls;
}

test('back-to-back requests to one account are spaced out, not sent as a burst', async (t) => {
  const calls = await run(t, {
    accounts: [{ id: 'account-one', email: 'one@example.test', projectId: 'proj-one' }],
    requests: 4,
    rateGuard: new RateGuard({ maxPerMinute: 30, minGapMs: 1_000 })
  });

  assert.equal(calls.gateway.length, 4, 'every request must still be sent');

  const gaps = calls.gateway.slice(1).map((call, i) => call.at - calls.gateway[i].at);
  // The guard enforces a minimum gap between two requests on one account.
  for (const gap of gaps) {
    assert.ok(gap >= 900, `requests on one account must be spaced, got gaps: ${gaps.join(', ')}`);
  }
});

test('the guard does not throttle across accounts', async (t) => {
  const calls = await run(t, {
    accounts: [
      { id: 'account-one', email: 'one@example.test', projectId: 'proj-one' },
      { id: 'account-two', email: 'two@example.test', projectId: 'proj-two' }
    ],
    requests: 2,
    rateGuard: new RateGuard({ maxPerMinute: 30, minGapMs: 1_000 })
  });

  assert.equal(calls.gateway.length, 2);

  const scopes = calls.gateway.map((call) => call.sessionId.split(':')[0]);
  assert.notEqual(scopes[0], scopes[1], 'the two accounts must still present different scopes');
});

test('each handler starts with an empty budget, so no earlier handler can throttle this one', async (t) => {
  // The first handler spends its whole budget on one account.
  await run(t, {
    accounts: [{ id: 'shared@example.test', email: 'shared@example.test', projectId: 'shared-project' }],
    requests: 3,
    rateGuard: new RateGuard({ maxPerMinute: 30, minGapMs: 1_000 })
  });

  // A second handler on the same account identity must not inherit that
  // history. If the guard were a module global, this request would wait.
  const started = Date.now();
  const calls = await run(t, {
    accounts: [{ id: 'shared@example.test', email: 'shared@example.test', projectId: 'shared-project' }],
    requests: 1,
    rateGuard: new RateGuard({ maxPerMinute: 30, minGapMs: 1_000 })
  });

  assert.equal(calls.gateway.length, 1);
  assert.ok(Date.now() - started < 900, 'a fresh handler must not inherit an earlier budget');
});
