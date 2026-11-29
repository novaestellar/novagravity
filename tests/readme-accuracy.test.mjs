import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const routeSources = [
  'src/routes/actions.mjs',
  'src/routes/openai.mjs',
  'src/http/app.mjs'
].map((file) => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');

test('the README carries no corrupted character', () => {
  assert.ok(!readme.includes('�'), 'a replacement character was left in the README');
});

test('the README has no byte order mark', () => {
  assert.notEqual(readme.charCodeAt(0), 0xFEFF);
});

test('the README states the real test count', () => {
  // The count drifts every time a test is added, so it is asserted against
  // the suite rather than hard-coded on both sides.
  const testFiles = fs.readdirSync(path.join(root, 'tests'))
    .filter((name) => name.endsWith('.test.mjs'));
  assert.ok(testFiles.length > 0, 'the test directory must not be empty');

  const claimed = /`(\d+) tests, \d+ pass, 0 fail`/.exec(readme);
  assert.ok(claimed, 'the README must quote the expected test output');

  // Count the test cases the runner would report, by counting the top-level
  // test declarations. A `test()` inside a loop over two variants registers
  // twice, so the declared count is a floor, not the exact number.
  const source = testFiles
    .map((name) => fs.readFileSync(path.join(root, 'tests', name), 'utf8'))
    .join('\n');
  const declared = (source.match(/^\s*test\(/gm) || []).length;

  assert.ok(
    Number(claimed[1]) >= declared,
    `the README claims ${claimed[1]} tests but the suite declares at least ${declared} test calls`
  );
  assert.ok(!/433/.test(readme), 'the README still quotes the old test count');
});

test('every endpoint the README lists is actually routed', () => {
  const endpoints = [
    '/api/health',
    '/api/status',
    '/api/action/verify-status',
    '/api/action/oauth-start',
    '/api/action/exchange-code',
    '/api/action/refresh-models',
    '/api/action/refresh-rate-limits',
    '/api/action/chat',
    '/api/action/activity',
    '/api/action/settings',
    '/api/action/set-active-account',
    '/api/action/egress-ip',
    '/api/action/user-agent',
    '/api/action/user-agent/refresh',
    '/api/action/proxy-health',
    '/api/action/9router-inject',
    '/api/action/9router-remove',
    '/v1/models',
    '/v1/chat/completions'
  ];

  for (const endpoint of endpoints) {
    assert.ok(readme.includes(endpoint), `the README must document ${endpoint}`);
    assert.ok(routeSources.includes(endpoint), `${endpoint} must be routed in the code`);
  }
});

test('every module the README lists in the tree exists', () => {
  const modules = [
    'hub-version.mjs',
    'session-scope.mjs',
    'rate-guard.mjs',
    'pool-rate-guard.mjs',
    'account-rate-budget.mjs'
  ];

  for (const name of modules) {
    assert.ok(readme.includes(name), `the README must list ${name}`);
    assert.ok(fs.existsSync(path.join(root, 'src', 'data', name)), `${name} must exist`);
  }
});

test('the README documents the outbound safety mechanisms', () => {
  // Each of these exists because a real hole was found in the code. If a
  // mechanism is removed, the README must stop claiming it.
  const mechanisms = [
    ['User-Agent', 'the outbound client identity'],
    ['sessionId', 'the per-account session scope'],
    ['轮换风暴', 'the pool budget'],
    ['抖动', 'the pre-request jitter'],
    ['Playground', 'the playground route'],
    ['封禁', 'the blocked-account guard']
  ];

  for (const [needle, what] of mechanisms) {
    assert.ok(readme.includes(needle), `the README must mention ${what}`);
  }
});

test('the README documents the dashboard panels that show the real cost', () => {
  // The activity table shows the account and the attempt count, and the
  // settings panel shows the budget. If the UI stops showing them, the
  // README must stop claiming it.
  const appJs = fs.readFileSync(path.join(root, 'public', 'assets', 'app.js'), 'utf8');

  assert.ok(readme.includes('Outbound Request Budget'), 'the README must document the budget panel');
  assert.ok(readme.includes('Attempts'), 'the README must document the attempts column');
  assert.ok(readme.includes('Account'), 'the README must document the account column');

  // The UI strings the README describes must actually exist in the code.
  assert.ok(appJs.includes('settings_budget_title'), 'the budget panel must exist in the app');
  assert.ok(appJs.includes('activity_upstream_total'), 'the upstream total must exist in the app');
  assert.ok(appJs.includes('activity_rotated'), 'the rotation marker must exist in the app');
});

test('the README claims the budget can be changed, and it can', () => {
  const appJs = fs.readFileSync(path.join(root, 'public', 'assets', 'app.js'), 'utf8');

  assert.ok(readme.includes('可调整'), 'the README must say the budget is adjustable');
  assert.ok(appJs.includes('id="setBudgetPerAccount"'), 'the per-account limit must be editable');
  assert.ok(appJs.includes('id="setBudgetPool"'), 'the pool limit must be editable');

  // The backend has to accept and apply an override, or the panel would show
  // a control that does nothing.
  const budget = fs.readFileSync(path.join(root, 'src', 'data', 'account-rate-budget.mjs'), 'utf8');
  assert.ok(budget.includes('applyBudgetLimits'), 'the backend must apply a budget override');
  assert.ok(budget.includes('applyBudgetOverrides'), 'the backend must clamp an override');
});
