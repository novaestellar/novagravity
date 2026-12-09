import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as endpoint from '../src/routes/openai.mjs';
import { selectActiveAccount, clearExpiredCooldowns } from '../src/data/antigravity.mjs';

const usage = { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 7 };
const frame = (parts, finishReason = 'STOP') => ({
  response: { candidates: [{ content: { parts }, finishReason }], usageMetadata: usage }
});
const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;

const vaultWith = (accounts) => ({ activeIndex: 0, activeIndexByFamily: { gemini: 0 }, accounts });

const pickFromVault = (vault) => async (model, excludeIds = new Set()) => {
  clearExpiredCooldowns(vault);
  const picked = selectActiveAccount(vault, model, { excludeIds });
  if (!picked) throw new Error('No active account');
  return { vault, account: picked.account, accessToken: `tok-${picked.account.id}` };
};

async function start(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
}

const post = (url, body) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});

const capacityBody = () => JSON.stringify({
  error: {
    code: 503,
    message: 'No capacity available for model gemini-3.8-flash-medium',
    status: 'UNAVAILABLE'
  }
});

test('rotates to the next account when Google answers 503 no-capacity', async (t) => {
  const vault = vaultWith([
    { id: 'acc-0', email: 'busy@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'p0' },
    { id: 'acc-1', email: 'free@example.com', enabled: true, refreshToken: 'rt-1', projectId: 'p1' }
  ]);
  const seen = [];
  const handler = endpoint.createOpenAIChatHandler({ agentPathEnabled: () => false,
    activeToken: pickFromVault(vault),
    gatewayPost: async ({ accessToken }) => {
      seen.push(accessToken);
      if (accessToken === 'tok-acc-0') return new Response(capacityBody(), { status: 503 });
      return new Response(sse(frame([{ text: 'served by peer' }])));
    },
    appendActivity: async () => {}
  });

  const response = await post(await start(t, handler), {
    model: 'grav/gemini-3.8-flash-medium',
    stream: false,
    messages: [{ role: 'user', content: 'hi' }]
  });
  const data = JSON.parse(await response.text());

  assert.equal(response.status, 200);
  assert.equal(data.choices[0].message.content, 'served by peer');
  assert.deepEqual(seen, ['tok-acc-0', 'tok-acc-1']);
});

test('returns 503 when every account reports no capacity', async (t) => {
  const vault = vaultWith([
    { id: 'acc-0', email: 'only@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'p0' }
  ]);
  const handler = endpoint.createOpenAIChatHandler({ agentPathEnabled: () => false,
    activeToken: pickFromVault(vault),
    gatewayPost: async () => new Response(capacityBody(), { status: 503 }),
    appendActivity: async () => {}
  });

  const response = await post(await start(t, handler), {
    model: 'grav/gemini-3.8-flash-medium',
    stream: false,
    messages: [{ role: 'user', content: 'hi' }]
  });
  const text = await response.text();

  assert.equal(response.status, 503);
  assert.match(text, /No capacity available/);
});

test('does not flag or rate-limit an account on a 503', async (t) => {
  const vault = vaultWith([
    { id: 'acc-0', email: 'busy@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'p0' },
    { id: 'acc-1', email: 'free@example.com', enabled: true, refreshToken: 'rt-1', projectId: 'p1' }
  ]);
  let rateLimited = 0;
  let flagged = 0;
  const handler = endpoint.createOpenAIChatHandler({ agentPathEnabled: () => false,
    activeToken: pickFromVault(vault),
    markRateLimited: async () => { rateLimited++; },
    markVerificationRequired: async () => { flagged++; },
    gatewayPost: async ({ accessToken }) => {
      if (accessToken === 'tok-acc-0') return new Response(capacityBody(), { status: 503 });
      return new Response(sse(frame([{ text: 'ok' }])));
    },
    appendActivity: async () => {}
  });

  const response = await post(await start(t, handler), {
    model: 'grav/gemini-3.8-flash-medium',
    stream: false,
    messages: [{ role: 'user', content: 'hi' }]
  });

  assert.equal(response.status, 200);
  assert.equal(rateLimited, 0, '503 must not poison the account with a rate-limit cooldown');
  assert.equal(flagged, 0, '503 must not be treated as a verification gate');
});

test('default early-header grace stays below the router connect timeout', async () => {
  const fs = await import('node:fs/promises');
  const src = await fs.readFile('src/routes/openai.mjs', 'utf-8');
  const match = src.match(/DEFAULT_EARLY_HEADERS_MS\s*=\s*([0-9_]+)/);
  assert.ok(match, 'DEFAULT_EARLY_HEADERS_MS must be declared');
  const ms = Number(match[1].replace(/_/g, ''));
  assert.ok(ms > 0 && ms < 20_000, `grace must fire before the 20s router connect timeout, got ${ms}ms`);
});
