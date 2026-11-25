import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { readPluginStatus } from '../src/data/plugin-status.mjs';

async function makeVault(accounts) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-egress-status-'));
  const configDir = path.join(dir, 'config');
  const modelsCache = path.join(dir, 'models-cache.json');
  await fs.mkdir(configDir, { recursive: true });
  await fs.writeFile(path.join(configDir, 'antigravity-accounts.json'), JSON.stringify({ accounts }));
  await fs.writeFile(modelsCache, '{}');
  return { configDir, modelsCache };
}

test('the_status_reports_the_measured_egress_ip_of_each_account', async () => {
  const { configDir, modelsCache } = await makeVault([
    { email: 'a@example.test', egressIp: '203.0.113.10', egressIpSource: 'proxy', egressIpCheckedAt: '2026-11-25T12:00:00.000Z' }
  ]);

  const status = await readPluginStatus({ configDir, modelsCache });

  assert.equal(status.accounts[0].egressIp, '203.0.113.10');
  assert.equal(status.accounts[0].egressIpSource, 'proxy');
  assert.equal(status.accounts[0].egressIpCheckedAt, '2026-11-25T12:00:00.000Z');
});

test('the_status_never_leaks_the_proxy_url_or_its_credentials', async () => {
  const { configDir, modelsCache } = await makeVault([
    {
      email: 'a@example.test',
      proxyUrl: 'http://user:supersecret@proxy.example:8080',
      egressIp: '203.0.113.10',
      egressIpSource: 'proxy'
    }
  ]);

  const status = await readPluginStatus({ configDir, modelsCache });
  const serialized = JSON.stringify(status);

  assert.equal(serialized.includes('supersecret'), false, 'the proxy password must not reach the status payload');
  assert.equal(serialized.includes('proxy.example'), false, 'the proxy host must not reach the status payload');
  assert.equal(status.accounts[0].egressIp, '203.0.113.10', 'the measured IP is still reported');
});

test('the_status_reports_a_failed_measurement_without_a_stale_ip', async () => {
  const { configDir, modelsCache } = await makeVault([
    { email: 'a@example.test', egressIp: null, egressIpError: 'proxy unreachable', egressIpCheckedAt: '2026-11-25T12:00:00.000Z' }
  ]);

  const status = await readPluginStatus({ configDir, modelsCache });

  assert.equal(status.accounts[0].egressIp, null);
  assert.equal(status.accounts[0].egressIpError, 'proxy unreachable');
});

test('an_account_that_was_never_measured_reports_no_egress_ip', async () => {
  const { configDir, modelsCache } = await makeVault([{ email: 'a@example.test' }]);

  const status = await readPluginStatus({ configDir, modelsCache });

  assert.equal(status.accounts[0].egressIp, null);
  assert.equal(status.accounts[0].egressIpSource, null);
});
