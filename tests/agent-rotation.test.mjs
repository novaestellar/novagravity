import test from 'node:test';
import assert from 'node:assert/strict';

import { agentAccountPlan, isPaidAccount, pickAgentAccount } from '../src/data/agent-rotation.mjs';

// In the agent path the credential lives with the official CLI, and the swap
// daemon decides which account is active. So the route's own account
// selection has to agree with the daemon, or the dashboard would show one
// account while the request went out on another.
//
// The daemon's snapshot says which account is active and which ones can
// serve a model. The route asks it, and it asks the daemon to move when the
// active account cannot serve the model.

test('the_daemon_s_active_account_is_the_one_the_route_uses', () => {
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'paid@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true }
      ]
    },
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(plan.account, 'paid@example.test');
  assert.equal(plan.needsSwap, false);
});

test('a_model_only_the_paid_accounts_serve_moves_to_one_of_them', () => {
  // The daemon says the trial account is active, but the Claude and GPT
  // models exist only on the paid accounts. The route has to move to one.
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'trial@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true },
        { email: 'trial@example.test', eligible: true, remainingPct: 99, paid: false }
      ]
    },
    model: 'claude-opus-5-5-high',
    catalog: [
      { id: 'claude-opus-5-5-high', family: 'claude', disabled: false, servedBy: 'paid@example.test' }
    ]
  });

  assert.equal(plan.account, 'paid@example.test');
  assert.equal(plan.needsSwap, true);
});

test('a_model_nobody_can_serve_leaves_the_active_account_alone', () => {
  // Moving would not help, and asking the daemon to move would burn a swap
  // from its budget for nothing.
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'trial@example.test',
      accounts: [{ email: 'trial@example.test', eligible: true, remainingPct: 99, paid: false }]
    },
    model: 'claude-opus-5-5-high'
  });

  assert.equal(plan.needsSwap, false);
  assert.equal(plan.account, 'trial@example.test');
});

test('a_model_the_paid_accounts_carry_moves_off_a_trial_account', () => {
  // The Claude, GPT, Carbon and Neon models exist only on the paid
  // accounts. The agent refuses one of them on a trial account, and the
  // refusal reads as a broken model rather than as a wrong account, so the
  // move has to happen before the request.
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'trial@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true },
        { email: 'trial@example.test', eligible: true, remainingPct: 99, paid: false }
      ]
    },
    model: 'claude-opus-5-5-high'
  });

  assert.equal(plan.account, 'paid@example.test');
  assert.equal(plan.needsSwap, true);
});

test('a_gemini_model_prefers_a_trial_account', () => {
  // Gemini models are carried by the trial accounts too. Serving them from
  // a trial account keeps the paid quota for the Claude and GPT models,
  // which the trial accounts cannot serve at all.
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'paid@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true },
        { email: 'trial@example.test', eligible: true, remainingPct: 99, paid: false }
      ]
    },
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(plan.account, 'trial@example.test');
  assert.equal(plan.needsSwap, true);
});

test('a_gemini_model_stays_put_when_the_trial_account_cannot_serve_it', () => {
  // The daemon marked the trial account ineligible, so moving to it would
  // fail. The paid account serves the model and stays.
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'paid@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true },
        { email: 'trial@example.test', eligible: false, remainingPct: null, paid: false }
      ]
    },
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(plan.account, 'paid@example.test');
  assert.equal(plan.needsSwap, false);
});

test('a_gemini_model_already_on_trial_does_not_move', () => {
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'trial@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true },
        { email: 'trial@example.test', eligible: true, remainingPct: 99, paid: false }
      ]
    },
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(plan.account, 'trial@example.test');
  assert.equal(plan.needsSwap, false);
});

test('among_trial_accounts_the_one_with_the_most_quota_goes_first', () => {
  // Several trial accounts can serve the model. Always taking the first
  // would run it dry while its peers sat idle.
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'paid@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true },
        { email: 'trial-a@example.test', eligible: true, remainingPct: 40, paid: false },
        { email: 'trial-b@example.test', eligible: true, remainingPct: 95, paid: false },
        { email: 'trial-c@example.test', eligible: true, remainingPct: 70, paid: false }
      ]
    },
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(plan.account, 'trial-b@example.test');
  assert.equal(plan.needsSwap, true);
});

test('a_trial_without_a_known_quota_is_not_preferred_over_one_with_a_number', () => {
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'paid@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true },
        { email: 'trial-unknown@example.test', eligible: true, remainingPct: null, paid: false },
        { email: 'trial-known@example.test', eligible: true, remainingPct: 12, paid: false }
      ]
    },
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(plan.account, 'trial-known@example.test');
});

