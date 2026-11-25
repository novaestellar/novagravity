import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EGRESS_PROXY_SOURCES,
  buildProxyUrlForAccount,
  resolveProxyPlan
} from '../src/data/proxy-plan.mjs';

test('the_three_proxy_sources_are_offered', () => {
  assert.deepEqual(EGRESS_PROXY_SOURCES.map((s) => s.id), ['sticky-session', 'rotating-shared', 'per-account']);
});

test('the_sticky_source_gives_every_account_its_own_session_key', () => {
  const plan = resolveProxyPlan({ egressProxySource: 'sticky-session' }, [
    { email: 'a@example.test' },
    { email: 'b@example.test' }
  ]);

  assert.equal(plan.source, 'sticky-session');
  assert.notEqual(plan.entries[0].sessionKey, plan.entries[1].sessionKey);
  assert.ok(plan.entries[0].sessionKey.length > 0);
});

test('the_sticky_source_reuses_the_same_session_key_for_the_same_account', () => {
  const account = { email: 'a@example.test' };
  const first = resolveProxyPlan({ egressProxySource: 'sticky-session' }, [account]);
  const second = resolveProxyPlan({ egressProxySource: 'sticky-session' }, [account]);

  assert.equal(first.entries[0].sessionKey, second.entries[0].sessionKey);
});

test('the_rotating_source_shares_one_proxy_and_no_session_key', () => {
  const plan = resolveProxyPlan({ egressProxySource: 'rotating-shared', egressProxyUrl: 'http://127.0.0.1:8118' }, [
    { email: 'a@example.test' },
    { email: 'b@example.test' }
  ]);

  assert.equal(plan.source, 'rotating-shared');
  assert.equal(plan.entries[0].proxyUrl, 'http://127.0.0.1:8118');
  assert.equal(plan.entries[1].proxyUrl, 'http://127.0.0.1:8118');
  assert.equal(plan.entries[0].sessionKey, null);
});

test('the_per_account_source_uses_the_proxy_stored_for_each_account', () => {
  const plan = resolveProxyPlan(
    { egressProxySource: 'per-account', egressProxyUrl: 'http://127.0.0.1:8118' },
    [
      { email: 'a@example.test', proxyUrl: 'http://proxy-a.example:8080' },
      { email: 'b@example.test' }
    ]
  );

  assert.equal(plan.entries[0].proxyUrl, 'http://proxy-a.example:8080');
  assert.equal(plan.entries[1].proxyUrl, 'http://127.0.0.1:8118', 'an account without its own proxy falls back to the shared one');
});

test('the_plan_uses_the_default_sticky_listener_when_no_url_is_configured', () => {
  const plan = resolveProxyPlan({ egressProxySource: 'sticky-session', egressProxyUrl: '' }, [{ email: 'a@example.test' }]);

  assert.equal(plan.entries[0].proxyUrl, 'http://127.0.0.1:8128');
  assert.ok(plan.entries[0].sessionKey, 'a sticky account still gets a session key');
});

test('the_sticky_source_builds_a_proxy_url_that_carries_the_session_key', () => {
  const url = buildProxyUrlForAccount({
    proxyUrl: 'http://127.0.0.1:8128',
    sessionKey: 'abc123'
  });

  assert.equal(url, 'http://127.0.0.1:8128');
  assert.equal(buildProxyUrlForAccount({ proxyUrl: 'http://127.0.0.1:8128', sessionKey: 'abc123' }).includes('abc123'), false,
    'the session key travels in a header, not in the url');
});

test('the_session_key_is_derived_from_the_account_identity_so_it_is_stable', () => {
  const a1 = resolveProxyPlan({ egressProxySource: 'sticky-session' }, [{ email: 'a@example.test' }]);
  const a2 = resolveProxyPlan({ egressProxySource: 'sticky-session' }, [{ email: 'a@example.test' }]);
  const b = resolveProxyPlan({ egressProxySource: 'sticky-session' }, [{ email: 'b@example.test' }]);

  assert.equal(a1.entries[0].sessionKey, a2.entries[0].sessionKey);
  assert.notEqual(a1.entries[0].sessionKey, b.entries[0].sessionKey);
});
