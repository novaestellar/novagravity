import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as endpoint from '../src/routes/openai.mjs';
import {
  selectActiveAccount,
  recordAccountLatency,
  clearExpiredCooldowns
} from '../src/data/antigravity.mjs';

const usage = { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 7 };
const frame = (parts, finishReason = 'STOP') => ({
  response: { candidates: [{ content: { parts }, finishReason }], usageMetadata: usage }
});
const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;

const account = (id, latencyEwmaMs, extra = {}) => ({
  id,
  email: `${id}@example.com`,
  enabled: true,
  refreshToken: `rt-${id}`,
  projectId: 'aicode-consumers',
  ...(latencyEwmaMs === undefined ? {} : { latencyEwmaMs }),
  ...extra
});

const vaultWith = (accounts) => ({ activeIndex: 0, activeIndexByFamily: { gemini: 0, claude: 0 }, accounts });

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

const request = { model: 'grav/gemini-3.8-flash-medium', messages: [{ role: 'user', content: 'hi' }] };

test('recordAccountLatency builds an ewma, counts samples and stamps lastServedAt', () => {
  const vault = vaultWith([account('a')]);
  assert.equal(recordAccountLatency(vault, vault.accounts[0], 1000, 1_000), 1000);
  assert.equal(recordAccountLatency(vault, vault.accounts[0], 3000, 2_000), 1600);
  const a = vault.accounts[0];
  assert.equal(a.latencySamples, 2);
  assert.equal(a.lastServedAt, 2_000);
});

test('recordAccountLatency matches by identity, ignores junk samples and unknown accounts', () => {
  const vault = vaultWith([account('a', 500)]);
  assert.equal(recordAccountLatency(vault, { email: 'a@example.com' }, -5), 500);
  assert.equal(recordAccountLatency(vault, { email: 'a@example.com' }, Number.NaN), 500);
  assert.equal(vault.accounts[0].latencySamples, undefined);
  assert.equal(recordAccountLatency(vault, { email: 'ghost@example.com' }, 900), null);
});

test('selectActiveAccount prefers the measured fast account over the rotation order', () => {
  const vault = vaultWith([account('slow', 60_000), account('fast', 2_000), account('mid', 20_000)]);
  const picked = selectActiveAccount(vault, 'gemini-3.8-flash-medium');
  assert.equal(picked.account.id, 'fast');
});

test('selectActiveAccount keeps exact round-robin when no latency was ever measured', () => {
  const vault = vaultWith([account('a'), account('b'), account('c')]);
  vault.activeIndexByFamily = { gemini: 1 };
  assert.equal(selectActiveAccount(vault, 'gemini-3.8-flash-medium').account.id, 'b');
  vault.activeIndexByFamily = { gemini: 2 };
  assert.equal(selectActiveAccount(vault, 'gemini-3.8-flash-medium').account.id, 'c');
  vault.activeIndexByFamily = { gemini: 0 };
  assert.equal(selectActiveAccount(vault, 'gemini-3.8-flash-medium').account.id, 'a');
});

test('a just-served account yields to a peer when the gap is small', () => {
  const now = 1_000_000;
  const vault = vaultWith([
    account('fast', 2_000, { lastServedAt: now }),
    account('peer', 3_000)
  ]);
  const picked = selectActiveAccount(vault, 'gemini-3.8-flash-medium', { now });
  // fast scores 2000 * 1.6 = 3200, peer scores 3000, so the peer wins and the
  // hot account is not hammered for an 800ms advantage.
  assert.equal(picked.account.id, 'peer');
});

test('a clearly faster account still wins right after being served', () => {
  const now = 1_000_000;
  const vault = vaultWith([
    account('fast', 2_000, { lastServedAt: now }),
    account('slow', 40_000)
  ]);
  assert.equal(selectActiveAccount(vault, 'gemini-3.8-flash-medium', { now }).account.id, 'fast');
});

test('unmeasured accounts inherit the median so they are still explored', () => {
  const now = 1_000_000;
  const vault = vaultWith([
    account('fast', 1_000, { lastServedAt: now }),
    account('slow1', 40_000),
    account('slow2', 44_000),
    account('fresh')
  ]);
  const picked = selectActiveAccount(vault, 'gemini-3.8-flash-medium', { now });
  // fast scores 1600 (still lowest) because it is dramatically quicker, proving
  // the median fallback never blocks the best account outright.
  assert.equal(picked.account.id, 'fast');
  // With the fast one excluded, the unmeasured account must remain reachable.
  const next = selectActiveAccount(vault, 'gemini-3.8-flash-medium', {
    now,
    excludeIds: new Set(['fast'])
  });
  assert.ok(['fresh', 'slow1', 'slow2'].includes(next.account.id));
});

