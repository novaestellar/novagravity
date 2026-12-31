import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeSwapAccounts, formatSwapEvent } from '../src/data/swap-summary.mjs';

// The dashboard shows the swap daemon's state: which accounts it knows, how
// much quota each has left, and when it last moved between them.
//
// The daemon is the source of truth for that, so these helpers only shape
// its payload for display.

test('the_accounts_are_listed_with_their_quota_and_eligibility', () => {
  const summary = summarizeSwapAccounts({
    providers: [
      {
        id: 'agy',
        active_account: 'a@example.test',
        health: 'ready',
        accounts: [
          {
            email: 'a@example.test',
            tier: 'Google AI Pro',
            eligible: true,
            health: 'ready',
            remaining_pct: 99.5,
            active: true,
            pools: [{ remaining_pct: 99.5, label: 'Gemini' }]
          },
          {
            email: 'b@example.test',
            tier: 'Google AI Pro - non-paid',
            eligible: false,
            health: 'verify',
            remaining_pct: null,
            active: false,
            pools: []
          }
        ]
      }
    ]
  });

  assert.equal(summary.provider, 'agy');
  assert.equal(summary.active, 'a@example.test');
  assert.equal(summary.health, 'ready');
  assert.equal(summary.accounts.length, 2);
  assert.equal(summary.accounts[0].email, 'a@example.test');
  assert.equal(summary.accounts[0].remainingPct, 99.5);
  assert.equal(summary.accounts[0].eligible, true);
  assert.equal(summary.accounts[1].eligible, false);
  assert.equal(summary.accounts[1].health, 'verify');
});

test('a_missing_provider_is_reported_rather_than_throwing', () => {
  const summary = summarizeSwapAccounts({ providers: [{ id: 'claude' }] });

  assert.equal(summary.provider, null);
  assert.deepEqual(summary.accounts, []);
  assert.equal(summary.available, false);
});

test('an_empty_payload_is_reported_as_unavailable', () => {
  const summary = summarizeSwapAccounts(null);

  assert.equal(summary.available, false);
  assert.equal(summary.accounts.length, 0);
});

test('the_paid_accounts_are_counted_separately_from_the_others', () => {
  // The daemon reports "Google AI Pro" for a paid account and for a trial
  // one. The quota pools are what tell them apart: a paid account carries
  // the buckets for the Claude and GPT models, a trial one does not.
  const summary = summarizeSwapAccounts({
    providers: [
      {
        id: 'agy',
        accounts: [
          {
            email: 'paid@example.test',
            tier: 'Google AI Pro',
            eligible: true,
            remaining_pct: 100,
            pools: [
              { id: 'gemini', label: 'Gemini Models Weekly Limit Remaining', remaining_pct: 100 },
              { id: 'gemini5h', label: 'Gemini Models Five Hour Limit Remaining', remaining_pct: 100 },
              { id: 'claude', label: 'Claude and GPT models Weekly Limit Remaining', remaining_pct: 100 },
              { id: 'claude5h', label: 'Claude and GPT models Five Hour Limit Remaining', remaining_pct: 100 }
            ]
          },
          {
            email: 'trial@example.test',
            tier: 'Google AI Pro',
            eligible: true,
            remaining_pct: 99,
            pools: [
              { id: 'gemini', label: 'Gemini Models Weekly Limit Remaining', remaining_pct: 99 },
              { id: 'gemini5h', label: 'Gemini Models Five Hour Limit Remaining', remaining_pct: 100 }
            ]
          }
        ]
      }
    ]
  });

  assert.equal(summary.paidCount, 1);
  assert.equal(summary.trialCount, 1);
  assert.equal(summary.accounts[0].paid, true);
  assert.equal(summary.accounts[1].paid, false);
});

test('an_account_with_no_pools_is_not_counted_as_paid', () => {
  // A gated account has no pools at all. Counting it as paid would claim
  // entitlements it cannot use.
  const summary = summarizeSwapAccounts({
    providers: [
      {
        id: 'agy',
        accounts: [
          { email: 'gated@example.test', tier: '', eligible: false, health: 'verify', remaining_pct: null, pools: [] }
        ]
      }
    ]
  });

  assert.equal(summary.paidCount, 0);
  assert.equal(summary.trialCount, 0);
  assert.equal(summary.accounts[0].paid, false);
});

test('a_swap_event_is_formatted_for_the_log', () => {
  const formatted = formatSwapEvent({
    at: '2026-12-08T12:00:00Z',
    kind: 'switch',
    email: 'a@example.test'
  });

  assert.ok(formatted.at);
  assert.ok(formatted.email);
  assert.ok(formatted.kind);
});

test('a_swap_event_without_a_timestamp_is_still_formatted', () => {
  const formatted = formatSwapEvent({ kind: 'switch', email: 'a@example.test' });

  assert.ok(formatted.email);
  assert.ok(formatted.kind);
});

test('the_events_are_newest_first', () => {
  const summary = summarizeSwapAccounts({
    providers: [{ id: 'agy', accounts: [] }],
    events: [
      { at: '2026-12-08T12:00:00Z', kind: 'switch', email: 'old@example.test' },
      { at: '2026-12-08T13:00:00Z', kind: 'switch', email: 'new@example.test' }
    ]
  });

  assert.equal(summary.events.length, 2);
  assert.equal(summary.events[0].email, 'new@example.test');
});

test('the_summary_carries_the_daemon_observed_time_so_a_stale_number_can_be_labelled', () => {
  // The per-account quota is the daemon's cached number. The panel needs to
  // know when the cache was taken, so a 100% from a 14h-old snapshot does not
  // read as live.
  const summary = summarizeSwapAccounts({
    providers: [{ id: 'agy', observed_at: '2026-12-30T12:43:00Z', accounts: [] }]
  });
  assert.equal(summary.observedAt, '2026-12-30T12:43:00Z');
});

test('a_missing_observed_time_is_null_rather_than_undefined', () => {
  const summary = summarizeSwapAccounts({ providers: [{ id: 'agy', accounts: [] }] });
  assert.equal(summary.observedAt, null);
});

test('an_account_with_a_null_tier_does_not_break_the_summary', () => {
  // The daemon reports an empty tier for an account it cannot classify.
  const summary = summarizeSwapAccounts({
    providers: [
      {
        id: 'agy',
        accounts: [{ email: 'x@example.test', tier: null, eligible: true, remaining_pct: 100, pools: [] }]
      }
    ]
  });

  assert.equal(summary.accounts[0].tier, null);
  assert.equal(summary.accounts[0].paid, false);
});
