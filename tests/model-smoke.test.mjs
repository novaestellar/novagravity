import test from 'node:test';
import assert from 'node:assert/strict';
import { classifySmokeOutcome, SMOKE_MAX_TOKENS, usableModelIds } from '../scripts/model-smoke.mjs';

const body = (message, type = 'gateway_error') => JSON.stringify({ error: { message, type } });

test('ids a client cannot address are never probed', () => {
  // `model: ""` does not select the alias entry: the converter falls back to its
  // default model, so probing it reported a healthy ok for a model that never ran.
  assert.deepEqual(
    usableModelIds(['', '   ', 'gemini-3.8-flash-medium', undefined, null, 'gpt-oss-120b-medium']),
    ['gemini-3.8-flash-medium', 'gpt-oss-120b-medium']
  );
});

test('a served answer is ok', () => {
  assert.equal(classifySmokeOutcome({ status: 200, content: 'OK', body: '' }), 'ok');
});

test('a 200 with no content is empty, not ok', () => {
  assert.equal(classifySmokeOutcome({ status: 200, content: '', body: '' }), 'empty');
});

test('the smoke request uses a budget that cannot be mistaken for a model failure', () => {
  // 24 tokens starved thinking models and reported MAX_TOKENS as a model fault.
  assert.equal(SMOKE_MAX_TOKENS, 256);
  assert.ok(SMOKE_MAX_TOKENS >= 256);
});

test('a MAX_TOKENS wrapper is reported as a budget limit, not an upstream fault', () => {
  const raw = body('Upstream returned no usable content (MAX_TOKENS)');
  assert.equal(classifySmokeOutcome({ status: 502, content: '', body: raw }), 'budget_exhausted');
});

test('no-capacity 503 stays a capacity result and is never a budget result', () => {
  const raw = body('{\n "error": {\n  "code": 503,\n  "message": "No capacity available for model gemini-2.5-pro on the server."\n }\n}');
  assert.equal(classifySmokeOutcome({ status: 503, content: '', body: raw }), 'capacity');
});

test('quota and rate-limit 429 are reported as quota', () => {
  const quota = body('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Individual quota reached. Resets in 4h58m53s."}}');
  assert.equal(classifySmokeOutcome({ status: 429, content: '', body: quota }), 'quota');
});

test('an unknown or disabled model is unavailable', () => {
  assert.equal(classifySmokeOutcome({ status: 404, content: '', body: body('model not found') }), 'unavailable');
});

test('auth failures are separated from model availability', () => {
  assert.equal(classifySmokeOutcome({ status: 403, content: '', body: body('permission denied') }), 'auth');
});

test('a transport failure is not reported as a model failure', () => {
  assert.equal(classifySmokeOutcome({ status: -1, content: '', body: 'fetch failed' }), 'transport');
});

test('an unrecognised body falls back to a generic error class', () => {
  assert.equal(classifySmokeOutcome({ status: 500, content: '', body: body('something new') }), 'error');
});

test('classification never echoes the upstream body', () => {
  const secretish = 'Bearer ya29.SECRET-TOKEN-VALUE-should-not-escape';
  const result = classifySmokeOutcome({ status: 500, content: '', body: body(secretish) });
  assert.equal(typeof result, 'string');
  assert.equal(result.includes('ya29.'), false);
});
