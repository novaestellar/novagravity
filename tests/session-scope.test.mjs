import test from 'node:test';
import assert from 'node:assert/strict';

import {
  accountSessionScope,
  scopeSessionIdToAccount,
  sessionIdWithProject
} from '../src/data/session-scope.mjs';

const SALT = 'fixture-salt-for-tests';

test('the account scope has the uuid shape the official client uses', () => {
  const scope = accountSessionScope('someone@example.test', SALT);

  assert.equal(scope.length, 36);
  assert.match(scope, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('two accounts never share a scope', () => {
  const a = accountSessionScope('first@example.test', SALT);
  const b = accountSessionScope('second@example.test', SALT);

  assert.notEqual(a, b);
});

test('the same account keeps the same scope, so a conversation stays on one session', () => {
  const a = accountSessionScope('someone@example.test', SALT);
  const b = accountSessionScope('someone@example.test', SALT);

  assert.equal(a, b);
});

test('a different process salt yields a different scope, so it is not a permanent id', () => {
  const here = accountSessionScope('someone@example.test', 'salt-one');
  const elsewhere = accountSessionScope('someone@example.test', 'salt-two');

  assert.notEqual(here, elsewhere);
});

test('scoping replaces only the first segment and keeps the rest of the session id', () => {
  const base = '-11111111-2222-4333-8444-555555555555:gemini-3.8-flash:default:seed-abcdef0123456789';
  const scope = accountSessionScope('someone@example.test', SALT);

  const scoped = scopeSessionIdToAccount(base, scope);
  const parts = scoped.split(':');

  assert.equal(parts.length, 4);
  assert.equal(parts[0], `-${scope}`);
  assert.equal(parts[1], 'gemini-3.8-flash');
  assert.equal(parts[2], 'default');
  assert.equal(parts[3], 'seed-abcdef0123456789');
});

test('scoping keeps the conversation key in the position the router reads it from', () => {
  const base = '-11111111-2222-4333-8444-555555555555:gemini-3.8-flash:default:seed-abcdef0123456789';
  const scope = accountSessionScope('someone@example.test', SALT);

  const scoped = scopeSessionIdToAccount(base, scope);
  // The router reads the conversation key as everything after the third
  // separator. It must survive scoping untouched, otherwise conversation
  // affinity stops working.
  assert.equal(scoped.split(':').slice(3).join(':'), 'seed-abcdef0123456789');
});

test('two accounts produce different session ids for the same conversation', () => {
  const base = '-11111111-2222-4333-8444-555555555555:gemini-3.8-flash:default:seed-abcdef0123456789';

  const a = scopeSessionIdToAccount(base, accountSessionScope('first@example.test', SALT));
  const b = scopeSessionIdToAccount(base, accountSessionScope('second@example.test', SALT));

  assert.notEqual(a, b);
});

test('an unknown account leaves the session id untouched', () => {
  const base = '-11111111-2222-4333-8444-555555555555:gemini-3.8-flash:default:seed-abcdef0123456789';

  assert.equal(scopeSessionIdToAccount(base, null), base);
  assert.equal(scopeSessionIdToAccount(base, ''), base);
});

test('the project segment is replaced, not appended', () => {
  const base = '-11111111-2222-4333-8444-555555555555:gemini-3.8-flash:default:seed-abcdef0123456789';

  const result = sessionIdWithProject(base, 'proj-123');
  const parts = result.split(':');

  assert.equal(parts[2], 'proj-123');
  assert.equal(parts.length, 4);
  assert.equal(parts[3], 'seed-abcdef0123456789');
});

test('a session id without separators is not mangled', () => {
  assert.equal(sessionIdWithProject('plain', 'proj-123'), 'plain');
  assert.equal(scopeSessionIdToAccount('plain', 'scope'), 'plain');
});
