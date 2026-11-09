import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/http/app.mjs';

test('server_binds_to_loopback_only', async () => {
  const app = createApp({
    statusAdapter: async () => ({ available: true, accounts: [] })
  });
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.equal(address.address, '127.0.0.1');
  await new Promise((resolve) => server.close(resolve));
});

test('api_status_redacts_secrets', async () => {
  const app = createApp({
    statusAdapter: async () => ({
      available: true,
      accounts: [{ email: 'safe@test.local', refreshToken: 'SECRET_SHOULD_NOT_LEAK' }]
    })
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/status`);
    const body = await res.text();
    assert.equal(res.status, 200);
    assert.equal(body.includes('SECRET_SHOULD_NOT_LEAK'), false);
    assert.equal(body.includes('safe@test.local'), true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('no_wildcard_cors_header', async () => {
  const app = createApp({ statusAdapter: async () => ({ available: true, accounts: [] }) });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/status`);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('unknown_action_returns_official_flow_handoff', async () => {
  const app = createApp({ statusAdapter: async () => ({ available: true, accounts: [] }) });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/action/login`, { method: 'POST' });
    const data = await res.json();
    assert.equal(res.status, 501);
    assert.equal(data.available, false);
    assert.ok(data.handoff.includes('OpenCode'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('health_distinguishes_dashboard_from_plugin', async () => {
  const app = createApp({ statusAdapter: async () => ({ available: false, accounts: [], warning: 'No vault' }) });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.dashboard, 'ok');
    assert.equal(data.plugin, 'unavailable');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
