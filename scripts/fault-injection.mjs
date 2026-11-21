// Offline fault-injection harness for the OpenAI-compatible chat handler.
//
// createOpenAIChatHandler() takes activeToken / gatewayPost / appendActivity as
// injected dependencies, so the real handler can run against a scripted upstream.
// Nothing here touches Google, the account vault, or src/data/activity.json:
// every side effect is a local recorder, and the upstream is a plain Response.
//
// Usage: node scripts/fault-injection.mjs

import http from 'node:http';

const { createOpenAIChatHandler } = await import('../src/routes/openai.mjs');

const MODEL = 'gemini-3.8-flash-medium';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ----------------------------------------------------------------- fixtures */

const DEFAULT_ACCOUNTS = [
  { id: 'acct-a', email: 'a@fixture.invalid', projectId: 'proj-a', refreshToken: 'fixture-refresh-a' },
  { id: 'acct-b', email: 'b@fixture.invalid', projectId: 'proj-b', refreshToken: 'fixture-refresh-b' }
];
const SSE_HEADERS = { 'content-type': 'text/event-stream' };

function sseOk(text) {
  const frame = {
    response: {
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 9, candidatesTokenCount: text.length, totalTokenCount: 9 + text.length }
    }
  };
  return 'data: ' + JSON.stringify(frame) + '\n\n';
}

