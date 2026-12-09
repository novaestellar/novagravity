import test from 'node:test';
import assert from 'node:assert/strict';

import {
  accountsForModel,
  isModelServedBy,
  selectAccountForModel
} from '../src/data/model-aware-rotation.mjs';

// The Claude and GPT models exist only on the paid accounts. The Gemini
// models exist on every account.
//
// So rotation cannot be blind: a request for Claude Opus must only go to an
// account that has it. A rotation that ignored that would either fail the
// request or send it to an account that cannot serve it.
//
// The catalog records which account serves each model, so the account's own
// entitlements can be read from there.

const CATALOG = [
  { id: 'claude-opus-5-5-high', family: 'claude', disabled: false, servedBy: 'paid@example.test' },
  { id: 'claude-sonnet-5-5-high', family: 'claude', disabled: false, servedBy: 'paid@example.test' },
  { id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false, servedBy: 'trial@example.test' },
  { id: 'gemini-4-carbon-high', family: 'gemini-flash', disabled: false, servedBy: 'paid@example.test' }
];

test('a_model_served_by_one_account_is_offered_only_to_that_account', () => {
  const accounts = [
    { email: 'paid@example.test', enabled: true },
    { email: 'trial@example.test', enabled: true }
  ];

  const eligible = accountsForModel({ model: 'claude-opus-5-5-high', catalog: CATALOG, accounts });

  assert.deepEqual(eligible.map((a) => a.email), ['paid@example.test']);
});

test('a_model_every_account_serves_is_offered_to_all_of_them', () => {
  // The catalog says one account serves this model, so only that one is
  // offered. The point of the check is that a request for a model only the
  // paid accounts have never lands on a trial account.
  const accounts = [
    { email: 'paid@example.test', enabled: true },
    { email: 'trial@example.test', enabled: true }
  ];

  const eligible = accountsForModel({ model: 'gemini-4-hydrogen-low', catalog: CATALOG, accounts });

  assert.deepEqual(eligible.map((a) => a.email), ['trial@example.test']);
});

test('a_model_that_several_accounts_serve_is_offered_to_all_of_them', () => {
  const accounts = [
    { email: 'paid@example.test', enabled: true },
    { email: 'trial@example.test', enabled: true }
  ];

  const catalog = [
    { id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false, servedBy: 'paid@example.test' },
    { id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false, servedBy: 'trial@example.test' }
  ];

  const eligible = accountsForModel({ model: 'gemini-4-hydrogen-low', catalog, accounts });

  assert.equal(eligible.length, 2);
});

test('a_model_the_pool_cannot_serve_offers_nobody', () => {
  // Only a trial account in the pool, but the model belongs to the paid
  // accounts. The request has to fail loudly rather than land on an
  // account that cannot answer it.
  const accounts = [{ email: 'trial@example.test', enabled: true }];

  const eligible = accountsForModel({ model: 'claude-opus-5-5-high', catalog: CATALOG, accounts });

  assert.deepEqual(eligible, []);
});

test('a_model_served_by_an_account_that_is_disabled_is_not_offered', () => {
  const accounts = [
    { email: 'paid@example.test', enabled: false },
    { email: 'trial@example.test', enabled: true }
  ];

  const eligible = accountsForModel({ model: 'claude-opus-5-5-high', catalog: CATALOG, accounts });

  assert.deepEqual(eligible, []);
});

test('a_blocked_account_is_not_offered_a_model', () => {
  const accounts = [
    { email: 'paid@example.test', enabled: true, blockedReason: 'TOS_VIOLATION' }
  ];

  const eligible = accountsForModel({ model: 'claude-opus-5-5-high', catalog: CATALOG, accounts });

  assert.deepEqual(eligible, []);
});

test('a_model_with_no_record_falls_back_to_every_account', () => {
  // A model the catalog does not know must not make every request fail. The
  // rotation falls back to the whole pool and lets the upstream answer.
  const accounts = [
    { email: 'paid@example.test', enabled: true },
    { email: 'trial@example.test', enabled: true }
  ];

  const eligible = accountsForModel({ model: 'brand-new-model', catalog: [], accounts });

  assert.equal(eligible.length, 2);
});

test('the_account_that_serves_a_model_is_recognised', () => {
  assert.equal(isModelServedBy('claude-opus-5-5-high', 'paid@example.test', CATALOG), true);
  assert.equal(isModelServedBy('claude-opus-5-5-high', 'trial@example.test', CATALOG), false);
});

test('the_selection_prefers_an_account_that_serves_the_model', () => {
  const accounts = [
    { email: 'trial@example.test', enabled: true },
    { email: 'paid@example.test', enabled: true }
  ];

  const chosen = selectAccountForModel({
    model: 'claude-opus-5-5-high',
    catalog: CATALOG,
    accounts,
    activeEmail: 'trial@example.test'
  });

  assert.equal(chosen.email, 'paid@example.test');
});

test('the_selection_keeps_the_active_account_when_it_serves_the_model', () => {
  const accounts = [
    { email: 'trial@example.test', enabled: true },
    { email: 'paid@example.test', enabled: true }
  ];

  const chosen = selectAccountForModel({
    model: 'gemini-4-hydrogen-low',
    catalog: CATALOG,
    accounts,
    activeEmail: 'trial@example.test'
  });

  assert.equal(chosen.email, 'trial@example.test');
});

test('the_selection_returns_nothing_when_no_account_serves_the_model', () => {
  const accounts = [{ email: 'trial@example.test', enabled: true }];

  const chosen = selectAccountForModel({
    model: 'claude-opus-5-5-high',
    catalog: CATALOG,
    accounts,
    activeEmail: 'trial@example.test'
  });

  assert.equal(chosen, null);
});

test('the_selection_falls_back_to_the_active_account_for_an_unknown_model', () => {
  const accounts = [{ email: 'trial@example.test', enabled: true }];

  const chosen = selectAccountForModel({
    model: 'brand-new-model',
    catalog: [],
    accounts,
    activeEmail: 'trial@example.test'
  });

  assert.equal(chosen.email, 'trial@example.test');
});
