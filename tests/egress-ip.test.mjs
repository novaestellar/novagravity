import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDuplicateEgressIpGroups,
  maskProxyUrl
} from '../src/data/egress-ip.mjs';

test('the_proxy_url_is_never_exposed_in_full', () => {
  const masked = maskProxyUrl('http://user:secret@proxy.example:8080');
  assert.equal(masked.includes('secret'), false);
  assert.equal(masked.includes('user'), false);
  assert.ok(masked.includes('proxy.example'));
});

test('only_accounts_sharing_one_valid_ip_are_grouped_as_duplicates', () => {
  const groups = buildDuplicateEgressIpGroups([
    { email: 'a@example.test', egressIp: '203.0.113.10' },
    { email: 'b@example.test', egressIp: '203.0.113.10' },
    { email: 'c@example.test', egressIp: '198.51.100.4' },
    { email: 'd@example.test', egressIp: null },
    { email: 'e@example.test', egressIp: 'nonsense' }
  ]);

  assert.deepEqual(groups, [{ ip: '203.0.113.10', emails: ['a@example.test', 'b@example.test'] }]);
});

test('a_single_account_on_an_ip_is_not_a_duplicate', () => {
  assert.deepEqual(buildDuplicateEgressIpGroups([
    { email: 'a@example.test', egressIp: '203.0.113.10' }
  ]), []);
});

test('the_same_ip_measured_on_two_proxies_is_still_a_duplicate', () => {
  const groups = buildDuplicateEgressIpGroups([
    { email: 'a@example.test', egressIp: '203.0.113.10', egressIpSource: 'proxy' },
    { email: 'b@example.test', egressIp: '203.0.113.10', egressIpSource: 'proxy' }
  ]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].emails, ['a@example.test', 'b@example.test']);
});

test('accounts_without_a_measured_ip_are_never_grouped', () => {
  assert.deepEqual(buildDuplicateEgressIpGroups([
    { email: 'a@example.test', egressIp: '' },
    { email: 'b@example.test', egressIp: '' }
  ]), []);
});
