// Per-model smoke test for the [OI]-compatible gateway.
//
// One short request per advertised model, so a model that is genuinely broken is
// visible without a 15-model manual sweep. The budget is deliberately large: a
// 24-token probe made thinking models answer MAX_TOKENS, which looked like a
// model failure when it was the probe's fault.
//
// Usage:
//   node scripts/model-smoke.mjs                  # every model from /v1/models
//   node scripts/model-smoke.mjs gemini-3.8-flash-medium
//   NOVAGRAVITY_BASE=http://127.0.0.1:7155 node scripts/model-smoke.mjs
//
// Prints one sanitized line per model. It never prints a prompt, an access token,
// or an upstream body, so the output is safe to paste into a report.

import { pathToFileURL } from 'node:url';

export const SMOKE_MAX_TOKENS = 256;
const DEFAULT_BASE = process.env.NOVAGRAVITY_BASE || 'http://127.0.0.1:7155';
const PROMPT = 'Balas tepat satu kata: OK';

/**
 * Keep only ids a client can actually address.
 *
 * The catalog carries two alias entries whose id is the empty string. Sending
 * `model: ""` does not select them — the converter falls back to its default
 * model — so probing them reported a healthy "ok" for a model that never ran.
 */
export function usableModelIds(ids = []) {
  return ids.filter((id) => typeof id === 'string' && id.trim().length > 0);
}

/**
 * Reduce one smoke response to a single class.
 *
 * The distinction that matters is whose fault the failure is: a probe whose
 * output budget ran out, or an upstream that is out of capacity/quota. Treating
 * those as "the model is broken" is what made three healthy models look dead.
 */
export function classifySmokeOutcome({ status, content = '', body = '' } = {}) {
  const text = String(body || '');
  if (Number(status) === 200) return content ? 'ok' : 'empty';
  if (!Number.isFinite(Number(status)) || Number(status) <= 0) return 'transport';
  if (Number(status) === 401 || Number(status) === 403) return 'auth';
  if (/no usable content \(MAX_TOKENS\)/i.test(text)) return 'budget_exhausted';
  if (Number(status) === 503 || /no capacity available/i.test(text)) return 'capacity';
  if (Number(status) === 429 || /RESOURCE_EXHAUSTED|quota|rate[ _-]?limit/i.test(text)) return 'quota';
  if (Number(status) === 404 || /not found|unsupported model|unknown model/i.test(text)) return 'unavailable';
  return 'error';
}

function sanitize(value, max = 90) {
  return String(value ?? '').replace(/\s+/g, ' ').replace(/Bearer\s+\S+/gi, 'Bearer <redacted>').slice(0, max);
}

async function fetchJson(url, init) {
  const response = await fetch(url, init);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: response.status, text, json };
}

async function listModels(base) {
  const { status, json } = await fetchJson(base + '/v1/models');
  if (status !== 200 || !Array.isArray(json?.data)) {
    throw new Error(`/v1/models answered ${status}; refresh the catalog first`);
  }
  return usableModelIds(json.data.map((m) => m.id));
}

async function probe(base, model) {
  const startedAt = Date.now();
  try {
    const { status, text, json } = await fetchJson(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        max_tokens: SMOKE_MAX_TOKENS,
        messages: [{ role: 'user', content: PROMPT }]
      })
    });
    const content = json?.choices?.[0]?.message?.content || '';
    const outcome = classifySmokeOutcome({ status, content, body: text });
    return { model, status, outcome, ms: Date.now() - startedAt, detail: content ? '' : sanitize(text) };
  } catch (error) {
    return {
      model,
      status: -1,
      outcome: 'transport',
      ms: Date.now() - startedAt,
      detail: sanitize(error?.message || error)
    };
  }
}

async function main() {
  const base = DEFAULT_BASE.replace(/\/$/, '');
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const models = only.length ? only : await listModels(base);

  console.log(`model smoke: ${base}  max_tokens=${SMOKE_MAX_TOKENS}  models=${models.length}`);
  console.log('');

  const results = [];
  for (const model of models) {
    const r = await probe(base, model);
    results.push(r);
    console.log('  ' + r.outcome.padEnd(17) + String(r.status).padEnd(5) + String(r.ms + 'ms').padEnd(9) + model.padEnd(34) + r.detail);
  }

  const tally = new Map();
  for (const r of results) tally.set(r.outcome, (tally.get(r.outcome) || 0) + 1);

  console.log('');
  console.log('  summary: ' + [...tally.entries()].map(([k, n]) => `${k}=${n}`).join('  '));
  console.log('');
  console.log('  budget_exhausted / capacity / quota are upstream or probe limits, not broken models.');
  console.log('  Only "error" and repeated "empty" warrant investigating the model itself.');

  const hardFailures = results.filter((r) => r.outcome === 'error' || r.outcome === 'empty');
  process.exitCode = hardFailures.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
