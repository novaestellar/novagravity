import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

// Overridable so inject/remove/test can be exercised against a stub instead of
// mutating the operator's real 9Router installation.
const NINEROUTER_BASE = process.env.NOVAGRAVITY_9ROUTER_BASE || 'http://127.0.0.1:20128';
const NODE_NAME = 'novagravity';
const NODE_PREFIX = 'grav';
const LOCAL_V1_BASE = process.env.NOVAGRAVITY_LOCAL_V1_BASE || 'http://127.0.0.1:7155/v1';

function getAppDataDir() {
  return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
}

function get9RouterAuthToken() {
  try {
    const appData = getAppDataDir();
    const machineId = fsSync.readFileSync(path.join(appData, '9router', 'machine-id'), 'utf8').trim();
    const cliSecret = fsSync.readFileSync(path.join(appData, '9router', 'auth', 'cli-secret'), 'utf8').trim();
    return crypto.createHash('sha256').update(machineId + '9r-cli-auth' + cliSecret).digest('hex').slice(0, 16);
  } catch {
    return null;
  }
}

async function request9Router(pathName, options = {}) {
  const token = get9RouterAuthToken();
  if (!token) throw new Error('9Router machine-id or cli-secret not found in %APPDATA%\\9router.');
  const headers = {
    'x-9r-cli-token': token,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  return fetch(`${NINEROUTER_BASE}${pathName}`, {
    ...options,
    headers
  });
}

export async function getNineRouterStatus() {
  try {
    const res = await request9Router('/api/provider-nodes');
    if (!res.ok) return { available: false, injected: false, error: `HTTP ${res.status}` };
    const json = await res.json();
    const nodes = json.nodes || [];
    const node = nodes.find((n) => n.name === NODE_NAME || n.prefix === NODE_PREFIX);

    let connection = null;
    if (node) {
      const connRes = await request9Router('/api/providers');
      if (connRes.ok) {
        const conns = await connRes.json();
        const list = Array.isArray(conns) ? conns : conns.connections || conns.providers || [];
        connection = list.find((c) => c.provider === node.id || c.name?.toLowerCase().includes('novagravity'));
      }
    }

    return {
      available: true,
      injected: Boolean(node && connection),
      node: node || null,
      connection: connection || null,
      prefix: NODE_PREFIX,
      baseUrl: LOCAL_V1_BASE
    };
  } catch (err) {
    return { available: false, injected: false, error: err.message };
  }
}

export async function injectNineRouter() {
  const status = await getNineRouterStatus();
  if (!status.available) throw new Error(`Cannot reach 9Router API at ${NINEROUTER_BASE}: ${status.error}`);

  let nodeId = status.node?.id;

  if (!nodeId) {
    const createNodeRes = await request9Router('/api/provider-nodes', {
      method: 'POST',
      body: JSON.stringify({
        name: NODE_NAME,
        prefix: NODE_PREFIX,
        apiType: 'chat',
        baseUrl: LOCAL_V1_BASE,
        type: 'openai-compatible'
      })
    });
    if (!createNodeRes.ok) {
      const err = await createNodeRes.text();
      throw new Error(`Failed to create provider node in 9Router: ${err}`);
    }
    const nodeData = await createNodeRes.json();
    nodeId = nodeData.id || nodeData.node?.id;
  }

  if (!status.connection && nodeId) {
    const createConnRes = await request9Router('/api/providers', {
      method: 'POST',
      body: JSON.stringify({
        provider: nodeId,
        name: 'NovaGravity Local Gateway',
        apiKey: process.env.NINEROUTER_NODE_API_KEY || 'sk-novagravity-local',
        priority: 50,
        isActive: true,
        testStatus: 'active'
      })
    });
    if (!createConnRes.ok) {
      const err = await createConnRes.text();
      throw new Error(`Failed to create provider connection in 9Router: ${err}`);
    }
  }

  return await getNineRouterStatus();
}

export async function removeNineRouter() {
  const status = await getNineRouterStatus();
  if (!status.available) throw new Error(`Cannot reach 9Router: ${status.error}`);

  if (status.connection?.id) {
    await request9Router(`/api/providers/${status.connection.id}`, { method: 'DELETE' });
  }

  if (status.node?.id) {
    await request9Router(`/api/provider-nodes/${status.node.id}`, { method: 'DELETE' });
  }

  return await getNineRouterStatus();
}

export async function testNineRouterRoute(model = 'grav/gemini-3.8-flash-high') {
  let apiKey = 'test';
  try {
    const keysRes = await request9Router('/api/keys');
    if (keysRes.ok) {
      const keysData = await keysRes.json();
      const list = keysData.keys || keysData.apiKeys || (Array.isArray(keysData) ? keysData : []);
      const active = list.find((k) => k.isActive);
      if (active?.key) apiKey = active.key;
    }
  } catch {}

  const res = await fetch(`${NINEROUTER_BASE}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'Reply: 9Router test successful' }],
      max_tokens: 2048
    })
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, body: text.slice(0, 1000) };
}
