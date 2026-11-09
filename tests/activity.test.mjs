import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-activity-'));
process.env.NOVAGRAVITY_ACTIVITY_FILE = path.join(tmpDir, 'activity.json');
const { appendActivity, readActivity, summarizeActivity } = await import('../src/data/activity.mjs');

test.after(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('activity_persists_and_summarizes_real_requests', async () => {
  await appendActivity({ kind: 'chat', model: 'gemini-3.8-flash-high', ok: true, status: 200, ms: 1200, inputTokens: 10, outputTokens: 5, totalTokens: 15 });
  await appendActivity({ kind: 'chat', model: 'gemini-3.8-flash-high', ok: false, status: 403, ms: 300, error: 'VALIDATION_REQUIRED' });
  await appendActivity({ kind: 'refresh', ok: true, status: 200 });

  const entries = await readActivity(10);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].kind, 'refresh'); // newest first

  const summary = summarizeActivity(entries);
  assert.equal(summary.total, 2);
  assert.equal(summary.ok, 1);
  assert.equal(summary.fail, 1);
  assert.deepEqual(summary.byModel[0], { model: 'gemini-3.8-flash-high', count: 2 });
  assert.equal(summary.totalTokens, 15);
});

test('activity_survives_corrupt_file', async () => {
  await fs.writeFile(process.env.NOVAGRAVITY_ACTIVITY_FILE, '{ broken', 'utf-8');
  const entries = await readActivity();
  assert.deepEqual(entries, []);
  await appendActivity({ kind: 'chat', model: 'x', ok: true, status: 200, ms: 1 });
  const after = await readActivity();
  assert.equal(after.length, 1);
});
