import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BASE = process.env.NOVAGRAVITY_BASE || 'http://127.0.0.1:7155';
const OUTDIR = path.join(process.env.TEMP || os.tmpdir(), 'opencode', 'novagravity-baselines');
fs.mkdirSync(OUTDIR, { recursive: true });

const MODEL = process.argv[2] || 'gemini-3.8-flash-medium';
const LABEL = process.argv[3] || 'baseline';
const ant = await import(new URL('../src/data/antigravity.mjs', import.meta.url).href);
const FIXED_NOW = Date.UTC(2026, 10, 14, 12, 0, 0);

function sseFrames(raw) {
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim();
    if (!s.startsWith('data:')) continue;
    const p = s.slice(5).trim();
    if (!p || p === '[DONE]') continue;
    try { out.push(JSON.parse(p)); } catch { /* ignore keepalive noise */ }
  }
  return out;
}

function toolDeltas(frames) {
  const byIndex = new Map();
  for (const j of frames) {
    const deltas = j.choices?.[0]?.delta?.tool_calls;
    if (!Array.isArray(deltas)) continue;
    for (const d of deltas) {
      const idx = d.index ?? byIndex.size;
      const cur = byIndex.get(idx) || { name: '', args: '' };
      if (d.function?.name) cur.name += d.function.name;
      if (d.function?.arguments) cur.args += d.function.arguments;
      byIndex.set(idx, cur);
    }
  }
  return [...byIndex.values()].map((v) => ({ name: v.name, argsLen: v.args.length }));
}

function sseSignals(raw) {
  const frames = sseFrames(raw);
  const text = [];
  const reasoning = [];
  let finish = null;
  let usage = null;
  let error = null;
  for (const j of frames) {
    if (j.error) { error = j.error; continue; }
    const ch = j.choices?.[0];
    if (ch) {
      const d = ch.delta || {};
      if (typeof d.content === 'string' && d.content) text.push(d.content);
      if (typeof d.reasoning_content === 'string' && d.reasoning_content) reasoning.push(d.reasoning_content);
      if (ch.finish_reason) finish = ch.finish_reason;
    }
    if (j.usage) usage = j.usage;
  }
  return {
    text: text.join(''),
    textLen: text.join('').length,
    reasoningLen: reasoning.join('').length,
    toolCalls: toolDeltas(frames),
    finish,
    usage,
    frames: frames.length,
    error
  };
}

function jsonSignals(raw) {
  let j = null;
  try { j = JSON.parse(raw); } catch { j = null; }
  const msg = j?.choices?.[0]?.message || {};
  const content = typeof msg.content === 'string' ? msg.content : '';
  return {
    text: content,
    textLen: content.length,
    reasoningLen: 0,
    toolCalls: Array.isArray(msg.tool_calls)
      ? msg.tool_calls.map((t) => ({ name: t?.function?.name || '', argsLen: String(t?.function?.arguments || '').length }))
      : [],
    finish: j?.choices?.[0]?.finish_reason || null,
    usage: j?.usage || null,
    frames: 1,
    error: j?.error || null
  };
}

async function runOne(name, body, timeoutMs = 150000) {
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let res = null;
  let raw = '';
  let headersMs = null;
  let failure = null;
  try {
    res = await fetch(BASE + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ac.signal
    });
    headersMs = Date.now() - t0;
    raw = await res.text();
  } catch (e) {
    failure = String((e && e.message) || e).slice(0, 240);
  } finally {
    clearTimeout(timer);
  }
  const totalMs = Date.now() - t0;
  if (failure) return { name, ok: false, failure, totalMs };
  const sig = body.stream ? sseSignals(raw) : jsonSignals(raw);
  return {
    name,
    ok: res.status === 200 && !sig.error,
    status: res.status,
    headersMs,
    totalMs,
    rawBytes: raw.length,
    ...sig,
    rawSnippet: sig.error ? raw.slice(0, 400) : undefined
  };
}

const TOOLS = [{
  type: 'function',
  function: {
    name: 'get_weather',
    description: 'Get current weather for a city',
    parameters: {
      type: 'object',
      properties: { city: { type: 'string' } },
      required: ['city']
    }
  }
}];

const SCENARIOS = [
  ['nonstream_simple', {
    model: MODEL, stream: false, max_tokens: 64,
    messages: [{ role: 'user', content: 'Balas satu kata: OK' }]
  }],
  ['stream_simple', {
    model: MODEL, stream: true, max_tokens: 64,
    messages: [{ role: 'user', content: 'Balas satu kata: OK' }]
  }],
  ['nonstream_tools', {
    model: MODEL, stream: false, max_tokens: 256, tools: TOOLS, tool_choice: 'auto',
    messages: [{ role: 'user', content: 'Pakai tool get_weather untuk kota Jakarta. Jangan jelaskan.' }]
  }],
  ['nonstream_multiturn', {
    model: MODEL, stream: false, max_tokens: 128,
    messages: [
      { role: 'system', content: 'Jawab singkat dalam bahasa Indonesia.' },
      { role: 'user', content: 'Sebutkan satu warna.' },
      { role: 'assistant', content: 'Biru.' },
      { role: 'user', content: 'Sebutkan satu hewan.' },
      { role: 'assistant', content: 'Kucing.' },
      { role: 'user', content: 'Sebutkan satu buah. Satu kata saja.' }
    ]
  }],
  ['stream_long_thinking', {
    model: MODEL, stream: true, max_tokens: 900,
    messages: [{ role: 'user', content: 'Jelaskan dalam 3 langkah singkat cara kerja cache. Ringkas.' }]
  }]
];

