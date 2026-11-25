import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

// The vault and settings paths are resolved at import time from the home
// directory, so the sandbox has to exist before the route module loads.
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-settings-leak-'));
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
    accounts: [{ id: 'a', email: 'a@example.invalid', refreshToken: 'rt-a', projectId: 'proj', enabled: true }]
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

test('the_settings_endpoint_never_returns_the_proxy_password', async () => {
  await fetch(`${base}/api/action/settings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      egressProxySource: 'per-account',
      egressProxyUrl: 'http://user:topsecret@proxy.example:8080'
    })
  });

  const response = await fetch(`${base}/api/action/settings`);
  const raw = await response.text();

  assert.equal(raw.includes('topsecret'), false, 'the proxy password must never leave the server');
  assert.equal(raw.includes('user:'), false, 'the proxy username must never leave the server');
  assert.ok(raw.includes('proxy.example'), 'the proxy host is fine to show');
});

test('the_settings_endpoint_still_returns_the_proxy_host', async () => {
  const response = await fetch(`${base}/api/action/settings`);
  const body = await response.json();

  assert.equal(body.egressProxyUrl, 'http://***@proxy.example:8080');
  assert.equal(body.egressProxySource, 'per-account');
});

test('the_settings_file_is_written_outside_the_repository', async () => {
  await fetch(`${base}/api/action/settings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ egressProxyUrl: 'http://127.0.0.1:8128' })
  });

  const inRepo = path.join(sandbox, 'src', 'data', 'settings.json');
  const inConfig = path.join(sandbox, '.config', 'opencode', 'novagravity-settings.json');

  const repoExists = await fs.access(inRepo).then(() => true, () => false);
  const configExists = await fs.access(inConfig).then(() => true, () => false);

  assert.equal(repoExists, false, 'the settings file must not live inside the repository');
  assert.equal(configExists, true, 'the settings file must live in the user config directory');
});

test.after(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
});