// A latency sample describes the routing path it was measured on, not the account
// forever. portableworkerindonesia carried a 29.2s EWMA measured 158h earlier, so
// it lost every selection, and an account that is never selected is never
// re-measured: the number could not recover.
const HOUR_MS = 3_600_000;
const STALE_AT = 1_700_000_000_000;

test('a measurement older than the trust window stops counting as evidence', () => {
  const vault = vaultWith([
    account('peer', 4_000, { lastServedAt: STALE_AT }),
    account('stale', 29_206, { lastServedAt: STALE_AT - 25 * HOUR_MS })
  ]);
  // peer scores 4000 * 1.6 = 6400 because it was just served; the stale account
  // has no usable evidence, so it inherits the pool median (4000) and wins.
  assert.equal(selectActiveAccount(vault, 'gemini-3.8-flash-medium', { now: STALE_AT }).account.id, 'stale');
});

test('a measurement inside the trust window is still preferred when faster', () => {
  const vault = vaultWith([
    account('fast', 4_000, { lastServedAt: STALE_AT - 2 * HOUR_MS }),
    account('slow', 20_000, { lastServedAt: STALE_AT - 2 * HOUR_MS })
  ]);
  assert.equal(selectActiveAccount(vault, 'gemini-3.8-flash-medium', { now: STALE_AT }).account.id, 'fast');
});

test('a stale account that is blocked or excluded is still never selected', () => {
  const vault = vaultWith([
    account('stale-blocked', 29_206, { lastServedAt: STALE_AT - 25 * HOUR_MS, verificationRequired: true }),
    account('stale-excluded', 29_206, { lastServedAt: STALE_AT - 25 * HOUR_MS }),
    account('peer', 4_000, { lastServedAt: STALE_AT - 25 * HOUR_MS })
  ]);
  const picked = selectActiveAccount(vault, 'gemini-3.8-flash-medium', {
    now: STALE_AT,
    excludeIds: new Set(['stale-excluded'])
  });
  assert.equal(picked.account.id, 'peer');
});

test('re-measuring a stale account replaces the EWMA instead of blending into it', () => {
  const vault = vaultWith([account('stale', 29_206, { lastServedAt: STALE_AT - 25 * HOUR_MS, latencySamples: 45 })]);
  assert.equal(recordAccountLatency(vault, vault.accounts[0], 5_000, STALE_AT), 5_000);
  assert.equal(vault.accounts[0].latencySamples, 46);
  assert.equal(vault.accounts[0].lastServedAt, STALE_AT);
});

test('re-measuring a fresh account keeps blending so one bad sample cannot flip it', () => {
  const vault = vaultWith([account('warm', 4_000, { lastServedAt: STALE_AT - HOUR_MS })]);
  assert.equal(recordAccountLatency(vault, vault.accounts[0], 20_000, STALE_AT), 8_800);
});

test('ineligible accounts stay out of the latency ranking', () => {
  const vault = vaultWith([
    account('blocked', 100, { verificationRequired: true }),
    account('slow', 50_000),
    account('ok', 8_000)
  ]);
  assert.equal(selectActiveAccount(vault, 'gemini-3.8-flash-medium').account.id, 'ok');
});

test('handler records time-to-first-byte for a served 200', async (t) => {
  const marks = [];
  const handler = endpoint.createOpenAIChatHandler({ agentPathEnabled: () => false,
    activeToken: async () => ({ account: { id: 'acc', email: 'acc@example.com' }, accessToken: 'tok' }),
    gatewayPost: async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response(sse(frame([{ text: 'ok' }])));
    },
    markLatency: async (acc, ms) => { marks.push({ id: acc?.id, ms }); },
    appendActivity: async () => {}
  });

  const response = await post(await start(t, handler), { ...request, stream: false });
  assert.equal(response.status, 200);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].id, 'acc');
  assert.ok(marks[0].ms >= 20, `expected a real elapsed measurement, got ${marks[0].ms}`);
});

test('handler does not record latency for a failing upstream', async (t) => {
  const marks = [];
  let calls = 0;
  const handler = endpoint.createOpenAIChatHandler({ agentPathEnabled: () => false,
    activeToken: async () => ({ account: { id: 'acc', email: 'acc@example.com' }, accessToken: 'tok' }),
    gatewayPost: async () => {
      calls++;
      return new Response(
        JSON.stringify({ error: { code: 503, message: 'No capacity available' } }),
        { status: 503 }
      );
    },
    markLatency: async (acc, ms) => { marks.push(ms); },
    appendActivity: async () => {}
  });

  const response = await post(await start(t, handler), { ...request, stream: false });
  assert.equal(response.status, 503);
  assert.ok(calls >= 1);
  assert.deepEqual(marks, [], 'a 503 must never poison the latency ranking');
});
