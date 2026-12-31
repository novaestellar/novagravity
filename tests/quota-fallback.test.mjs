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

import { accountExhausted, forgetQuotaExhaustion, isDefiniteQuotaRefusal, isQuotaExhausted, isQuotaRefusal, looksLikeQuotaNotice, selectStandbyAccounts, quotaResetAt, rememberQuotaRefusal, REFUSAL_COOLDOWN_FLOOR_MS, REFUSAL_COOLDOWN_CAP_MS } from '../src/data/quota-fallback.mjs';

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

test('an_explanation_quoting_rate_limits_is_not_a_refusal', () => {
  const answer = [
    '1. An API rate limit restricts how many requests a client can send within a given time window.',
    '2. If a client goes past that threshold, the server blocks extra calls and returns a quota exceeded response such as HTTP 429.',
    '3. This protects backend services from overload while prompting clients to wait.'
  ].join('\n');
  assert.equal(isQuotaRefusal(answer), false);
});

test('a_weak_limit_notice_needs_the_account_record_to_confirm_it', () => {
  const weak = 'Quota exceeded. Try again later.';
  assert.equal(isQuotaRefusal(weak), true);
  assert.equal(isDefiniteQuotaRefusal(weak), false, 'a short notice alone must not cut the answer');
  assert.equal(isDefiniteQuotaRefusal('Your AI credits balance is too low to continue.'), true);
  assert.equal(isDefiniteQuotaRefusal('5-hour third-party usage limit reached. Resets in 2h21m25s.'), true);
});

test('the_route_confirms_a_weak_text_refusal_against_the_account_quota', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'openai.mjs'),
    'utf8'
  );
  assert.match(source, /isDefiniteQuotaRefusal\(result\.error\)/, 'only a definite refusal skips the quota check');
  assert.match(source, /servingAccountExhausted/, 'the account record confirms the rest');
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

test('the_route_remembers_which_account_refused', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'openai.mjs'),
    'utf8'
  );

  // Five switches between two accounts in twelve seconds, and the request
  // still failed: the rotation kept coming back to accounts it had left.
  assert.match(source, /rememberQuotaRefusal\(/, 'the refusing account is remembered');
  assert.match(source, /MAX_QUOTA_MOVES/, 'quota moves are bounded');
  // The account moved to is in use, so it must not be a future candidate.
  assert.match(source, /tried\.push\(moved\.email\)/, 'the moved-to account is remembered');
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

// The structured side of the same question: the daemon's quota record for
// the account the CLI is using. The text is Google's to change; the record
// is what the account actually has left.

const snapshotWith = (activeAccount, accounts) => ({
  providers: [{ id: 'agy', active_account: activeAccount, accounts }]
});

const partnerPools = (remaining) => [
  { id: '3p-5h', label: 'Claude and GPT models 5-hour', remaining_pct: remaining },
  { id: '3p-weekly', label: 'Claude and GPT models Weekly', remaining_pct: remaining }
];

test('the_active_account_with_an_empty_partner_pool_is_exhausted', () => {
  const snapshot = snapshotWith('a@example.test', [
    { email: 'a@example.test', eligible: true, pools: partnerPools(0) },
    { email: 'b@example.test', eligible: true, pools: partnerPools(80) }
  ]);

  assert.equal(accountExhausted(snapshot, 'claude-opus-5-5-high'), true);
});

test('a_partner_pool_with_quota_left_is_not_exhausted', () => {
  const snapshot = snapshotWith('a@example.test', [
    { email: 'a@example.test', eligible: true, pools: partnerPools(48) }
  ]);

  assert.equal(accountExhausted(snapshot, 'claude-opus-5-5-high'), false);
});

test('one_empty_pool_is_enough_because_the_model_needs_both', () => {
  const snapshot = snapshotWith('a@example.test', [
    {
      email: 'a@example.test',
      eligible: true,
      pools: [
        { id: '3p-5h', label: 'Claude and GPT models 5-hour', remaining_pct: 0 },
        { id: '3p-weekly', label: 'Claude and GPT models Weekly', remaining_pct: 60 }
      ]
    }
  ]);

  assert.equal(accountExhausted(snapshot, 'claude-opus-5-5-high'), true);
});

test('an_account_without_a_partner_pool_cannot_serve_a_partner_model', () => {
  const snapshot = snapshotWith('trial@example.test', [
    { email: 'trial@example.test', eligible: true, pools: [{ id: 'gemini-weekly', remaining_pct: 90 }] }
  ]);

  assert.equal(accountExhausted(snapshot, 'claude-opus-5-5-high'), true);
  // The same account serves a Gemini model fine.
  assert.equal(accountExhausted(snapshot, 'gemini-4-hydrogen-low'), false);
});

test('a_pool_whose_quota_was_never_observed_is_not_assumed_empty', () => {
  const snapshot = snapshotWith('a@example.test', [
    { email: 'a@example.test', eligible: true, pools: [{ id: '3p-5h', remaining_pct: null }] }
  ]);

  assert.equal(accountExhausted(snapshot, 'claude-opus-5-5-high'), false);
});

test('without_a_snapshot_nothing_is_claimed', () => {
  assert.equal(accountExhausted(null, 'claude-opus-5-5-high'), false);
});

// A refusal names when the window comes back. Two accounts that name the
// same moment look like one window, but aligned windows can still be
// separate quotas, so the rotation does not stop on that alone - it remembers
// the account that refused instead.

test('the_reset_in_a_refusal_is_read_as_an_absolute_moment', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const reset = quotaResetAt('Individual quota reached. Resets in 3h34m38s.', now);
  assert.equal(reset.at, now + (3 * 3600 + 34 * 60 + 38) * 1000);
  assert.equal(reset.precise, true);
  assert.equal(quotaResetAt('no window named here', now), null);
});