const RESULTS = [];
function check(name, pass, detail = '') {
  RESULTS.push({ name, pass: Boolean(pass), detail });
  console.log('  ' + (pass ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  | ' + detail : ''));
}

/* --------------------------------------------------------------- test server */

async function makeServer(overrides = {}) {
  // A scenario may bring its own account list (with latencyEwmaMs) and its own
  // header thresholds. Everything else is forwarded as handler dependencies.
  const { accounts: accountOverride, ...deps } = overrides;
  const accounts = Array.isArray(accountOverride) && accountOverride.length
    ? accountOverride
    : DEFAULT_ACCOUNTS;
  const accountByToken = new Map(accounts.map((a) => ['token-' + a.id, a]));
  const rec = { tokenCalls: [], gatewayCalls: [], rateLimits: [], verifications: [], probes: [] };
  let responder = async () => new Response('responder not configured', { status: 500 });

  const activeToken = async (...args) => {
    const model = typeof args[0] === 'string' ? args[0] : '';
    const excludeIds = args.find((a) => a instanceof Set) || new Set();
    let preferId = null;
    for (let i = 1; i < args.length; i += 1) if (typeof args[i] === 'string') preferId = args[i];
    rec.tokenCalls.push({ model, excluded: [...excludeIds], preferId });
    const allowed = accounts.filter((a) => !excludeIds.has(a.id) && !excludeIds.has(a.email));
    const chosen = (preferId && allowed.find((a) => a.id === preferId || a.email === preferId)) || allowed[0];
    if (!chosen) throw new Error('No active account found in fixture vault.');
    return {
      vault: { accounts, activeIndex: 0, activeIndexByFamily: {} },
      account: chosen,
      accessToken: 'token-' + chosen.id
    };
  };

  const gatewayPost = async (ctx) => {
    const account = accountByToken.get(ctx.accessToken) || null;
    const call = { accessToken: ctx.accessToken, account: account ? account.id : null, at: Date.now(), doneAt: null, status: null };
    rec.gatewayCalls.push(call);
    if (ctx.signal && ctx.signal.aborted) throw Object.assign(new Error('aborted by client'), { name: 'AbortError' });
    const response = await responder({
      accessToken: ctx.accessToken,
      account,
      pathName: ctx.pathName,
      body: ctx.body,
      signal: ctx.signal,
      callIndex: rec.gatewayCalls.length - 1
    });
    call.doneAt = Date.now();
    call.status = response.status;
    return response;
  };

  const handler = createOpenAIChatHandler({
    activeToken,
    gatewayPost,
    appendActivity: async () => {},
    markRateLimited: async (account, model, resetAtMs) => {
      rec.rateLimits.push({ account: account ? account.id : null, model, resetAtMs });
    },
    markVerificationRequired: async (account, model, url) => {
      rec.verifications.push({ account: account ? account.id : null, model, url });
    },
    markProbe: async (account, info) => {
      rec.probes.push({ account: account ? account.id : null, ...(info || {}) });
    },
    markLatency: async () => {},
    ...deps
  });

  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && (req.url || '').startsWith('/v1/chat/completions')) {
      handler(req, res).catch((err) => { try { res.destroy(err); } catch { /* already gone */ } });
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: server.address().port,
    rec,
    setResponder: (fn) => { responder = fn; },
    close: async () => {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

function chatClient(env) {
  return async function chat({ stream = true, conversationId, tools = false } = {}) {
    const startedAt = Date.now();
    const payload = { model: MODEL, stream, max_tokens: 64, messages: [{ role: 'user', content: 'halo' }] };
    if (conversationId) payload.conversationId = conversationId;
    if (tools) {
      payload.tools = [{
        type: 'function',
        function: {
          name: 'get_weather',
          description: 'weather',
          parameters: { type: 'object', properties: { city: { type: 'string' } } }
        }
      }];
    }
    const res = await fetch('http://127.0.0.1:' + env.port + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const headersMs = Date.now() - startedAt;
    const text = await res.text();
    return {
      startedAt,
      status: res.status,
      ctype: (res.headers.get('content-type') || '').split(';')[0],
      headersMs,
      totalMs: Date.now() - startedAt,
      body: text
    };
  };
}

async function scenario(title, overrides, body) {
  console.log('');
  console.log('=== ' + title + ' ===');
  const env = await makeServer(overrides);
  try {
    await body(env, chatClient(env));
  } finally {
    await env.close();
  }
}

/* -------------------------------------------------------------------- run */

console.log('fault injection: scripted upstream, no Google calls, no vault writes');

await scenario('0. sanity: a plain scripted 200 streams text', {}, async (env, chat) => {
  env.setResponder(async () => new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS }));
  const r = await chat({ conversationId: 'fi-sanity' });
  check('status is 200', r.status === 200, 'status=' + r.status);
  check('content-type is SSE', r.ctype === 'text/event-stream', r.ctype);
  check('body carries the model text', r.body.includes('OK'), JSON.stringify(r.body.slice(0, 90)));
  check('one upstream attempt', env.rec.gatewayCalls.length === 1, 'calls=' + env.rec.gatewayCalls.length);
});

await scenario('1. 503 rotates to a peer account', {}, async (env, chat) => {
  env.setResponder(async ({ account }) => {
    if (account && account.id === 'acct-a') {
      return new Response('No capacity available for model ' + MODEL, { status: 503 });
    }
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });
  const r = await chat({ conversationId: 'fi-503' });
  const calls = env.rec.gatewayCalls;
  check('client still gets 200', r.status === 200, 'status=' + r.status);
  check('body carries text from the peer', r.body.includes('OK'));
  check('two upstream attempts', calls.length === 2, 'calls=' + calls.length);
  check('attempts used different accounts', calls.length === 2 && calls[0].account !== calls[1].account,
    calls.map((c) => c.account).join(' -> '));
  check('503 did not mark a rate limit', env.rec.rateLimits.length === 0, 'marks=' + env.rec.rateLimits.length);
  check('503 did not mark a TOS probe', env.rec.probes.length === 0, 'probes=' + env.rec.probes.length);
});

await scenario('2. 429 marks the account rate-limited and rotates', {}, async (env, chat) => {
  const before = Date.now();
  env.setResponder(async ({ account }) => {
    if (account && account.id === 'acct-a') {
      return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for model' } }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '90' }
      });
    }
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });
  const r = await chat({ conversationId: 'fi-429' });
  const marks = env.rec.rateLimits;
  check('client still gets 200', r.status === 200, 'status=' + r.status);
  check('markRateLimited called exactly once', marks.length === 1, 'marks=' + marks.length);
  check('the marked account is the one that answered 429', marks[0] && marks[0].account === 'acct-a', marks[0] ? marks[0].account : '-');
  check('reset timestamp is in the future', Number(marks[0] && marks[0].resetAtMs) > before,
    marks[0] ? new Date(marks[0].resetAtMs).toISOString() : '-');
  check('rotated to the peer', env.rec.gatewayCalls.length === 2
    && env.rec.gatewayCalls[0].account !== env.rec.gatewayCalls[1].account,
    env.rec.gatewayCalls.map((c) => c.account).join(' -> '));
});

// The three scenarios below use the exact 429 bodies found in activity.json.
// They exist because the old code treated every 429 identically: a generic
// throttle and a spent-quota verdict both went through the same cooldown.
const BODY_429_GENERIC = JSON.stringify({
  error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' }
});

function cooldownMsOf(mark) {
  return mark && Number.isFinite(mark.resetAtMs) ? mark.resetAtMs - Date.now() : null;
}

await scenario('2a. a bare RESOURCE_EXHAUSTED 429 keeps the 60s cooldown', {}, async (env, chat) => {
  const before = Date.now();
  env.setResponder(async ({ account }) => {
    if (account && account.id === 'acct-a') {
      return new Response(BODY_429_GENERIC, { status: 429, headers: { 'content-type': 'application/json' } });
    }
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });
  const r = await chat({ conversationId: 'fi-429-bare' });
  const mark = env.rec.rateLimits[0];
  check('client still gets 200 from the peer', r.status === 200, 'status=' + r.status);
  check('bare 429 marks the account', env.rec.rateLimits.length === 1, 'marks=' + env.rec.rateLimits.length);
  check('bare 429 cooldown is one minute, not hours', mark && mark.resetAtMs - before >= 58_000
    && mark.resetAtMs - before <= 62_000, String(cooldownMsOf(mark)) + 'ms');
  check('bare 429 still rotates to the peer', env.rec.gatewayCalls.length === 2
    && env.rec.gatewayCalls[0].account !== env.rec.gatewayCalls[1].account,
    env.rec.gatewayCalls.map((c) => c.account).join(' -> '));
});

await scenario('2b. an explicit quota 429 honours the stated reset', {}, async (env, chat) => {
  const before = Date.now();
  const resetIso = new Date(before + 3 * 3600_000).toISOString();
  env.setResponder(async ({ account }) => {
    if (account && account.id === 'acct-a') {
      return new Response(JSON.stringify({
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'Individual quota reached. Please upgrade your subscription to increase your limits.',
          details: [{ metadata: { quotaResetTimeStamp: resetIso } }]
        }
      }), { status: 429, headers: { 'content-type': 'application/json' } });
    }
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });
  const r = await chat({ conversationId: 'fi-429-quota' });
  const mark = env.rec.rateLimits[0];
  check('client recovers on the peer', r.status === 200, 'status=' + r.status);
  check('quota 429 benches the account until the stated reset',
    mark && Math.abs(mark.resetAtMs - Date.parse(resetIso)) < 2_000,
    mark ? new Date(mark.resetAtMs).toISOString() : '-');
});

