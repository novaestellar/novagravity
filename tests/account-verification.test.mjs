import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as endpoint from '../src/routes/openai.mjs';
import {
  selectActiveAccount,
  markAccountVerificationRequired,
  clearExpiredCooldowns
} from '../src/data/antigravity.mjs';

const usage = { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 7 };
const frame = (parts, finishReason = 'STOP') => ({
  response: { candidates: [{ content: { parts }, finishReason }], usageMetadata: usage }
});
const sse = (value) => `data: ${JSON.stringify(value)}\n\n`;

const VERIFICATION_URL = 'https://accounts.google.com/v3/signin/continue?plt=TESTTOKEN&continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini&authuser';

const vaultWith = (accounts) => ({ activeIndex: 0, activeIndexByFamily: { gemini: 0 }, accounts });

const validationBody = () => JSON.stringify({
  error: {
    code: 403,
    message: 'Verify your account to continue.',
    status: 'PERMISSION_DENIED',
    details: [{
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: 'VALIDATION_REQUIRED',
      metadata: { validation_url: VERIFICATION_URL }
    }]
  }
});

async function start(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
}

const pickFromVault = (vault) => async (model, excludeIds = new Set()) => {
  clearExpiredCooldowns(vault);
  const picked = selectActiveAccount(vault, model, { excludeIds });
  if (!picked) throw new Error('No active account');
  return { vault, account: picked.account, accessToken: `tok-${picked.account.id}` };
};

const post = (url, body) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
});

test('rotates on 403 VALIDATION_REQUIRED and persists the verification flag', async (t) => {
  const vault = vaultWith([
    { id: 'acc-0', email: 'blocked@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'p0' },
    { id: 'acc-1', email: 'healthy@example.com', enabled: true, refreshToken: 'rt-1', projectId: 'p1' }
  ]);
  const marks = [];
  const handler = endpoint.createOpenAIChatHandler({ agentPathEnabled: () => false,
    activeToken: pickFromVault(vault),
    markVerificationRequired: async (account, model, verificationUrl) => {
      marks.push({ email: account.email, model, verificationUrl });
      markAccountVerificationRequired(vault, account, { model, verificationUrl });
    },
    gatewayPost: async ({ accessToken }) => {
      if (accessToken === 'tok-acc-0') return new Response(validationBody(), { status: 403 });
      return new Response(sse(frame([{ text: 'from healthy account' }])));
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
  assert.equal(data.choices[0].message.content, 'from healthy account');
  assert.equal(marks.length, 1);
  assert.equal(marks[0].email, 'blocked@example.com');
  assert.equal(marks[0].verificationUrl, VERIFICATION_URL);
  assert.equal(vault.accounts[0].verificationRequired, true);
  assert.equal(vault.accounts[0].verificationUrl, VERIFICATION_URL);
  assert.equal(vault.accounts[0].verificationRequiredReason, 'VALIDATION_REQUIRED');
  assert.equal(vault.activeIndexByFamily.gemini, 1);
  // The blocked account must stay out of later rotation attempts.
  assert.equal(selectActiveAccount(vault, 'gemini-3.8-flash-medium')?.account?.id, 'acc-1');
});

test('returns the upstream 403 body when every account needs verification', async (t) => {
  const vault = vaultWith([
    { id: 'acc-0', email: 'only@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'p0' }
  ]);
  const handler = endpoint.createOpenAIChatHandler({ agentPathEnabled: () => false,
    activeToken: pickFromVault(vault),
    markVerificationRequired: async (account, model, verificationUrl) => {
      markAccountVerificationRequired(vault, account, { model, verificationUrl });
    },
    gatewayPost: async () => new Response(validationBody(), { status: 403 }),
    appendActivity: async () => {}
  });

  const response = await post(await start(t, handler), {
    model: 'grav/gemini-3.8-flash-medium',
    stream: false,
    messages: [{ role: 'user', content: 'hi' }]
  });
  const text = await response.text();

  assert.equal(response.status, 403);
  assert.match(text, /VALIDATION_REQUIRED/);
  assert.equal(vault.accounts[0].verificationRequired, true);
});

test('does not flag a plain 403 that is not VALIDATION_REQUIRED', async (t) => {
  const vault = vaultWith([
    { id: 'acc-0', email: 'denied@example.com', enabled: true, refreshToken: 'rt-0', projectId: 'p0' }
  ]);
  let marks = 0;
  const handler = endpoint.createOpenAIChatHandler({ agentPathEnabled: () => false,
    activeToken: pickFromVault(vault),
    markVerificationRequired: async () => { marks++; },
    gatewayPost: async () => new Response(
      JSON.stringify({ error: { code: 403, message: 'PERMISSION_DENIED', status: 'PERMISSION_DENIED' } }),
      { status: 403 }
    ),
    appendActivity: async () => {}
  });

  const response = await post(await start(t, handler), {
    model: 'grav/gemini-3.8-flash-medium',
    stream: false,
    messages: [{ role: 'user', content: 'hi' }]
  });

  assert.equal(response.status, 403);
  assert.equal(marks, 0);
  assert.equal(Boolean(vault.accounts[0].verificationRequired), false);
});
