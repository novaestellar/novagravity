import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-activity-size-'));
process.env.NOVAGRAVITY_ACTIVITY_FILE = path.join(tmpDir, 'activity.json');
const { appendActivity, readActivity } = await import('../src/data/activity.mjs');

const FILE = process.env.NOVAGRAVITY_ACTIVITY_FILE;

test.after(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

test('activity_keeps_the_whole_error_body_so_appeal_and_quota_fields_survive', async () => {
  // The gateway caps upstream bodies at 4000 chars; the activity log must not
  // cut them again, because appeal_url and quotaResetTimeStamp live deep
  // inside the payload.
  const body = JSON.stringify({
    error: {
      code: 403,
      status: 'PERMISSION_DENIED',
      message: 'disabled for TOS violation',
      details: [{
        '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
        reason: 'TOS_VIOLATION',
        metadata: { appeal_url: 'https://forms.gle/hGzM9MEUv2azZsrb9' }
      }]
    }
  });
  const padded = body.padEnd(1200, ' ');
  await appendActivity({ kind: '9router-chat', ok: false, status: 403, ms: 300, error: padded });

  const entries = await readActivity(5);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].error.length, padded.length, 'the full body must survive, not a 300-char head');
  assert.ok(entries[0].error.includes('hGzM9MEUv2azZsrb9'), 'appeal_url must be recoverable from the log');
});

test('activity_caps_a_single_error_at_the_gateway_limit', async () => {
  await appendActivity({ kind: '9router-chat', ok: false, status: 500, ms: 10, error: 'x'.repeat(9000) });
  const entries = await readActivity(5);
  assert.equal(entries[0].error.length, 4000, 'one entry must never exceed the 4000-char gateway cap');
});

test('activity_file_stays_under_the_byte_ceiling', async () => {
  const huge = 'y'.repeat(3900);
  for (let i = 0; i < 400; i += 1) {
    await appendActivity({
      kind: '9router-chat',
      ok: false,
      status: 429,
      ms: 100,
      error: huge,
      upstreamTrace: {
        retries: [{
          attempt: 1,
          upstreamStatus: 429,
          upstreamMessage: huge,
          quota429Kind: 'rate_limit',
          cooldownMs: 60000
        }]
      }
    });
  }
  const stat = await fs.stat(FILE);
  assert.ok(stat.size <= 1_048_576, `file must stay under 1 MiB, got ${stat.size}`);
  const parsed = JSON.parse(await fs.readFile(FILE, 'utf8'));
  assert.ok(parsed.length >= 20, `the newest entries must survive, got ${parsed.length}`);
  assert.ok(parsed.length <= 500, `entry count must stay capped, got ${parsed.length}`);
  // The newest entry must still be the one that was written last.
  assert.equal(parsed[parsed.length - 1].error.length, 3900);
});