await scenario('2c. a capacity 429 with an absurd retry-after is capped', {}, async (env, chat) => {
  const before = Date.now();
  env.setResponder(async ({ account }) => {
    if (account && account.id === 'acct-a') {
      return new Response(JSON.stringify({
        error: { code: 429, message: 'MODEL_CAPACITY_EXHAUSTED: server overloaded', status: 'RESOURCE_EXHAUSTED' }
      }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '3600' } });
    }
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });
  const r = await chat({ conversationId: 'fi-429-capacity' });
  const mark = env.rec.rateLimits[0];
  const delta = mark ? mark.resetAtMs - before : null;
  check('client recovers on the peer', r.status === 200, 'status=' + r.status);
  check('capacity cooldown is capped at two minutes',
    Number.isFinite(delta) && delta > 0 && delta <= 123_000, String(delta) + 'ms (header said 1h)');
  check('capacity 429 does not treat the account as spent quota',
    Number.isFinite(delta) && delta < 3_600_000, 'not an hour');
});

await scenario('3. 403 TOS_VIOLATION records the account verdict', {}, async (env, chat) => {
  env.setResponder(async ({ account }) => {
    if (account && account.id === 'acct-a') {
      return new Response(JSON.stringify({
        error: { code: 403, status: 'PERMISSION_DENIED', message: 'The caller does not have permission', details: [{ reason: 'TOS_VIOLATION' }] }
      }), { status: 403, headers: { 'content-type': 'application/json' } });
    }
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });
  const r = await chat({ conversationId: 'fi-tos' });
  const probes = env.rec.probes;
  check('client still gets 200 from the peer', r.status === 200, 'status=' + r.status);
  check('probe recorded for the banned account', probes.length === 1 && probes[0].account === 'acct-a',
    probes.map((p) => p.account + '/' + p.reason).join(', ') || '-');
  check('probe reason is TOS_VIOLATION', probes[0] && probes[0].reason === 'TOS_VIOLATION', probes[0] ? String(probes[0].reason) : '-');
  check('probe carries the 403 status', probes[0] && probes[0].http === 403, probes[0] ? String(probes[0].http) : '-');
  check('TOS is not treated as a rate limit', env.rec.rateLimits.length === 0, 'marks=' + env.rec.rateLimits.length);
});

