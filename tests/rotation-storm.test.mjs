import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { createOpenAIChatHandler } from '../src/routes/openai.mjs';
import { PoolRateGuard } from '../src/data/pool-rate-guard.mjs';

const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;
const frame = (parts) => ({ response: { candidates: [{ content: { parts }, finishReason: 'STOP' }] } });

/**
 * A rotation storm is the shape upstream reads as automation: one request to
 * every account in quick succession. The per-account guard cannot see it,
 * because each account is used once and stays inside its own budget.
 *
 * This drives the real handler with a pool guard that has almost no budget
 * and asserts that the fan-out is actually capped.
 */
async function run(t, { accounts, poolRateGuard }) {
  const calls = { gateway: [], accounts: [] };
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
      calls.accounts.push(input.body.request.sessionId);
      // Every call fails with a capacity error, so the handler keeps
      // rotating to the next account - the storm shape.
      return new Response('upstream overloaded', { status: 503 });
    },
    appendActivity: async () => {},
    poolRateGuard
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'gemini-test', messages: [{ role: 'user', content: 'hello' }] })
  });
  await response.text();

  return calls;
}

test('a rotation storm cannot fan out past the pool budget', async (t) => {
  // The pool guard allows two requests in the window. The handler would
  // otherwise rotate through every account, sending one request each.
  const poolRateGuard = new PoolRateGuard({ maxPerMinute: 2, minGapMs: 0 });
  const calls = await run(t, {
    accounts: [
      { id: 'account-one', email: 'one@example.test', projectId: 'proj-one' },
      { id: 'account-two', email: 'two@example.test', projectId: 'proj-two' },
      { id: 'account-three', email: 'three@example.test', projectId: 'proj-three' },
      { id: 'account-four', email: 'four@example.test', projectId: 'proj-four' }
    ],
    poolRateGuard
  });

  assert.ok(
    calls.gateway.length <= 3,
    `the fan-out must be capped by the pool budget, saw ${calls.gateway.length} upstream calls`
  );
  assert.ok(calls.gateway.length >= 1, 'the request must still be attempted');
});

test('without a pool guard the storm reaches every account', async (t) => {
  // The control case. Without the pool budget the rotation really does send
  // one request per account, which is exactly the pattern to prevent.
  const calls = await run(t, {
    accounts: [
      { id: 'account-one', email: 'one@example.test', projectId: 'proj-one' },
      { id: 'account-two', email: 'two@example.test', projectId: 'proj-two' },
      { id: 'account-three', email: 'three@example.test', projectId: 'proj-three' },
      { id: 'account-four', email: 'four@example.test', projectId: 'proj-four' }
    ],
    poolRateGuard: new PoolRateGuard({ maxPerMinute: 0, minGapMs: 0, enabled: false })
  });

  assert.ok(
    calls.gateway.length > 1,
    `the control case must rotate, saw ${calls.gateway.length} upstream calls`
  );
});
