import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('overview_rate_chart_labels_the_snapshot_account', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  // The chart reads only the active account's snapshot; the panel must say
  // whose quota it is, not let it read as a pool total.
  assert.ok(js.includes('rate_account_sub'), 'missing account label key');
  assert.ok(js.includes('data-quota-account'), 'missing account badge element');
  assert.ok(js.includes("state.status?.account"), 'account label must come from the status payload');
});

test('overview_rate_chart_labels_snapshot_age', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('rate_generated_at'), 'missing snapshot-time label key');
  assert.ok(js.includes('quota_never'), 'unknown snapshot time must say so');
});

test('account_label_is_bilingual_en_and_zh', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  const enBlock = js.slice(js.indexOf('en: {'), js.indexOf('zh: {'));
  const zhBlock = js.slice(js.indexOf('zh: {'));
  for (const key of ['rate_account_sub', 'rate_account_unknown', 'rate_generated_at']) {
    assert.ok(enBlock.includes(`${key}:`), `missing ${key} in en`);
    assert.ok(zhBlock.includes(`${key}:`), `missing ${key} in zh`);
  }
});
