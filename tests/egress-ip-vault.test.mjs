import test from 'node:test';
import assert from 'node:assert/strict';

import { markAccountEgressIp, collectEgressIpMeasurements } from '../src/data/antigravity.mjs';

test('a_measured_egress_ip_is_stored_on_the_account', () => {
  const vault = {
    accounts: [
      { email: 'a@example.test' },
      { email: 'b@example.test' }
    ]
  };

  const result = markAccountEgressIp(vault, { email: 'a@example.test' }, {
    ip: '203.0.113.10',
    source: 'proxy',
    at: '2026-11-25T12:00:00.000Z'
  });

  assert.deepEqual(result, {
    egressIp: '203.0.113.10',
    egressIpSource: 'proxy',
    egressIpCheckedAt: '2026-11-25T12:00:00.000Z'
  });
  assert.equal(vault.accounts[0].egressIp, '203.0.113.10');
  assert.equal(vault.accounts[0].egressIpSource, 'proxy');
  assert.equal(vault.accounts[0].egressIpCheckedAt, '2026-11-25T12:00:00.000Z');
  assert.equal(vault.accounts[1].egressIp, undefined, 'the other account must not be touched');
});

test('a_failed_measurement_clears_the_stale_ip_instead_of_keeping_it', () => {
  const vault = {
    accounts: [
      { email: 'a@example.test', egressIp: '203.0.113.10', egressIpSource: 'host' }
    ]
  };

  const result = markAccountEgressIp(vault, { email: 'a@example.test' }, {
    ip: null,
    source: 'host',
    error: 'proxy unreachable',
    at: '2026-11-25T12:00:00.000Z'
  });

  assert.equal(result.egressIp, null);
  assert.equal(vault.accounts[0].egressIp, null);
  assert.equal(vault.accounts[0].egressIpError, 'proxy unreachable');
});

test('the_measurement_list_covers_every_account_and_reports_failures', async () => {
  const accounts = [
    { email: 'a@example.test' },
    { email: 'b@example.test' }
  ];

  const seen = [];
  const results = await collectEgressIpMeasurements(accounts, async ({ proxyUrl }) => {
    seen.push(proxyUrl);
    if (proxyUrl) throw new Error('proxy unreachable');
    return { ip: '203.0.113.10', source: 'host' };
  }, { proxyUrl: 'http://127.0.0.1:8118' });

  assert.equal(seen.length, 2);
  assert.deepEqual(seen, ['http://127.0.0.1:8118', 'http://127.0.0.1:8118']);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /proxy unreachable/);
  assert.equal(results[1].ok, false);
});

test('a_measurement_without_a_proxy_uses_the_host_connection', async () => {
  const seen = [];
  const results = await collectEgressIpMeasurements(
    [{ email: 'a@example.test' }],
    async ({ proxyUrl }) => {
      seen.push(proxyUrl);
      return { ip: '203.0.113.10', source: 'host' };
    },
    { proxyUrl: null }
  );

  assert.deepEqual(seen, [null]);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].source, 'host');
});

test('the_measurement_list_skips_nothing_but_records_a_missing_account_email', async () => {
  const results = await collectEgressIpMeasurements(
    [{ email: null, id: 'acct-1' }],
    async () => ({ ip: '203.0.113.10', source: 'host' })
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].email, 'acct-1');
});

test('the_measurement_uses_the_proxy_and_session_key_from_the_plan', async () => {
  const seen = [];
  const results = await collectEgressIpMeasurements(
    [{ email: 'a@example.test' }],
    async ({ proxyUrl, sessionKey }) => {
      seen.push({ proxyUrl, sessionKey });
      return { ip: '203.0.113.10', source: 'proxy' };
    },
    { proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'novagravity-abc' }
  );

  assert.deepEqual(seen, [{ proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'novagravity-abc' }]);
  assert.equal(results[0].ok, true);
  assert.equal(results[0].source, 'proxy');
});
