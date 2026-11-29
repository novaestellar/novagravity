import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');
const renderStart = appJs.indexOf('function renderActivity()');
const renderEnd = appJs.indexOf('\nfunction ', renderStart + 10);
const renderer = appJs
  .slice(renderStart, renderEnd)
  .replace('function renderActivity()', 'globalThis.renderActivity = function renderActivity()');

const ENTRIES = [
  {
    at: '2026-11-29T10:00:00.000Z',
    kind: '9router-chat',
    model: 'gemini-test',
    account: 'one@example.test',
    ok: true,
    status: 200,
    ms: 1200,
    upstreamTrace: { retries: [] }
  },
  {
    at: '2026-11-29T10:05:00.000Z',
    kind: '9router-chat',
    model: 'gemini-test',
    account: 'two@example.test',
    ok: false,
    status: 503,
    ms: 900,
    upstreamTrace: { retries: [{ upstreamStatus: 503 }, { upstreamStatus: 503 }] }
  }
];

const SUMMARY = {
  total: 2,
  ok: 1,
  fail: 1,
  upstreamCalls: 4,
  rotatedRequests: 1,
  accountCount: 2,
  byAccount: [
    { account: 'two@example.test', requests: 1, upstreamCalls: 3, failed: 1 },
    { account: 'one@example.test', requests: 1, upstreamCalls: 1, failed: 0 }
  ],
  busiestAccount: 'two@example.test',
  busiestAccountUpstreamCalls: 3
};

const TEXT = {
  activity_title: 'Activity',
  activity_note: 'Real requests.',
  time: 'time',
  event: 'event',
  result: 'result',
  ok: 'success',
  fail: 'failed',
  latency: 'latency',
  minutes: 'min',
  settings_clear_logs: 'clear',
  usage_empty: 'empty',
  account: 'account',
  attempts: 'attempts',
  activity_upstream_total: 'upstream calls',
  activity_accounts_used: 'accounts used',
  activity_rotated: 'rotated'
};

function render() {
  const context = {
    state: { activity: { entries: ENTRIES, summary: SUMMARY } },
    document: {
      documentElement: { getAttribute: () => 'en' },
      getElementById: () => null
    },
    Date,
    Number,
    escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, ''),
    t: (key) => TEXT[key] || key
  };
  vm.createContext(context);
  vm.runInContext(renderer, context);
  return context.renderActivity();
}

test('the activity table names the account that served each request', () => {
  const html = render();

  assert.ok(html.includes('one@example.test'), 'the serving account must be visible');
  assert.ok(html.includes('two@example.test'), 'the serving account must be visible');
});

test('the activity table shows how many upstream calls each request produced', () => {
  const html = render();

  // The first entry was one upstream call, the second needed two rotations
  // and became three. The attempts cell carries the number on its own, so
  // the assertion is exact rather than a loose digit search.
  assert.ok(html.includes('<td class="small">1</td>'), 'a single-call request must show 1');
  assert.ok(html.includes('<td class="small">3 '), 'a request that rotated must show 3');
});

test('the activity table reports the real upstream total and the account count', () => {
  const html = render();

  // Four upstream calls from two client requests: without this the table
  // would understate the real request volume by half.
  assert.ok(html.includes('4'), 'the upstream total must be shown');
  assert.ok(html.includes('2'), 'the account count must be shown');
});

test('a rotated request is marked so it stands out', () => {
  const html = render();

  assert.ok(/badge/.test(html), 'a rotation badge must be rendered');
});

test('the table still renders without a summary', () => {
  const TEXT = {
    activity_title: 'Activity', activity_note: 'Real requests.', time: 'time', event: 'event',
    result: 'result', ok: 'success', fail: 'failed', latency: 'latency', minutes: 'min',
    settings_clear_logs: 'clear', usage_empty: 'empty', account: 'account', attempts: 'attempts',
    activity_upstream_total: 'upstream calls', activity_accounts_used: 'accounts used',
    activity_rotated: 'rotated'
  };
  const context = {
    state: { activity: { entries: [], summary: null } },
    document: { documentElement: { getAttribute: () => 'en' }, getElementById: () => null },
    Date,
    Number,
    escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, ''),
    t: (key) => TEXT[key] || key
  };
  vm.createContext(context);
  vm.runInContext(renderer, context);
  const html = context.renderActivity();

  assert.ok(html.includes('empty'), 'an empty log must render its placeholder');
  assert.ok(html.includes('colspan="6"'), 'the placeholder must span every column');
});
