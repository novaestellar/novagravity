import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';

import { createOpenAIChatHandler } from '../src/routes/openai.mjs';

const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;
const frame = (parts) => ({ response: { candidates: [{ content: { parts }, finishReason: 'STOP' }] } });

/**
 * Drives the real handler with a stubbed account pool and captures what goes
 * on the wire.
 *
 * `failFirst` makes the first upstream call answer 503, which is the upstream
 * capacity signal the handler treats as a rotation trigger. That forces the
 * request onto the next account, so the captured bodies show the session id
 * each account received.
 */
async function runWithAccounts(t, accounts, { failFirst = false, turns = 1 } = {}) {
  const calls = { gateway: [], token: 0 };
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
      calls.gateway.push(input);
      if (failFirst && calls.gateway.length === 1) {
        return new Response('upstream overloaded', { status: 503 });
      }
      return new Response(sse(frame([{ text: 'ok' }])));
    },
    appendActivity: async () => {}
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  for (let turn = 0; turn < turns; turn += 1) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-test', messages: [{ role: 'user', content: 'hello' }] })
    });
    await response.text();
  }

  return calls;
}

test('two accounts never present the same upstream session id', async (t) => {
  const calls = await runWithAccounts(t, [
    { id: 'account-one', email: 'one@example.test', projectId: 'proj-one' },
    { id: 'account-two', email: 'two@example.test', projectId: 'proj-two' }
  ], { failFirst: true, turns: 2 });

  assert.ok(calls.gateway.length >= 2, 'the stub must have produced at least two upstream calls');

  // The scope belongs to the account, not to the request, so the mapping is
  // per account: the same account always presents the same session id, and
  // two accounts never present the same one.
  const scopeByProject = new Map();
  for (const call of calls.gateway) {
    const parts = call.body.request.sessionId.split(':');
    const project = parts[2];
    const scope = parts[0];

    if (!scopeByProject.has(project)) scopeByProject.set(project, scope);
    assert.equal(scopeByProject.get(project), scope, `account ${project} must keep one session id`);
  }

  const scopes = [...scopeByProject.values()];
  assert.equal(new Set(scopes).size, scopes.length, `each account must get its own session id, got: ${scopes.join(' | ')}`);
  assert.equal(scopeByProject.size, 2, 'both accounts must have served a request');
});

test('the conversation key survives scoping, so affinity still finds it', async (t) => {
  const calls = await runWithAccounts(t, [
    { id: 'account-one', email: 'one@example.test', projectId: 'proj-one' },
    { id: 'account-two', email: 'two@example.test', projectId: 'proj-two' }
  ]);

  for (const call of calls.gateway) {
    const parts = call.body.request.sessionId.split(':');
    assert.equal(parts.length, 4, `session id must keep its four segments: ${call.body.request.sessionId}`);
    assert.match(parts[3], /^seed-[0-9a-f]{16}$/, 'the conversation key must stay in the fourth segment');
  }
});

test('the project segment follows the account that serves the request', async (t) => {
  const calls = await runWithAccounts(t, [
    { id: 'account-one', email: 'one@example.test', projectId: 'proj-one' },
    { id: 'account-two', email: 'two@example.test', projectId: 'proj-two' }
  ], { failFirst: true, turns: 1 });

  const projects = calls.gateway.map((call) => call.body.request.sessionId.split(':')[2]);
  assert.ok(projects.includes('proj-one'), `expected proj-one in ${projects.join(', ')}`);
  assert.ok(projects.includes('proj-two'), `expected proj-two in ${projects.join(', ')}`);
});

test('one account always gets the same session id for the same conversation', async (t) => {
  const calls = await runWithAccounts(t, [
    { id: 'account-one', email: 'one@example.test', projectId: 'proj-one' }
  ], { turns: 2 });

  const sessionIds = calls.gateway.map((call) => call.body.request.sessionId);
  assert.ok(sessionIds.length >= 2, 'the stub must have produced at least two upstream calls');
  assert.equal(new Set(sessionIds).size, 1, `one account must keep one session id, got: ${sessionIds.join(' | ')}`);
});
