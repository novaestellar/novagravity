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
  await appendActivity({ kind: '9router-stream', model: 'gemini-3.8-flash-high', ok: true, status: 200, ms: 1500, inputTokens: 20, outputTokens: 10, totalTokens: 30 });
  await appendActivity({ kind: '9router-chat', model: 'gemini-2.5-flash-lite', ok: true, status: 200, ms: 800, inputTokens: 5, outputTokens: 5, totalTokens: 10 });
  await appendActivity({ kind: 'refresh', ok: true, status: 200 });

  const entries = await readActivity(10);
  assert.equal(entries.length, 5);
  assert.equal(entries[0].kind, 'refresh'); // newest first

  const summary = summarizeActivity(entries);
  assert.equal(summary.total, 4);
  assert.equal(summary.ok, 3);
  assert.equal(summary.fail, 1);
  assert.deepEqual(summary.byModel[0], { model: 'gemini-3.8-flash-high', count: 3 });
  assert.deepEqual(summary.byModel[1], { model: 'gemini-2.5-flash-lite', count: 1 });
  assert.equal(summary.totalTokens, 55);
});

test('activity_survives_corrupt_file', async () => {
  await fs.writeFile(process.env.NOVAGRAVITY_ACTIVITY_FILE, '{ broken', 'utf-8');
  const entries = await readActivity();
  assert.deepEqual(entries, []);
  await appendActivity({ kind: 'chat', model: 'x', ok: true, status: 200, ms: 1 });
  const after = await readActivity();
  assert.equal(after.length, 1);
});

test('the_rotation_record_survives_the_write', async () => {
  // A move between accounts carries what it learned. The writer used to drop
  // the field, so the log showed a switch with no account or window in it.
  await appendActivity({
    kind: '9router-chat',
    model: 'gemini-helium-high',
    account: 'b@example.test',
    ok: true,
    status: 200,
    ms: 0,
    quotaFallback: { from: 'a@example.test', to: 'b@example.test', resetAt: '2026-12-22T16:23:49.000Z', reason: 'quota refusal' }
  });
  const [entry] = await readActivity(1);
  assert.equal(entry.quotaFallback.to, 'b@example.test');
  assert.equal(entry.quotaFallback.resetAt, '2026-12-22T16:23:49.000Z');
});
