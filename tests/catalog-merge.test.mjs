import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { mergeCatalogs, toAgyModelName, isFreeTierAccount, dropUnreliablePerModelQuota } from '../src/data/catalog-merge.mjs';

// The catalog is the union of what the accounts can serve.
//
// Two things had to be right at once: the models only a paid account can
// serve have to appear, and the effort levels have to stay apart - they are
// different models with different quotas, and folding them left only one of
// them visible.

const PAID = [
  { id: 'claude-opus-5-5-high', family: 'claude', disabled: false },
  { id: 'claude-opus-5-5-medium', family: 'claude', disabled: false },
  { id: 'claude-opus-5-5-low', family: 'claude', disabled: false },
  { id: 'claude-sonnet-5-5-high', family: 'claude', disabled: false },
  { id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false }
];

const TRIAL = [
  { id: 'claude-opus-5-5-disabled', family: 'claude', disabled: true },
  { id: 'claude-sonnet-5-5-disabled', family: 'claude', disabled: true },
  { id: 'gemini-4-carbon-disabled', family: 'gemini-flash', disabled: true },
  { id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false }
];

test('the_effort_levels_of_a_model_stay_apart', () => {
  const merged = mergeCatalogs([
    { account: 'paid@example.test', models: PAID },
    { account: 'trial@example.test', models: TRIAL }
  ]);

  const opus = merged.filter((model) => model.id.startsWith('claude-opus-5-5'));
  assert.equal(opus.length, 3, 'the three effort levels must be three rows');
  assert.deepEqual(opus.map((m) => m.id).sort(), [
    'claude-opus-5-5-high',
    'claude-opus-5-5-low',
    'claude-opus-5-5-medium'
  ]);
});

test('a_disabled_row_folds_into_the_row_of_the_same_effort', () => {
  // The trial account's "claude-opus-5-5-disabled" is the same model as the
  // paid account's "claude-opus-5-5-high", so it must not add a row.
  const merged = mergeCatalogs([
    { account: 'paid@example.test', models: PAID },
    { account: 'trial@example.test', models: TRIAL }
  ]);

  const ids = merged.map((m) => m.id);
  assert.equal(ids.filter((id) => id === 'claude-opus-5-5-high').length, 1);
  assert.equal(ids.includes('claude-opus-5-5-disabled'), false);
});

test('a_model_only_a_paid_account_can_serve_is_selectable', () => {
  const merged = mergeCatalogs([
    { account: 'paid@example.test', models: PAID },
    { account: 'trial@example.test', models: TRIAL }
  ]);

  const high = merged.find((model) => model.id === 'claude-opus-5-5-high');
  assert.equal(high.disabled, false);
  assert.equal(high.servedBy, 'paid@example.test');
});

test('a_model_nobody_can_serve_stays_disabled', () => {
  const merged = mergeCatalogs([
    { account: 'trial@example.test', models: TRIAL }
  ]);

  const carbon = merged.find((model) => model.id === 'gemini-4-carbon-high');
  assert.ok(carbon, 'the carbon row must exist');
  assert.equal(carbon.disabled, true);
});

test('the_carbon_effort_levels_stay_apart_too', () => {
  const merged = mergeCatalogs([
    {
      account: 'paid@example.test',
      models: [
        { id: 'gemini-4-carbon-high', family: 'gemini-flash', disabled: false },
        { id: 'gemini-4-carbon-medium', family: 'gemini-flash', disabled: false },
        { id: 'gemini-4-carbon-low', family: 'gemini-flash', disabled: false }
      ]
    },
    { account: 'trial@example.test', models: TRIAL }
  ]);

  const carbon = merged.filter((model) => model.id.startsWith('gemini-4-carbon'));
  assert.equal(carbon.length, 3);
  assert.ok(carbon.every((model) => model.disabled === false));
});

test('a_shared_model_keeps_the_first_quotas', () => {
  const merged = mergeCatalogs([
    { account: 'paid@example.test', models: PAID },
    { account: 'trial@example.test', models: TRIAL }
  ]);

  const hydrogen = merged.find((model) => model.id === 'gemini-4-hydrogen-low');
  assert.ok(hydrogen);
  assert.equal(hydrogen.disabled, false);
});

test('the_agent_name_of_a_disabled_row_is_the_name_the_agent_knows', () => {
  assert.equal(toAgyModelName('claude-opus-5-5-disabled'), 'claude-opus-5-5-high');
  assert.equal(toAgyModelName('claude-sonnet-5-5-disabled'), 'claude-sonnet-5-5-high');
  assert.equal(toAgyModelName('gemini-4-carbon-disabled'), 'gemini-4-carbon-high');
  assert.equal(toAgyModelName('gemini-4-neon-disabled'), 'gemini-4-neon-high');
});

