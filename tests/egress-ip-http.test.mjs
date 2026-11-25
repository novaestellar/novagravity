import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

// The vault path is resolved at import time from the home directory, so the
// sandbox has to exist before the route module loads.
const realHome = process.env.USERPROFILE || os.homedir();
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-egress-http-'));

process.chdir(sandbox);
process.env.USERPROFILE = sandbox;
process.env.HOME = sandbox;

await fs.mkdir(path.join(sandbox, 'src', 'data'), { recursive: true });
await fs.mkdir(path.join(sandbox, '.config', 'opencode'), { recursive: true });
await fs.writeFile(
  path.join(sandbox, '.config', 'opencode', 'antigravity-accounts.json'),
  JSON.stringify({
    version: 4,
    activeIndex: 0,
    accounts: [
      { id: 'a', email: 'a@example.invalid', refreshToken: 'rt-a', projectId: 'proj', enabled: true },
      { id: 'b', email: 'b@example.invalid', refreshToken: 'rt-b', projectId: 'proj', enabled: true }
    ]
  })
);

const { handleAction } = await import('../src/routes/actions.mjs');

const server = http.createServer((req, res) =>
  handleAction(req, res).catch((err) => {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  })
);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

test('the_egress_ip_route_measure_and_report_the_accounts', async () => {
  const response = await fetch(`${base}/api/action/egress-ip`, { method: 'POST' });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.accounts.length, 2, 'every account must be measured');
  assert.equal(Array.isArray(body.duplicates), true);
  for (const account of body.accounts) {
    assert.ok('email' in account, 'each measurement names its account');
    assert.ok('ok' in account, 'each measurement reports success or failure');
  }
});

test('the_egress_ip_route_never_returns_a_proxy_url', async () => {
  const response = await fetch(`${base}/api/action/egress-ip`, { method: 'POST' });
  const raw = await response.text();

  assert.equal(raw.includes('rt-a'), false, 'refresh tokens must not be echoed back');
  assert.equal(raw.includes('proxyUrl'), false, 'the proxy url must not be echoed back');
});

test('the_egress_ip_route_rejects_a_get_request', async () => {
  const response = await fetch(`${base}/api/action/egress-ip`);
  assert.equal(response.status, 405);
});

test.after(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
});