await scenario('4. 403 VALIDATION_REQUIRED records the verification URL', {}, async (env, chat) => {
  const url = 'https://accounts.google.com/v3/signin/continue?plt=x';
  env.setResponder(async ({ account }) => {
    if (account && account.id === 'acct-a') {
      return new Response(JSON.stringify({
        // extractVerificationUrl() reads metadata.validation_url specifically, and falls
        // back to links[].url containing accounts.google.com. The first fixture used
        // metadata.url, which the production parser never looks at.
        error: { code: 403, status: 'PERMISSION_DENIED', message: 'VALIDATION_REQUIRED', details: [{ reason: 'VALIDATION_REQUIRED', metadata: { validation_url: url } }] }
      }), { status: 403, headers: { 'content-type': 'application/json' } });
    }
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });
  const r = await chat({ conversationId: 'fi-verify' });
  const verifs = env.rec.verifications;
  check('client still gets 200 from the peer', r.status === 200, 'status=' + r.status);
  check('markVerificationRequired called once', verifs.length === 1, 'calls=' + verifs.length);
  check('the account is the one that demanded verification', verifs[0] && verifs[0].account === 'acct-a',
    verifs[0] ? verifs[0].account : '-');
  check('the verification URL was extracted', Boolean(verifs[0] && String(verifs[0].url || '').includes('accounts.google.com')),
    verifs[0] ? String(verifs[0].url) : '-');
});

await scenario('5a. fast error (before the early-commit threshold) stays honest', {}, async (env, chat) => {
  env.setResponder(async () => {
    await sleep(900);
    return new Response('No capacity available for model ' + MODEL, { status: 503 });
  });
  const r = await chat({ conversationId: 'fi-fast-err' });
  check('client sees the real 503', r.status === 503, 'status=' + r.status);
  check('headers arrived only when the answer did', r.headersMs >= 1500,
    'headers=' + r.headersMs + 'ms total=' + r.totalMs + 'ms');
  check('body is the upstream error text', /capacity|unavailable|503/i.test(r.body), JSON.stringify(r.body.slice(0, 70)));
});

