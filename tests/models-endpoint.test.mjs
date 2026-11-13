import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { handleOpenAIModels } from '../src/routes/openai.mjs';

async function callModels(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}/v1/models`);
  const body = await res.text();
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  return { status: res.status, body };
}

function sandbox(t, withCache) {
  const original = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nv-models-'));
  fs.mkdirSync(path.join(dir, 'src', 'data'), { recursive: true });
  if (withCache) {
    fs.writeFileSync(
      path.join(dir, 'src', 'data', 'models-cache.json'),
      JSON.stringify({
        generatedAt: '2026-01-01T00:00:00.000Z',
        account: 'should-never-be-served@example.com',
        models: [
          { id: 'gemini-3.8-flash-medium' },
          { id: 'gemini-3.6-flash-high', disabled: true }
        ]
      })
    );
  }
  process.chdir(dir);
  t.after(() => {
    process.chdir(original);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

test('models endpoint serves the cached catalog and hides disabled models', async (t) => {
  sandbox(t, true);
  const { status, body } = await callModels(handleOpenAIModels);
  assert.equal(status, 200);
  const parsed = JSON.parse(body);
  assert.deepEqual(parsed.data.map((m) => m.id), ['gemini-3.8-flash-medium']);
  assert.equal(parsed.object, 'list');
  // The cache is a runtime artifact: its account field must never leak through
  // the public model list.
  assert.equal(body.includes('should-never-be-served@example.com'), false);
});

test('models endpoint answers 200 with an empty list when the runtime cache is absent', async (t) => {
  sandbox(t, false);
  const { status, body } = await callModels(handleOpenAIModels);
  assert.equal(status, 200, 'a fresh clone must not see a 500 before the first catalog refresh');
  const parsed = JSON.parse(body);
  assert.deepEqual(parsed, { object: 'list', data: [] });
});

test('models endpoint still answers 200 when the cache file is corrupt', async (t) => {
  const dir = sandbox(t, false);
  fs.writeFileSync(path.join(dir, 'src', 'data', 'models-cache.json'), '{ not json');
  const { status, body } = await callModels(handleOpenAIModels);
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(body), { object: 'list', data: [] });
});

test('the runtime cache is gitignored and not tracked', async () => {
  const fsPromises = await import('node:fs/promises');
  const { execFileSync } = await import('node:child_process');
  const ignore = await fsPromises.readFile('.gitignore', 'utf-8');
  assert.match(ignore, /^src\/data\/models-cache\.json$/m);
  const tracked = execFileSync('git', ['ls-files', 'src/data/models-cache.json'], { encoding: 'utf8' }).trim();
  assert.equal(tracked, '', 'models-cache.json must not be tracked');
  // The file itself must still exist locally so the running dashboard keeps working.
  assert.equal(fs.existsSync('src/data/models-cache.json'), true);
});
