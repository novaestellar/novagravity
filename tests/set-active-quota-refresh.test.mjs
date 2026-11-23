import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-setactive-'));
process.chdir(sandbox);
process.env.USERPROFILE = sandbox;
process.env.HOME = sandbox;
process.env.NOVAGRAVITY_ACTIVITY_FILE = path.join(sandbox, 'activity.json');

await fs.mkdir(path.join(sandbox, 'src', 'data'), { recursive: true });
await fs.mkdir(path.join(sandbox, '.config', 'opencode'), { recursive: true });
await fs.writeFile(
  path.join(sandbox, 'src', 'data', 'models-cache.json'),
  JSON.stringify({ generatedAt: '2026-11-22T00:00:00.000Z', account: 'old@example.invalid', projectId: 'proj-old', models: [] })
);
await fs.writeFile(
  path.join(sandbox, '.config', 'opencode', 'antigravity-accounts.json'),
  JSON.stringify({
    version: 4,
    activeIndex: 0,
    accounts: [
      { id: 'a', email: 'old@example.invalid', refreshToken: 'rt-a', projectId: 'proj-old', enabled: true },
      { id: 'b', email: 'new@example.invalid', refreshToken: 'rt-b', projectId: 'proj-new', enabled: true }
    ]
  })
);

const { handleAction } = await import('../src/routes/actions.mjs');
const { configureQuotaRefresh } = await import('../src/routes/quota-refresh.mjs');
configureQuotaRefresh(async () => ({ account: 'new@example.invalid', generatedAt: '2026-11-23T00:00:00.000Z' }));

function makeRequest(body) {
  const req = new EventEmitter();
  req.url = '/api/action/set-active-account';
  req.method = 'POST';
  queueMicrotask(() => {
    req.emit('data', Buffer.from(JSON.stringify(body)));
    req.emit('end');
  });
  return req;
}

function makeResponse() {
  return {
    statusCode: null,
    headers: {},
    body: '',
    writeHead(statusCode, headers) { this.statusCode = statusCode; this.headers = headers; },
    end(body) { this.body = body || ''; }
  };
}

test('set_active_account_persists_without_refresh_when_timer_not_started', async () => {
  configureQuotaRefresh(null);
  const res = makeResponse();
  await handleAction(makeRequest({ index: 1 }), res);
  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.activeIndex, 1);
  assert.equal(payload.email, 'new@example.invalid');

  const vault = JSON.parse(await fs.readFile(path.join(sandbox, '.config', 'opencode', 'antigravity-accounts.json'), 'utf-8'));
  assert.equal(vault.activeIndex, 1, 'switch must persist');
});

