import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWeeklyQuotaSummary } from '../src/data/antigravity.mjs';

// The parser contract itself lives in tests/catalog.test.mjs. This file only
// covers the network/cache behaviour of the weekly-quota fetch.

const liveSummary = () => ({
  groups: [
    {
      displayName: 'Gemini Models',
      buckets: [
        { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.75, resetTime: '2026-11-28T09:17:12Z' },
        { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.5 }
      ]
    },
    {
      displayName: 'Claude and GPT models',
      buckets: [
        { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.9, resetTime: '2026-11-28T05:27:47Z' },
        { bucketId: '3p-5h', window: '5h', remainingFraction: 0.8 }
      ]
    }
  ]
});

test('fetchWeeklyQuotaSummary shares in-flight calls and caches successful sanitized values', async () => {
  let calls = 0;
  const request = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return new Response(JSON.stringify(liveSummary()), { status: 200 });
  };
  const same = () => fetchWeeklyQuotaSummary('synthetic-account-a', 'synthetic-project', { request });
  const results = await Promise.all([same(), same(), same(), same()]);
  assert.equal(calls, 1, 'concurrent callers share one upstream request');
  assert.ok(results.every((r) => r.gemini_weekly.remainingFraction === 0.75));
  assert.equal((await same()).third_party_weekly.remainingFraction, 0.9);
  assert.equal(calls, 1, 'successful result is cached for the short TTL');
  await fetchWeeklyQuotaSummary('synthetic-account-b', 'synthetic-project', { request });
  assert.equal(calls, 2, 'different accounts do not share quota');
});

test('fetchWeeklyQuotaSummary returns empty data and permits retry on failure', async () => {
  let calls = 0;
  const request = async () => {
    calls += 1;
    if (calls === 1) return new Response('unavailable', { status: 503 });
    return new Response(JSON.stringify(liveSummary()), { status: 200 });
  };
  const options = { request };
  assert.deepEqual(await fetchWeeklyQuotaSummary('synthetic-failure-account', 'synthetic-project', options), {});
  const recovered = await fetchWeeklyQuotaSummary('synthetic-failure-account', 'synthetic-project', options);
  assert.equal(recovered.gemini_weekly.remainingFraction, 0.75);
  assert.equal(calls, 2, 'an empty failure is not cached');
});

test('fetchWeeklyQuotaSummary never throws when the transport rejects', async () => {
  const request = async () => {
    throw new Error('network down');
  };
  assert.deepEqual(await fetchWeeklyQuotaSummary('synthetic-throw-account', 'synthetic-project', { request }), {});
});
