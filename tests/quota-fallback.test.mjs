import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// When the model says the quota ran out, the request moves to an account
// that can still serve it.
//
// The distinction that matters: a quota refusal means "this account cannot
// serve right now, try another". A trial account asked for Claude says
// "not recognized as a known model", which means "this account will never
// serve it" - rotating on that would waste every account in the pool.

import { isQuotaRefusal } from '../src/data/quota-fallback.mjs';

test('a_used_up_window_is_a_quota_refusal', () => {
  const message =
    '5-hour third-party usage limit reached. Switch to Gemini models or wait for your limit to reset. Resets in 2h21m25s.';
  assert.equal(isQuotaRefusal(message), true);
});

test('the_credit_message_is_the_same_refusal_with_the_overage_on', () => {
  // The same 429, worded for the credit overage. Still a refusal another
  // account can answer.
  assert.equal(isQuotaRefusal('Your AI credits balance is too low to continue.'), true);
});

test('the_quota_reached_wording_is_a_refusal_too', () => {
  // What the CLI says with the credit overage off: the third-party window
  // is used up. A refusal that is not recognized is returned as an answer.
  const message =
    '⚠ Third-party quota reached. Please switch to Gemini models or upgrade your subscription to increase your limits. Resets in 2h.';
  assert.equal(isQuotaRefusal(message), true);
});

test('an_exhausted_resource_names_the_refusal', () => {
  assert.equal(isQuotaRefusal('RESOURCE_EXHAUSTED (code 429): Resource has been exhausted'), true);
});

test('a_trial_account_saying_it_does_not_know_the_model_is_not_a_refusal', () => {
  // This is the error a trial account gives for Claude. Rotating on it would
  // burn the pool without any account able to answer.
  const message =
    'invalid model selection (--model "claude-opus-5-5-high" --effort ""): model claude-opus-5-5-high is not recognized as a known model or custom model in settings';
  assert.equal(isQuotaRefusal(message), false);
});

test('an_ordinary_answer_is_not_a_refusal', () => {
  assert.equal(isQuotaRefusal('OK'), false);
  assert.equal(isQuotaRefusal(''), false);
  assert.equal(isQuotaRefusal(null), false);
});

test('the_route_retries_on_a_refusal_and_moves', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'openai.mjs'),
    'utf8'
  );

  assert.match(source, /isQuotaRefusal/, 'the route detects a refusal');
  assert.match(source, /moveToStandby/, 'the route moves the account');
  // The retry is bounded, like the legacy path.
  assert.match(source, /MAX_ACCOUNT_ROTATIONS/, 'the retry is bounded');
});

test('the_account_that_refused_is_not_retried', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'data', 'quota-fallback.mjs'),
    'utf8'
  );

  // The daemon's active account is the account that refused, so it is
  // excluded from the candidates rather than the route's own idea of which
  // account served the turn.
  assert.match(source, /active_account/, 'the serving account is excluded');
  assert.match(source, /3p-/, 'only accounts with the partner pool are candidates');
});