test('an_account_that_refused_is_not_a_candidate_until_its_reset', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const reset = quotaResetAt('Resets in 3h34m38s', now);
  rememberQuotaRefusal('a@example.test', reset, now);
  assert.equal(isQuotaExhausted('a@example.test', now + 60_000), true);
  assert.equal(isQuotaExhausted('a@example.test', now + 4 * 3600 * 1000), false, 'the reset ends it');
  assert.equal(isQuotaExhausted('b@example.test', now), false, 'another account is untouched');
  // A vague reset ("Resets in 3h") is still a refusal: it is remembered with
  // its approximate window rather than ignored.
  rememberQuotaRefusal('c@example.test', quotaResetAt('Resets in 3h', now), now);
  assert.equal(isQuotaExhausted('c@example.test', now), true);
  forgetQuotaExhaustion();
});

// The loose detector only flags notice-shaped text; the account record is
// what confirms it.

test('a_limit_notice_in_unknown_words_is_noticed_but_not_confirmed', () => {
  const notice = 'You have reached the maximum allowed usage for this model. Try again later or upgrade your subscription.';
  assert.equal(looksLikeQuotaNotice(notice), true);
  assert.equal(isQuotaRefusal(notice), false, 'the exact classifier does not know this wording');
});

test('a_normal_answer_about_quotas_is_not_a_notice', () => {
  const answer = 'Quota is usually measured per five-hour window. The dashboard shows the remaining percentage for each account and resets when the window rolls over, so you can plan a long task around it.';
  assert.equal(looksLikeQuotaNotice(answer), false);
});

test('an_empty_or_very_long_text_is_not_a_notice', () => {
  assert.equal(looksLikeQuotaNotice(''), false);
  assert.equal(looksLikeQuotaNotice('quota reached ' + 'x'.repeat(600)), false);
});

// A refusal's reset time is unreliable: the daemon's pool numbers were shown
// stale, and the text can name hours. 9router's errorConfig caps a
// provider-reported reset (MAX_RATE_LIMIT_COOLDOWN_MS = 30m) and always
// applies at least a transient floor. novagravity mirrors that so one refusal
// cools the account briefly, then tries it again instead of trusting the text.

test('a_refusal_with_no_parsed_reset_still_cools_the_account_for_a_floor', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  rememberQuotaRefusal('f@example.test', null, now);
  assert.equal(isQuotaExhausted('f@example.test', now + 1000), true, 'a refusal always cools the account, even with no reset named');
  assert.equal(isQuotaExhausted('f@example.test', now + REFUSAL_COOLDOWN_FLOOR_MS + 1), false, 'but only for the short floor, so the account comes back soon');
  forgetQuotaExhaustion();
});

test('a_multi_hour_reset_is_capped_so_one_stale_number_cannot_lock_an_account_out', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  rememberQuotaRefusal('g@example.test', { at: now + 5 * 3600 * 1000, precise: true }, now);
  assert.equal(isQuotaExhausted('g@example.test', now), true);
  assert.equal(
    isQuotaExhausted('g@example.test', now + REFUSAL_COOLDOWN_CAP_MS + 1),
    false,
    'the cap ends the cooldown long before the 5h the text claimed'
  );
  forgetQuotaExhaustion();
});

