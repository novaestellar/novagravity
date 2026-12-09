import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeCatalogs, toAgyModelName } from '../src/data/catalog-merge.mjs';

// The catalog used to come from the active account alone. That account is
// often a trial one, so the models a paid account can serve - Claude Opus
// 5.5, Claude Sonnet 5.5, Gemini 4 Carbon, Gemini 4 Neon - showed up as
// disabled, and the Overview never listed them.
//
// The catalog has to be the union: the flagship models from whichever
// account can serve them, and the shared ones from any account.

test('a_model_from_the_second_catalog_is_added_when_the_first_lacks_it', () => {
  const merged = mergeCatalogs([
    { models: [{ id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false }] },
    { models: [{ id: 'claude-opus-5-5-disabled', family: 'claude', disabled: true }] }
  ]);

  assert.equal(merged.length, 2);
  // The disabled name is folded into the name the agent knows.
  assert.ok(merged.some((m) => m.id === 'claude-opus-5-5-high'));
});

test('a_model_that_every_catalog_has_keeps_the_first_quotas', () => {
  const merged = mergeCatalogs([
    { models: [{ id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false, remainingFraction: 0.5 }] },
    { models: [{ id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false, remainingFraction: 0.9 }] }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].remainingFraction, 0.5);
});

test('the_catalogs_are_given_widest_entitlement_first', () => {
  // The order matters: the account with the wider entitlements comes first,
  // so a model it can serve is listed as selectable rather than as the
  // disabled row of an account that cannot.
  const merged = mergeCatalogs([
    { account: 'paid@example.test', models: [{ id: 'claude-opus-5-5-disabled', family: 'claude', disabled: false }] },
    { account: 'trial@example.test', models: [{ id: 'claude-opus-5-5-disabled', family: 'claude', disabled: true }] }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].disabled, false);
  assert.equal(merged[0].servedBy, 'paid@example.test');
});

test('a_model_disabled_in_one_catalog_is_enabled_if_another_account_serves_it', () => {
  // This is the case that mattered: the trial account cannot serve Claude
  // Opus 5.5, but a paid account can. The model has to be selectable.
  const merged = mergeCatalogs([
    { models: [{ id: 'claude-opus-5-5-disabled', family: 'claude', disabled: true }] },
    { models: [{ id: 'claude-opus-5-5-disabled', family: 'claude', disabled: false }] }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].disabled, false);
});

test('the_disabled_name_and_the_plain_name_are_one_row', () => {
  // The gateway lists the model as "claude-opus-5-5-disabled"; the agent
  // knows it as "claude-opus-5-5-high". Both describe the same model, so
  // the panel must not show it twice.
  const merged = mergeCatalogs([
    { account: 'trial@example.test', models: [{ id: 'claude-opus-5-5-disabled', family: 'claude', disabled: true }] },
    { account: 'paid@example.test', models: [{ id: 'claude-opus-5-5-high', family: 'claude', disabled: false }] }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'claude-opus-5-5-high');
  assert.equal(merged[0].disabled, false);
});

test('the_catalog_records_which_account_serves_each_model', () => {
  const merged = mergeCatalogs([
    { account: 'trial@example.test', models: [{ id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false }] },
    { account: 'paid@example.test', models: [{ id: 'claude-opus-5-5-disabled', family: 'claude', disabled: false }] }
  ]);

  const claude = merged.find((m) => m.id.startsWith('claude-opus-5-5'));
  assert.equal(claude.servedBy, 'paid@example.test');
});

test('a_model_nobody_can_serve_stays_disabled', () => {
  const merged = mergeCatalogs([
    { account: 'trial@example.test', models: [{ id: 'claude-opus-5-5-disabled', family: 'claude', disabled: true }] }
  ]);

  assert.equal(merged[0].disabled, true);
});

test('the_disabled_suffix_is_stripped_for_the_name_the_agent_knows', () => {
  // The gateway lists a disabled model with a suffix. The agent knows it
  // without one, and would reject the suffixed name outright.
  assert.equal(toAgyModelName('claude-opus-5-5-disabled'), 'claude-opus-5-5-high');
  assert.equal(toAgyModelName('claude-sonnet-5-5-disabled'), 'claude-sonnet-5-5-high');
  assert.equal(toAgyModelName('gemini-4-carbon-disabled'), 'gemini-4-carbon-high');
  assert.equal(toAgyModelName('gemini-4-neon-disabled'), 'gemini-4-neon-high');
});

test('a_model_without_the_suffix_keeps_its_name', () => {
  assert.equal(toAgyModelName('gemini-4-hydrogen-low'), 'gemini-4-hydrogen-low');
});

test('an_empty_catalog_list_is_handled', () => {
  assert.deepEqual(mergeCatalogs([]), []);
  assert.deepEqual(mergeCatalogs(null), []);
});

test('a_catalog_without_models_is_skipped', () => {
  const merged = mergeCatalogs([
    { account: 'a@example.test' },
    { account: 'b@example.test', models: [{ id: 'gemini-4-hydrogen-low', family: 'gemini-flash', disabled: false }] }
  ]);

  assert.equal(merged.length, 1);
});
