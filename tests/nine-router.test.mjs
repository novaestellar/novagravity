import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

/**
 * A stub of the 9Router CLI API. injectNineRouter/removeNineRouter/testNineRouterRoute
 * are the only places the dashboard writes to a second service, so they are the
 * riskiest handlers to leave unproven. The module reads its base URL from the
 * environment, which lets this test drive the real handlers against a throwaway
 * server instead of the operator's live 9Router.
 */
const stub = {
  nodes: [],
  connections: [],
  requests: [],
  chatAuth: null,
  chatBody: null
};

let nodeSeq = 0;
let connSeq = 0;

const readBody = (req) =>
  new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        resolve({});
      }
    });
  });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  stub.requests.push({ method: req.method, path: url.pathname });

  if (url.pathname === '/api/provider-nodes' && req.method === 'GET') {
    return send(200, { nodes: stub.nodes });
  }
  if (url.pathname === '/api/provider-nodes' && req.method === 'POST') {
    const body = await readBody(req);
    const node = { id: `node-stub-${++nodeSeq}`, ...body };
    stub.nodes.push(node);
    return send(200, { id: node.id, node });
  }
  if (url.pathname.startsWith('/api/provider-nodes/') && req.method === 'DELETE') {
    const id = url.pathname.split('/').pop();
    stub.nodes = stub.nodes.filter((n) => n.id !== id);
    return send(200, { ok: true });
  }
  if (url.pathname === '/api/providers' && req.method === 'GET') {
    return send(200, stub.connections);
  }
  if (url.pathname === '/api/providers' && req.method === 'POST') {
    const body = await readBody(req);
    const connection = { id: `conn-stub-${++connSeq}`, ...body };
    stub.connections.push(connection);
    return send(200, connection);
  }
  if (url.pathname.startsWith('/api/providers/') && req.method === 'DELETE') {
    const id = url.pathname.split('/').pop();
    stub.connections = stub.connections.filter((c) => c.id !== id);
    return send(200, { ok: true });
  }
  if (url.pathname === '/api/keys' && req.method === 'GET') {
    return send(200, { keys: [{ key: 'sk-stub-active', isActive: true }] });
  }
  if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
    stub.chatAuth = req.headers.authorization || null;
    stub.chatBody = await readBody(req);
    return send(200, { choices: [{ message: { content: '9Router test successful' } }] });
  }
  return send(404, { error: 'not found' });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// nine-router.mjs derives its CLI token from %APPDATA%\9router while resolving
// the base URL at import time, so both must exist before the module loads.
const appData = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-9r-'));
await fs.mkdir(path.join(appData, '9router', 'auth'), { recursive: true });
await fs.writeFile(path.join(appData, '9router', 'machine-id'), 'machine-stub\n');
await fs.writeFile(path.join(appData, '9router', 'auth', 'cli-secret'), 'secret-stub\n');
process.env.APPDATA = appData;
process.env.NOVAGRAVITY_9ROUTER_BASE = base;

const { getNineRouterStatus, injectNineRouter, removeNineRouter, testNineRouterRoute } = await import(
  '../src/data/nine-router.mjs'
);

test.after(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
});

test('status_reports_not_injected_when_9router_knows_nothing', async () => {
  const status = await getNineRouterStatus();

  assert.equal(status.available, true);
  assert.equal(status.injected, false);
  assert.equal(status.prefix, 'grav');
});

test('inject_creates_the_node_and_the_connection_then_reports_injected', async () => {
  stub.requests = [];
  const status = await injectNineRouter();

  assert.equal(status.injected, true);
  assert.equal(status.node.name, 'novagravity');
  assert.equal(status.node.prefix, 'grav');
  assert.equal(status.connection.provider, status.node.id);
  assert.equal(stub.nodes.length, 1);
  assert.equal(stub.connections.length, 1);
  assert.deepEqual(
    stub.requests.map((r) => `${r.method} ${r.path}`),
    ['GET /api/provider-nodes', 'POST /api/provider-nodes', 'POST /api/providers', 'GET /api/provider-nodes', 'GET /api/providers']
  );
});

test('inject_is_idempotent_when_already_registered', async () => {
  stub.requests = [];
  const status = await injectNineRouter();

  assert.equal(status.injected, true);
  assert.equal(stub.nodes.length, 1);
  assert.equal(stub.connections.length, 1);
  assert.equal(
    stub.requests.some((r) => r.method === 'POST'),
    false
  );
});

test('route_test_sends_the_active_api_key_and_the_grav_model', async () => {
  const result = await testNineRouterRoute();

  assert.equal(result.status, 200);
  assert.equal(result.ok, true);
  assert.equal(stub.chatAuth, 'Bearer sk-stub-active');
  assert.equal(stub.chatBody.model, 'grav/gemini-3.8-flash-high');
});

test('remove_deletes_the_connection_and_the_node', async () => {
  stub.requests = [];
  const status = await removeNineRouter();

  assert.equal(status.injected, false);
  assert.equal(stub.nodes.length, 0);
  assert.equal(stub.connections.length, 0);
  assert.ok(stub.requests.some((r) => r.method === 'DELETE' && r.path.startsWith('/api/providers/')));
  assert.ok(stub.requests.some((r) => r.method === 'DELETE' && r.path.startsWith('/api/provider-nodes/')));
});

test('status_degrades_instead_of_throwing_when_9router_is_unreachable', async () => {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
  const status = await getNineRouterStatus();

  assert.equal(status.available, false);
  assert.equal(status.injected, false);
  assert.match(String(status.error), /fetch failed|ECONNREFUSED|socket/i);
});
