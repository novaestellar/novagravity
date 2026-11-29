import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeActivity, countUpstreamCalls } from '../src/data/activity.mjs';

const entry = (overrides = {}) => ({
  at: '2026-11-29T10:00:00.000Z',
  kind: '9router-chat',
  model: 'gemini-test',
  account: 'one@example.test',
  ok: true,
  status: 200,
  ms: 100,
  ...overrides
});

test('the upstream call count is one plus the recorded retries', () => {
  assert.equal(countUpstreamCalls(entry()), 1);
  assert.equal(countUpstreamCalls(entry({ upstreamTrace: { retries: [] } })), 1);
  assert.equal(countUpstreamCalls(entry({ upstreamTrace: { retries: [{}, {}, {}] } })), 4);
});

test('the summary counts how many upstream calls each account made', () => {
  // A rotation turns one client request into several upstream calls, spread
  // over different accounts. The per-account count is what shows the real
  // cost, and the per-request count alone hides it.
  const summary = summarizeActivity([
    entry({ account: 'one@example.test' }),
    entry({ account: 'one@example.test', upstreamTrace: { retries: [{}] } }),
    entry({ account: 'two@example.test' })
  ]);

  const byAccount = Object.fromEntries(summary.byAccount.map((row) => [row.account, row]));
  assert.equal(byAccount['one@example.test'].requests, 2);
  assert.equal(byAccount['one@example.test'].upstreamCalls, 3);
  assert.equal(byAccount['two@example.test'].requests, 1);
  assert.equal(byAccount['two@example.test'].upstreamCalls, 1);
});

test('the summary reports the account count and the rotation count', () => {
  const summary = summarizeActivity([
    entry({ account: 'one@example.test' }),
    entry({ account: 'two@example.test', upstreamTrace: { retries: [{}, {}] } })
  ]);

  assert.equal(summary.accountCount, 2);
  assert.equal(summary.rotatedRequests, 1, 'one request needed a rotation');
  assert.equal(summary.upstreamCalls, 4, 'two client requests became four upstream calls');
});

test('the busiest account is reported so a hot account is visible', () => {
  const summary = summarizeActivity([
    entry({ account: 'one@example.test' }),
    entry({ account: 'one@example.test' }),
    entry({ account: 'one@example.test' }),
    entry({ account: 'two@example.test' })
  ]);

  assert.equal(summary.busiestAccount, 'one@example.test');
  assert.equal(summary.busiestAccountUpstreamCalls, 3);
});

test('entries without an account are ignored rather than counted as one', () => {
  const summary = summarizeActivity([
    entry({ account: null }),
    entry({ account: 'one@example.test' })
  ]);

  assert.equal(summary.accountCount, 1);
  assert.equal(summary.byAccount.length, 1);
});

test('the summary still reports the existing fields', () => {
  const summary = summarizeActivity([
    entry({ kind: '9router-chat' }),
    entry({ kind: 'chat', ok: false, status: 403 })
  ]);

  assert.equal(summary.total, 2);
  assert.equal(summary.ok, 1);
  assert.equal(summary.fail, 1);
});
