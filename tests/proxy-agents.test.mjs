import test from 'node:test';
import assert from 'node:assert/strict';

import {
  agentForAccount,
  isProxyRoutingEnabled,
  pooledAgentCount,
  resetProxyAgents,
  setProxyRoutingEnabled
} from '../src/data/proxy-agents.mjs';

test('an_account_without_a_proxy_has_no_agent', () => {
  assert.equal(agentForAccount({ proxyUrl: null }), null);
  assert.equal(agentForAccount({}), null);
});

test('an_account_with_a_proxy_gets_an_agent', () => {
  const agent = agentForAccount({ proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'novagravity-test-a' });
  assert.ok(agent, 'the account must get a dispatcher');
});

test('the_same_account_reuses_the_same_agent', () => {
  const first = agentForAccount({ proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'novagravity-test-b' });
  const second = agentForAccount({ proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'novagravity-test-b' });
  assert.equal(first, second, 'the tunnel has to survive between requests of one account');
});

test('two_accounts_with_different_session_keys_get_different_agents', () => {
  const a = agentForAccount({ proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'novagravity-test-c' });
  const b = agentForAccount({ proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'novagravity-test-d' });
  assert.notEqual(a, b, 'a pooled connection is pinned to one session key');
});

test('routing_is_off_until_it_is_asked_for', () => {
  // The switch was inverted once: the flag was stored as "disabled", so
  // isProxyRoutingEnabled() returned true in a fresh process and every
  // request went through a proxy nobody had switched on.
  assert.equal(isProxyRoutingEnabled(), false, 'a fresh process must not route');
});

test('routing_can_be_switched_off_and_on', () => {
  setProxyRoutingEnabled(true);
  assert.equal(isProxyRoutingEnabled(), true);
  setProxyRoutingEnabled(false);
  assert.equal(isProxyRoutingEnabled(), false);
});

test('the_pool_can_be_dropped_when_the_proxy_settings_change', async () => {
  agentForAccount({ proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'novagravity-test-e' });
  assert.ok(pooledAgentCount() > 0);
  await resetProxyAgents();
  assert.equal(pooledAgentCount(), 0);
});