await scenario('5b. late error (after an early commit) is masked as 200', { earlyHeadersMs: 300 }, async (env, chat) => {
  console.log('  note: threshold scaled to 300ms so the test runs in seconds; production is 10000ms and the timer is the same.');
  env.setResponder(async () => {
    await sleep(1200);
    return new Response('No capacity available for model ' + MODEL, { status: 503 });
  });
  const r = await chat({ conversationId: 'fi-late-err' });
  const masked = r.status === 200 && !r.body.includes('OK');
  check('status line was already committed as 200', r.status === 200, 'status=' + r.status);
  check('headers left well before the error', r.headersMs < 1000, 'headers=' + r.headersMs + 'ms total=' + r.totalMs + 'ms');
  check('the failure is only visible inside the SSE body', /"error"/.test(r.body) && !r.body.includes('OK'),
    JSON.stringify(r.body.slice(0, 100)));
  check('this confirms the masking window is real', masked, masked ? 'masked' : 'not masked');
  check('both accounts were tried before giving up', env.rec.gatewayCalls.length === 2, 'calls=' + env.rec.gatewayCalls.length);
});

await scenario('6. two turns on one conversation never overlap upstream', {}, async (env, chat) => {
  env.setResponder(async () => {
    await sleep(900);
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });
  const conv = 'fi-serial-' + Date.now().toString(36);
  const [a, b] = await Promise.all([
    chat({ conversationId: conv }),
    chat({ conversationId: conv })
  ]);
  const calls = env.rec.gatewayCalls.slice().sort((x, y) => x.at - y.at);
  check('both turns returned 200', a.status === 200 && b.status === 200, a.status + '/' + b.status);
  check('two upstream calls were made', calls.length === 2, 'calls=' + calls.length);
  check('both calls went to the same account (affinity)', calls.length === 2 && calls[0].account === calls[1].account,
    calls.map((c) => c.account).join(' -> '));
  check('the upstream windows did not overlap', calls.length === 2 && calls[1].at >= calls[0].doneAt,
    calls.length === 2 ? 'gap=' + (calls[1].at - calls[0].doneAt) + 'ms' : '-');
});

