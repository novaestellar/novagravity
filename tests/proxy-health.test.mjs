import test from 'node:test';
import assert from 'node:assert/strict';

import { describeProxyEndpoint } from '../src/data/proxy-health.mjs';

test('a_reachable_proxy_is_reported_as_ready', async () => {
  const calls = [];
  const result = await describeProxyEndpoint({
    run: async (args) => {
      calls.push(args);
      return { code: 0, stdout: '203.0.113.7\n', stderr: '' };
    },
    endpoint: 'http://127.0.0.1:8128'
  });

  assert.equal(result.reachable, true);
  assert.equal(result.ip, '203.0.113.7');
  assert.equal(result.probe, 'http://127.0.0.1:8128');
});

test('the_check_goes_through_the_proxy_the_same_way_real_traffic_does', async () => {
  const calls = [];
  await describeProxyEndpoint({
    run: async (args) => {
      calls.push(args);
      return { code: 0, stdout: '203.0.113.7', stderr: '' };
    },
    endpoint: 'http://127.0.0.1:8128'
  });

  const args = calls[0];
  assert.ok(args.includes('-x'), 'the proxy must be the transport');
  assert.equal(args[args.indexOf('-x') + 1], 'http://127.0.0.1:8128');
  assert.equal(args[args.length - 1], 'https://api.ipify.org', 'the probe must reach a real host');
});

test('an_unreachable_proxy_is_reported_as_unreachable_with_the_reason', async () => {
  const result = await describeProxyEndpoint({
    run: async () => ({ code: 7, stdout: '', stderr: 'Failed to connect to 127.0.0.1 port 8128' }),
    endpoint: 'http://127.0.0.1:8128'
  });

  assert.equal(result.reachable, false);
  assert.match(result.error, /Failed to connect/);
});

test('a_proxy_that_answers_but_fails_is_not_a_working_proxy', async () => {
  const result = await describeProxyEndpoint({
    run: async () => ({ code: 56, stdout: '', stderr: 'CONNECT tunnel failed' }),
    endpoint: 'http://127.0.0.1:8128'
  });

  assert.equal(result.reachable, false);
  assert.match(result.error, /CONNECT tunnel failed/);
});

test('a_blank_endpoint_is_not_checked', async () => {
  const result = await describeProxyEndpoint({ endpoint: '   ' });
  assert.equal(result.reachable, false);
  assert.equal(result.error, null);
});
