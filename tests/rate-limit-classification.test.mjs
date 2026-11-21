import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classify429,
  classify429Kind,
  parseExplicitQuotaResetMs,
  parseQuotaResetMs,
  COOLDOWN_429_POLICY
} from '../src/data/antigravity.mjs';

// Fixtures are the exact bodies found in src/data/activity.json (500-entry log,
// 13-16 Nov 2026). Keeping them verbatim means a future pattern change that
// would misclassify real traffic fails here instead of in production.
const BODY_GENERIC = '{\n  "error": {\n    "code": 429,\n    "message": "Resource has been exhausted (e.g. check quota).",\n    "status": "RESOURCE_EXHAUSTED"\n  }\n}\n';
const BODY_QUOTA_REAL = '{\n  "error": {\n    "code": 429,\n    "message": "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 160h29m21s.",\n    "status": "RESOURCE_EXHAUSTED",\n    "det';

const NOW = 1_700_000_000_000;

/* --------------------------------------------------- live bodies, no drift */

test('the generic RESOURCE_EXHAUSTED body stays a 60s rate limit', () => {
  const v = classify429(BODY_GENERIC, null, NOW);
  assert.equal(v.kind, 'rate_limit');
  assert.equal(v.cooldownMs, 60_000);
  assert.equal(v.resetAtMs, NOW + 60_000);
  assert.equal(v.explicitResetMs, null);
  assert.equal(v.clamped, false);
});

test('"check quota" in the generic body must NOT read as spent quota', () => {
  // The old warning was that a blanket "quota" match would bench accounts for
  // hours on the everyday throttle. Assert the narrow patterns hold that line.
  assert.equal(classify429Kind(BODY_GENERIC), 'rate_limit');
  assert.notEqual(classify429Kind(BODY_GENERIC), 'quota_exhausted');
});

test('the real individual-quota body keeps its stated 160h reset', () => {
  const v = classify429(BODY_QUOTA_REAL, null, NOW);
  assert.equal(v.kind, 'quota_exhausted');
  // 160h29m21s = 577_761_000 ms, still under the 7-day quota ceiling.
  assert.equal(v.cooldownMs, 577_761_000);
  assert.equal(v.clamped, false);
});

test('parseQuotaResetMs is unchanged for callers that relied on the 60s default', () => {
  // scripts/regression-baseline.mjs compares this value across runs.
  assert.equal(parseQuotaResetMs(BODY_GENERIC, null, NOW), NOW + 60_000);
  assert.equal(parseQuotaResetMs('', null, NOW), NOW + 60_000);
  const iso = '2026-11-14T13:00:00Z';
  assert.equal(parseQuotaResetMs(`"quotaResetTimeStamp": "${iso}"`, null, NOW), Date.parse(iso));
});

/* ------------------------------------------------------ kind discrimination */

test('capacity shapes are recognised as capacity', () => {
  for (const text of [
    'MODEL_CAPACITY_EXHAUSTED: server overloaded',
    'The model is experiencing high traffic right now',
    '{"error":{"code":429,"message":"model overloaded"}}'
  ]) {
    assert.equal(classify429Kind(text), 'capacity', text);
  }
});

test('explicit quota shapes are recognised as quota_exhausted', () => {
  for (const text of [
    'QUOTA_EXHAUSTED: daily quota exceeded',
    'You have exceeded your current quota',
    'Your AI credit balance is too low to continue',
    'quota will reset at midnight',
    'Daily limit reached for this model'
  ]) {
    assert.equal(classify429Kind(text), 'quota_exhausted', text);
  }
});

test('an unrecognised 429 is unknown, not a guessed verdict', () => {
  assert.equal(classify429Kind(''), 'unknown');
  assert.equal(classify429Kind('   '), 'unknown');
  assert.equal(classify429Kind('something new Google invented'), 'unknown');
  const v = classify429('something new Google invented', null, NOW);
  assert.equal(v.kind, 'unknown');
  assert.equal(v.cooldownMs, COOLDOWN_429_POLICY.unknown.fallbackMs);
});

/* -------------------------------------------------------- marker + ceiling */

test('a capacity 429 with a long retry-after is clamped, not honoured', () => {
  // This is the pool-burn guard: capacity recovers in seconds, so a mislabelled
  // hour must not remove a healthy account for an hour.
  const v = classify429('MODEL_CAPACITY_EXHAUSTED: overloaded', '3600', NOW);
  assert.equal(v.kind, 'capacity');
  assert.equal(v.explicitResetMs, NOW + 3_600_000);
  assert.equal(v.cooldownMs, COOLDOWN_429_POLICY.capacity.ceilingMs);
  assert.equal(v.clamped, true);
});

test('a short capacity retry-after is honoured as-is', () => {
  const v = classify429('model overloaded', '20', NOW);
  assert.equal(v.kind, 'capacity');
  assert.equal(v.cooldownMs, 20_000);
  assert.equal(v.clamped, false);
});

test('a quota marker is trusted end to end', () => {
  const iso = new Date(NOW + 3 * 3_600_000).toISOString();
  const v = classify429(`QUOTA_EXHAUSTED "quotaResetTimeStamp": "${iso}"`, null, NOW);
  assert.equal(v.kind, 'quota_exhausted');
  assert.equal(v.resetAtMs, Date.parse(iso));
  assert.equal(v.clamped, false);
});

test('google.rpc.RetryInfo retryDelay is parsed', () => {
  const body = JSON.stringify({
    error: {
      code: 429,
      status: 'RESOURCE_EXHAUSTED',
      details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '120s' }]
    }
  });
  assert.equal(parseExplicitQuotaResetMs(body, null, NOW), NOW + 120_000);
  const v = classify429(body, null, NOW);
  assert.equal(v.kind, 'rate_limit');
  assert.equal(v.cooldownMs, 120_000);
});

test('"reset after 1h5m" text form is parsed', () => {
  assert.equal(parseExplicitQuotaResetMs('please reset after 1h5m', null, NOW), NOW + 3_900_000);
});

test('a retry-after date in the past falls back to the policy default', () => {
  const past = new Date(NOW - 60_000).toUTCString();
  const v = classify429('Resource has been exhausted', past, NOW);
  assert.equal(v.explicitResetMs, null);
  assert.equal(v.cooldownMs, 60_000);
});

/* ------------------------------------------------------------- invariants */

test('every verdict is future-dated and within its policy ceiling', () => {
  const bodies = [BODY_GENERIC, BODY_QUOTA_REAL, 'model overloaded', 'unknown thing', ''];
  const headers = [null, '0', '30', '3600', new Date(NOW + 10 * 3_600_000).toUTCString()];
  for (const body of bodies) {
    for (const header of headers) {
      const v = classify429(body, header, NOW);
      const policy = COOLDOWN_429_POLICY[v.kind];
      assert.ok(v.cooldownMs > 0, `${v.kind}/${header} must be positive`);
      assert.ok(v.resetAtMs > NOW, `${v.kind}/${header} must be in the future`);
      assert.ok(
        v.cooldownMs <= policy.ceilingMs,
        `${v.kind}/${header} ${v.cooldownMs} exceeds ceiling ${policy.ceilingMs}`
      );
    }
  }
});

test('classification is pure: repeated calls agree', () => {
  const a = classify429(BODY_GENERIC, null, NOW);
  const b = classify429(BODY_GENERIC, null, NOW);
  assert.deepEqual(a, b);
});