await scenario('7. the slot is free again after a failed turn', {}, async (env, chat) => {
  let failA = true;
  env.setResponder(async ({ account }) => {
    if (failA && account && account.id === 'acct-a') {
      return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', details: [{ reason: 'TOS_VIOLATION' }] } }), {
        status: 403,
        headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(sseOk('OK'), { status: 200, headers: SSE_HEADERS });
  });

  const sample = async (tag) => {
    const r = await chat({ conversationId: 'fi-lease-' + tag + '-' + Math.random().toString(36).slice(2, 7) });
    const call = env.rec.gatewayCalls[env.rec.gatewayCalls.length - 1];
    return { status: r.status, lagMs: call ? call.at - r.startedAt : null, account: call ? call.account : null };
  };
  const median = (xs) => {
    const v = xs.filter((x) => typeof x === 'number').sort((p, q) => p - q);
    return v.length ? v[Math.floor(v.length / 2)] : null;
  };

  const baseline = [await sample('base0'), await sample('base1')];
  failA = true;
  const failed = await chat({ conversationId: 'fi-lease-fail' });
  failA = false;
  const after = [await sample('after0'), await sample('after1')];

  const baseLag = median(baseline.map((s) => s.lagMs));
  const afterLag = median(after.map((s) => s.lagMs));
  console.log('  baseline lag (jitter only) : ' + baseline.map((s) => s.lagMs + 'ms/' + s.account).join(', '));
  console.log('  lag after the failed turn  : ' + after.map((s) => s.lagMs + 'ms/' + s.account).join(', '));

  check('the failing turn still produced an answer', failed.status === 200, 'status=' + failed.status);
  check('post-failure turns are served again', after.every((s) => s.status === 200),
    after.map((s) => s.status).join('/'));
  check('post-failure turns land on the freed account', after.every((s) => s.account === 'acct-a'),
    after.map((s) => s.account).join('/'));
  check('no slot wait beyond ordinary jitter (limit 1200ms)', typeof afterLag === 'number' && afterLag < 1200,
    'baseline=' + baseLag + 'ms after=' + afterLag + 'ms');
});

// The two scenarios below are the point of the EWMA gate: the same late 503, the
// same threshold, only the account's measured latency differs.
const LATE_503_FIXTURE = [
  {
    // The upstream call itself is delayed by the request jitter (200-800ms) before
    // the scripted 1200ms sleep, so a "fast" window of 1500ms could fire before the
    // 503 ever arrived. 3000ms sits clear of jitter + sleep (max ~2000ms) and still
    // proves the gate: the slow account below uses the 300ms base window instead.
    earlyHeadersMs: 300,
    earlyHeadersFastMs: 3000,
    fastAccountEwmaMs: 3000
  },
  async (env, chat) => {
    env.setResponder(async () => {
      await sleep(1200);
      return new Response('No capacity available for model ' + MODEL, { status: 503 });
    });
  }
];

await scenario('5c. fast account holds out, so a late 503 keeps its real status', {
  accounts: [{ id: 'acct-fast', email: 'fast@fixture.invalid', projectId: 'proj-fast', refreshToken: 'fixture-refresh-fast', latencyEwmaMs: 800 }],
  earlyHeadersMs: LATE_503_FIXTURE[0].earlyHeadersMs,
  earlyHeadersFastMs: LATE_503_FIXTURE[0].earlyHeadersFastMs,
  fastAccountEwmaMs: LATE_503_FIXTURE[0].fastAccountEwmaMs
}, async (env, chat) => {
  await LATE_503_FIXTURE[1](env, chat);
  const r = await chat({ conversationId: 'fi-gate-fast' });
  check('client sees the real 503', r.status === 503, 'status=' + r.status);
  check('headers waited for the answer', r.headersMs >= 1100, 'headers=' + r.headersMs + 'ms');
  check('no 200 was committed early', !/: keepalive/.test(r.body), JSON.stringify(r.body.slice(0, 60)));
  check('only one account was tried', env.rec.gatewayCalls.length === 1, 'calls=' + env.rec.gatewayCalls.length);
});

await scenario('5d. slow account still commits 200 early (same late 503)', {
  accounts: [{ id: 'acct-slow', email: 'slow@fixture.invalid', projectId: 'proj-slow', refreshToken: 'fixture-refresh-slow', latencyEwmaMs: 20000 }],
  earlyHeadersMs: LATE_503_FIXTURE[0].earlyHeadersMs,
  earlyHeadersFastMs: LATE_503_FIXTURE[0].earlyHeadersFastMs,
  fastAccountEwmaMs: LATE_503_FIXTURE[0].fastAccountEwmaMs
}, async (env, chat) => {
  await LATE_503_FIXTURE[1](env, chat);
  const r = await chat({ conversationId: 'fi-gate-slow' });
  check('status was committed as 200 before the error', r.status === 200, 'status=' + r.status);
  check('headers left before the answer', r.headersMs < 900, 'headers=' + r.headersMs + 'ms total=' + r.totalMs + 'ms');
  check('the failure is only inside the body', /"error"/.test(r.body) && !r.body.includes('OK'), JSON.stringify(r.body.slice(0, 100)));
});

/* ---------------------------------------------------------------- summary */

console.log('');
console.log('=== SUMMARY ===');
const passed = RESULTS.filter((r) => r.pass).length;
for (const r of RESULTS) console.log('  ' + (r.pass ? 'PASS' : 'FAIL') + '  ' + r.name + (r.pass ? '' : '  | ' + r.detail));
console.log('');
console.log('  passed: ' + passed + '/' + RESULTS.length);
console.log('  upstream calls made: ' + 'scripted only (no Google, no vault)' );
process.exitCode = passed === RESULTS.length ? 0 : 1;