test('the_route_records_a_refusal_even_when_the_text_names_no_reset', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'openai.mjs'),
    'utf8'
  );
  assert.match(source, /rememberQuotaRefusal\(/, 'the route remembers the refusing account');
  assert.ok(
    !/if \(reset\)\s*\{\s*\n\s*const servedBy/.test(source),
    'remembering a refusal must not be gated on a parsed reset: a refusal with no time still cools the account'
  );
});

// Each Google account has its own Gemini quota (same project, independent
// per-user limits): one account can be exhausted while others are full. So a
// Gemini quota refusal must rotate to an account that still has quota, like
// any other refusal - there is no shared bucket that would make moving futile.

test('the_route_rotates_on_a_gemini_refusal_rather_than_pinning_an_exhausted_account', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'openai.mjs'),
    'utf8'
  );
  // The refusal is remembered and then the request moves: a per-account quota
  // means a full account is waiting. No model-family guard short-circuits it.
  assert.match(source, /rememberQuotaRefusal\(/, 'the refusing account is remembered');
  assert.match(source, /moveToStandby\(model/, 'the refusal leads to a move');
  assert.ok(
    !/modelUsesPartnerQuota/.test(source),
    'no shared-bucket guard: Gemini quota is per-account, so it must rotate'
  );
});

// selectStandbyAccounts turns the daemon snapshot into the accounts worth
// moving to: the serving account and anything the process cooled are out, and
// the fullest account comes first. A low or empty account still sorts last as
// a last resort rather than being excluded, so recovery never strands it - the
// only thing that holds an account out is the time-based cooldown, which
// expires on its own.

const standbySnapshot = [
  { email: 'full-a@example.test', eligible: true, pools: [{ id: 'gemini-weekly', remaining_pct: 100 }, { id: 'gemini-5h', remaining_pct: 100 }] },
  { email: 'low@example.test', eligible: true, pools: [{ id: 'gemini-weekly', remaining_pct: 40 }, { id: 'gemini-5h', remaining_pct: 40 }] },
  { email: 'empty@example.test', eligible: true, pools: [{ id: 'gemini-weekly', remaining_pct: 9 }, { id: 'gemini-5h', remaining_pct: 0 }] },
  { email: 'active@example.test', eligible: true, pools: [{ id: 'gemini-weekly', remaining_pct: 100 }] }
];

test('standby_targets_are_the_other_accounts_fullest_first_and_exclude_the_serving_one', () => {
  const candidates = selectStandbyAccounts(standbySnapshot, 'gemini-helium-high', { activeAccount: 'active@example.test' });
  const emails = candidates.map((c) => c.email);
  assert.ok(!emails.includes('active@example.test'), 'the serving account is not a move target');
  assert.deepEqual(
    emails,
    ['full-a@example.test', 'low@example.test', 'empty@example.test'],
    'fullest first; a near-empty account sorts last but stays a last resort so nothing is stranded'
  );
});

test('a_refused_account_is_skipped_until_its_cooldown_passes_then_returns', () => {
  // The user's question: once the window refills, is the rate-limited account
  // selectable again? Yes - the cooldown is time-based and capped at 30m, so
  // the account comes back on its own, with no dependency on a daemon cache.
  const now = Date.parse('2026-12-31T12:00:00Z');
  rememberQuotaRefusal('full-a@example.test', { at: now + 5 * 3600 * 1000, precise: true }, now);

  const during = selectStandbyAccounts(standbySnapshot, 'gemini-helium-high', { activeAccount: 'active@example.test', now });
  assert.ok(!during.map((c) => c.email).includes('full-a@example.test'), 'a just-refused account is out of rotation');

  const after = selectStandbyAccounts(standbySnapshot, 'gemini-helium-high', { activeAccount: 'active@example.test', now: now + REFUSAL_COOLDOWN_CAP_MS + 1 });
  assert.ok(after.map((c) => c.email).includes('full-a@example.test'), 'it is selectable again once the capped cooldown passes');
  forgetQuotaExhaustion();
});

test('an_account_with_no_measured_quota_is_still_a_candidate', () => {
  // A null pool value means unknown, not empty: it must not be excluded, so a
  // freshly added account stays reachable.
  const candidates = selectStandbyAccounts(
    [{ email: 'unknown@example.test', eligible: true, pools: [{ id: 'gemini-weekly', remaining_pct: null }] }],
    'gemini-helium-high',
    {}
  );
  assert.deepEqual(candidates.map((c) => c.email), ['unknown@example.test']);
});