test('the_agent_name_of_a_plain_row_is_unchanged', () => {
  assert.equal(toAgyModelName('gemini-4-hydrogen-low'), 'gemini-4-hydrogen-low');
  assert.equal(toAgyModelName('claude-opus-5-5-high'), 'claude-opus-5-5-high');
});

// A Gemini model every account serves: whichever catalog is first owns the
// quota number and the servedBy, because mergeCatalogs keeps the first row.
// The panel's quota is the active account's live fetch, so the active account
// must be passed first - otherwise a peer account's number (and name) are what
// the panel shows for a row the active account actually serves.

test('the_account_that_comes_first_owns_a_shared_model_quota', () => {
  const active = {
    account: 'active@example.test',
    models: [{ id: 'gemini-4-hydrogen-high', disabled: false, remainingFraction: 0.97, resetTime: 'ACTIVE' }]
  };
  const peer = {
    account: 'peer@example.test',
    models: [{ id: 'gemini-4-hydrogen-high', disabled: false, remainingFraction: 0.12, resetTime: 'PEER' }]
  };

  const merged = mergeCatalogs([active, peer]);
  const row = merged.find((m) => m.id === 'gemini-4-hydrogen-high');
  assert.equal(row.servedBy, 'active@example.test', 'the active account owns the shared row');
  assert.equal(row.remainingFraction, 0.97, 'the active account quota is shown, not the peer');
  assert.equal(row.resetTime, 'ACTIVE');
});

// A free-tier account's fetchAvailableModels returns misleading per-model
// quota: a missing remainingFraction defaults to 0, or it reflects the weekly
// limit rather than a short window. 9router's google.js skips the per-model
// numbers for a free tier and keeps only the weekly overlay; novagravity does
// the same, so a free account does not show a made-up 0% or 100% per model.

test('a_free_tier_account_is_recognised_from_its_tier', () => {
  assert.equal(isFreeTierAccount({ paidTierId: 'free-tier' }), true);
  assert.equal(isFreeTierAccount({ paidTier: 'Free' }), true, 'a named non-Pro tier is free');
  assert.equal(isFreeTierAccount({ paidTierId: 'g1-pro-tier' }), false);
  assert.equal(isFreeTierAccount({ paidTier: 'Google AI Pro' }), false);
  assert.equal(isFreeTierAccount({ paidTier: 'Google AI Pro - non-paid' }), false, 'a trial is still Pro, not free');
  // An unknown tier - a vault account not yet status checked - must NOT be
  // assumed free, or a real paid account would lose its quota on the panel.
  assert.equal(isFreeTierAccount({}), false, 'unknown tier keeps the numbers');
  assert.equal(isFreeTierAccount({ paidTier: '' }), false, 'an empty tier name is unknown, not free');
});

test('the_unreliable_per_model_quota_of_a_free_tier_is_dropped', () => {
  const models = [
    { id: 'gemini-helium-high', disabled: false, remainingFraction: 0, resetTime: '2027-01-01T00:00:00Z' },
    { id: 'gemini-4-hydrogen-low', disabled: false, remainingFraction: 0.5, resetTime: 'X' }
  ];
  const dropped = dropUnreliablePerModelQuota(models);
  assert.equal(dropped.length, 2);
  assert.equal(dropped[0].remainingFraction, null, 'the misleading per-model fraction is dropped');
  assert.equal(dropped[0].resetTime, null);
  assert.equal(dropped[0].id, 'gemini-helium-high', 'the row itself is kept, only its quota is dropped');
  assert.equal(dropped[0].disabled, false);
});

test('buildQuotaSnapshot_skips_the_per_model_quota_on_a_free_tier', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'actions.mjs'),
    'utf8'
  );
  assert.match(source, /isFreeTierAccount\(/, 'the snapshot checks whether the active account is free tier');
  assert.match(source, /dropUnreliablePerModelQuota\(/, 'the free-tier per-model quota is dropped');
});

test('buildQuotaSnapshot_merges_the_active_account_before_the_peers', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'actions.mjs'),
    'utf8'
  );
  const call = /mergeCatalogs\(\[([\s\S]*?)\]\)/.exec(source);
  assert.ok(call, 'buildQuotaSnapshot calls mergeCatalogs with an array');

  const body = call[1];
  const activeIdx = body.indexOf('models }');
  const peerIdx = body.indexOf('...extraCatalogs');
  assert.ok(activeIdx >= 0, 'the active account catalog is in the merge');
  assert.ok(peerIdx >= 0, 'the peer catalogs are in the merge');
  assert.ok(
    activeIdx < peerIdx,
    'the active account comes first so its live quota owns the shared rows, not a peer number'
  );
});