const CANNED = {
  tos: { error: { code: 403, message: 'disabled for TOS violation', status: 'PERMISSION_DENIED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'TOS_VIOLATION', metadata: { appeal_url: 'https://forms.gle/x' } }] } },
  validation: { error: { code: 403, message: 'verify your account', status: 'PERMISSION_DENIED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'VALIDATION_REQUIRED', metadata: { validation_url: 'https://accounts.google.com/v3/signin/continue?plt=x' } }] } },
  quota: { error: { code: 429, message: 'quota exceeded', status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'RATE_LIMIT_EXCEEDED', metadata: { quotaResetTimeStamp: '2026-11-14T13:00:00Z' } }] } }
};

const quotaMs = ant.parseQuotaResetMs(JSON.stringify(CANNED.quota), null, FIXED_NOW);
const deterministic = {
  tosReason: ant.extractErrorReason(CANNED.tos),
  validationReason: ant.extractErrorReason(CANNED.validation),
  plainReason: ant.extractErrorReason({ error: { code: 403, message: 'Forbidden' } }),
  validationUrl: ant.extractVerificationUrl(CANNED.validation),
  tosUrl: ant.extractVerificationUrl(CANNED.tos),
  quotaResetMs: quotaMs,
  quotaResetDeltaMin: Number.isFinite(quotaMs) ? Math.round((quotaMs - FIXED_NOW) / 60000) : null
};

const results = [];
for (const [name, body] of SCENARIOS) {
  process.stderr.write('running ' + name + ' ... ');
  const r = await runOne(name, body);
  results.push(r);
  process.stderr.write((r.ok ? 'ok' : 'FAIL') + ' ' + r.totalMs + 'ms\n');
}

const health = await fetch(BASE + '/api/health').then((r) => r.json()).catch((e) => ({ error: String(e.message) }));
const status = await fetch(BASE + '/api/status').then((r) => r.json()).catch((e) => ({ error: String(e.message) }));

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = path.join(OUTDIR, LABEL + '-' + stamp + '.json');
const doc = {
  label: LABEL,
  recordedAt: new Date().toISOString(),
  base: BASE,
  model: MODEL,
  gateway: {
    healthAvailable: health?.available ?? null,
    generatedAt: status?.generatedAt ?? null,
    quotaGroups: Array.isArray(status?.quotaGroups) ? status.quotaGroups.length : null,
    accounts: (status?.accounts || []).map((a) => ({
      email: a.email,
      blockedReason: a.blockedReason ?? null,
      lastProbe: a.lastProbe ?? null,
      healthyAt: a.healthyAt ?? null,
      latencyEwmaMs: a.latencyEwmaMs ?? null
    }))
  },
  deterministic,
  scenarios: results
};
fs.writeFileSync(file, JSON.stringify(doc, null, 2), 'utf8');

console.log('BASELINE FILE: ' + file);
console.log('');
console.log('=== DETERMINISTIC (no network, strict equality expected) ===');
console.log('  tosReason        : ' + JSON.stringify(deterministic.tosReason));
console.log('  validationReason : ' + JSON.stringify(deterministic.validationReason));
console.log('  plainReason      : ' + JSON.stringify(deterministic.plainReason));
console.log('  validationUrl    : ' + JSON.stringify(deterministic.validationUrl));
console.log('  tosUrl (null)    : ' + JSON.stringify(deterministic.tosUrl));
console.log('  quotaResetDeltaMin: ' + deterministic.quotaResetDeltaMin);
console.log('');
console.log('=== GATEWAY ===');
console.log('  generatedAt: ' + (doc.gateway.generatedAt || '-'));
console.log('  accounts   : ' + doc.gateway.accounts.map((a) => a.email + '[' + (a.lastProbe ? a.lastProbe.http : '-') + ']').join(', '));
console.log('');
console.log('=== SCENARIOS ===');
for (const r of results) {
  const tools = (r.toolCalls || []).map((t) => t.name || '?').join(',') || '-';
  console.log('  ' + r.name.padEnd(22) +
    ' | ok=' + r.ok +
    ' | status=' + (r.status ?? '-') +
    ' | headers=' + (r.headersMs ?? '-') + 'ms' +
    ' | total=' + r.totalMs + 'ms' +
    ' | finish=' + (r.finish ?? '-') +
    ' | textLen=' + (r.textLen ?? '-') +
    ' | tools=' + tools +
    ' | frames=' + (r.frames ?? '-'));
  if (r.failure) console.log('     failure: ' + r.failure);
  if (r.error) console.log('     error: ' + JSON.stringify(r.error).slice(0, 220));
  if (r.text) console.log('     text: ' + JSON.stringify(r.text.slice(0, 110)));
}