test('an_ineligible_trial_account_is_skipped_even_with_the_most_quota', () => {
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'paid@example.test',
      accounts: [
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true },
        { email: 'trial-gated@example.test', eligible: false, remainingPct: 100, paid: false },
        { email: 'trial-ok@example.test', eligible: true, remainingPct: 30, paid: false }
      ]
    },
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(plan.account, 'trial-ok@example.test');
});

test('no_snapshot_leaves_the_route_to_the_legacy_selection', () => {
  const plan = agentAccountPlan({ snapshot: null, model: 'gemini-4-hydrogen-low' });

  assert.equal(plan.account, null);
  assert.equal(plan.needsSwap, false);
  assert.equal(plan.useSnapshot, false);
});

test('an_ineligible_active_account_is_not_used', () => {
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'gated@example.test',
      accounts: [
        { email: 'gated@example.test', eligible: false, remainingPct: null, paid: false },
        { email: 'paid@example.test', eligible: true, remainingPct: 100, paid: true }
      ]
    },
    model: 'gemini-4-hydrogen-low'
  });

  assert.equal(plan.account, 'paid@example.test');
  assert.equal(plan.needsSwap, true);
});

test('the_pick_prefers_the_account_that_can_serve_the_model', () => {
  const accounts = [
    { email: 'trial@example.test', enabled: true },
    { email: 'paid@example.test', enabled: true }
  ];

  const picked = pickAgentAccount({
    accounts,
    catalog: [
      { id: 'claude-opus-5-5-high', family: 'claude', disabled: false, servedBy: 'paid@example.test' }
    ],
    model: 'claude-opus-5-5-high',
    activeEmail: 'trial@example.test'
  });

  assert.equal(picked.email, 'paid@example.test');
});

test('the_pick_returns_nothing_when_no_account_can_serve_the_model', () => {
  const picked = pickAgentAccount({
    accounts: [{ email: 'trial@example.test', enabled: true }],
    catalog: [
      { id: 'claude-opus-5-5-high', family: 'claude', disabled: false, servedBy: 'paid@example.test' }
    ],
    model: 'claude-opus-5-5-high',
    activeEmail: 'trial@example.test'
  });

  assert.equal(picked, null);
});

// The daemon's snapshot has no `paid` field: it reports the same tier name
// ("Google AI Pro") for a trial and a paid account. The partner pool is what
// tells them apart, and a paid account with an empty partner pool cannot
// serve a Claude or GPT model however full its Gemini pools are.

test('the_paid_account_is_recognized_by_its_partner_pool', () => {
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'trial@example.test',
      accounts: [
        {
          email: 'paid@example.test', eligible: true, remainingPct: 0,
          pools: [{ id: 'gemini-weekly', remaining_pct: 91 }, { id: '3p-5h', remaining_pct: 0 }]
        },
        {
          email: 'trial@example.test', eligible: true, remainingPct: 100,
          pools: [{ id: 'gemini-weekly', remaining_pct: 100 }]
        }
      ]
    },
    model: 'claude-opus-5-5-high'
  });

  assert.equal(plan.account, 'paid@example.test', 'the trial has no partner pool at all');
  assert.equal(plan.needsSwap, true);
});

test('the_paid_account_with_the_most_partner_quota_goes_first', () => {
  // The active paid account has nothing left in its partner pool. Moving to
  // it would refuse, so the other paid account is chosen.
  const plan = agentAccountPlan({
    snapshot: {
      provider: 'agy',
      active: 'paid-empty@example.test',
      accounts: [
        { email: 'paid-empty@example.test', eligible: true, remainingPct: 0, pools: [{ id: '3p-5h', remaining_pct: 0 }] },
        { email: 'paid-ok@example.test', eligible: true, remainingPct: 48.8, pools: [{ id: '3p-weekly', remaining_pct: 48.8 }] }
      ]
    },
    model: 'claude-opus-5-5-high'
  });

  assert.equal(plan.account, 'paid-ok@example.test');
  assert.equal(plan.needsSwap, true);
});

test('a_gemini_pool_does_not_make_an_account_paid', () => {
  assert.equal(isPaidAccount({ pools: [{ id: 'gemini-weekly', remaining_pct: 100 }] }), false);
  assert.equal(isPaidAccount({ pools: [{ id: '3p-weekly', remaining_pct: 10 }] }), true);
  assert.equal(isPaidAccount({ paid: false, pools: [{ id: '3p-weekly', remaining_pct: 10 }] }), false, 'an explicit field wins');
});
