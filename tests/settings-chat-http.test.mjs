import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

// Settings/config paths are resolved at import time from cwd and the home
// directory, so the sandbox must be in place before the modules load.
const realHome = process.env.USERPROFILE || os.homedir();
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-chat-http-'));

const findPluginDir = async () => {
  if (process.env.NOVAGRAVITY_PLUGIN_DIR) return process.env.NOVAGRAVITY_PLUGIN_DIR;
  const cacheRoot = path.join(realHome, '.cache', 'opencode', 'npm');
  const roots = await fs.readdir(cacheRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of roots) {
    if (!entry.isDirectory() || !entry.name.startsWith('opencode-antigravity-auth@')) continue;
    const hashed = path.join(cacheRoot, entry.name);
    const children = await fs.readdir(hashed, { withFileTypes: true }).catch(() => []);
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const candidate = path.join(hashed, child.name, 'node_modules', 'opencode-antigravity-auth');
      const marker = await fs.access(path.join(candidate, 'dist', 'index.js')).then(() => true, () => false);
      if (marker) return candidate;
    }
  }
  return null;
};

const pluginDir = await findPluginDir();
if (pluginDir) process.env.NOVAGRAVITY_PLUGIN_DIR = pluginDir;

process.chdir(sandbox);
process.env.USERPROFILE = sandbox;
process.env.HOME = sandbox;
process.env.NOVAGRAVITY_ACTIVITY_FILE = path.join(sandbox, 'activity.json');

await fs.mkdir(path.join(sandbox, 'src', 'data'), { recursive: true });
await fs.mkdir(path.join(sandbox, '.config', 'opencode'), { recursive: true });
await fs.writeFile(
  path.join(sandbox, '.config', 'opencode', 'novagravity-settings.json'),
  JSON.stringify({ defaultModel: 'gemini-4-hydrogen-sonar', temperature: 0.65, maxOutputTokens: 4096 })
);
await fs.writeFile(
  path.join(sandbox, '.config', 'opencode', 'antigravity-accounts.json'),
  JSON.stringify({
    version: 4,
    activeIndex: 0,
    accounts: [{ id: 'a', email: 'a@example.invalid', refreshToken: 'rt-a', projectId: 'proj', enabled: true }]
  })
);
await fs.writeFile(
  path.join(sandbox, '.config', 'opencode', 'antigravity.json'),
  JSON.stringify({ account_selection_strategy: 'hybrid' })
);

const { handleAction } = await import('../src/routes/actions.mjs');
const { setGatewayPostForTests } = await import('../src/data/antigravity.mjs');

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url).includes('oauth2.googleapis.com/token')) {
    return new Response(JSON.stringify({ access_token: 'fake-access-token', expires_in: 3600 }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }
  return realFetch(url, options);
};

let captured = null;
setGatewayPostForTests(async ({ body }) => {
  captured = body;
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
});

const server = http.createServer((req, res) =>
  handleAction(req, res).catch((err) => {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  })
);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const chat = async (payload) => {
  const response = await fetch(`${base}/api/action/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return { status: response.status, body: await response.json() };
};

test('chat_route_applies_saved_temperature_and_max_tokens_upstream', async () => {
  captured = null;
  const result = await chat({ model: 'gemini-3-flash', prompt: 'say OK' });

  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.deepEqual(captured.request.generationConfig, { temperature: 0.65, maxOutputTokens: 4096 });
  assert.deepEqual(result.body.generation, { temperature: 0.65, maxOutputTokens: 4096 });
});

test('chat_route_lets_an_explicit_request_override_saved_generation', async () => {
  captured = null;
  const result = await chat({ model: 'gemini-3-flash', prompt: 'say OK', temperature: 0.2, maxOutputTokens: 512 });

  assert.equal(result.status, 200);
  assert.deepEqual(captured.request.generationConfig, { temperature: 0.2, maxOutputTokens: 512 });
});

test('chat_route_uses_the_saved_default_model_when_request_omits_model', async () => {
  captured = null;
  const result = await chat({ prompt: 'say OK' });

  assert.equal(result.body.model, 'gemini-4-hydrogen-sonar');
  assert.equal(captured.model, 'gemini-4-hydrogen-sonar');
});

test.after(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
  setGatewayPostForTests(null);
  globalThis.fetch = realFetch;
  process.chdir(os.tmpdir());
});
