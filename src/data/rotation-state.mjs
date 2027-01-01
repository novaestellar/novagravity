/**
 * Who is serving now, and who takes over when the quota runs low.
 *
 * The daemon moves between accounts on its own, and until now the only way
 * to see that happen was to read the log. The panel showed the active
 * account and each account's quota, but not the two things that make the
 * switching legible:
 *
 *   - how close the active account is to the point where the daemon moves
 *   - which account it would move to
 *
 * The daemon knows both. Its forecast lists every account with the quota
 * that is left in the group it serves, and its policy says the rule it
 * follows: it switches out when the quota drops below `switch_out_pct`,
 * and it prefers an account of the same tier that has more than
 * `switch_in_pct` left.
 *
 * So the standby is worked out from the same numbers the daemon uses,
 * rather than a guess of its own. When the panel says which account takes
 * over, it is the one the daemon would pick.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { callAgySwap, fetchAccountSnapshot } from './agy-swap-client.mjs';
import { checkAgyKeyring } from './agy-keyring.mjs';

/**
 * The daemon's policy, read from its own configuration file.
 *
 * The defaults are the ones the daemon ships with, so a missing file
 * still produces a usable answer.
 */
export async function readAutoSwapPolicy() {
  const file = path.join(
    process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini'),
    'agy-swap',
    'config.json'
  );

  let config = null;
  try {
    config = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    config = null;
  }

  const autoSwap = config?.auto_swap && typeof config.auto_swap === 'object' ? config.auto_swap : {};

  return {
    enabled: autoSwap.enabled === true,
    switchOutPct: typeof autoSwap.switch_out_pct === 'number' ? autoSwap.switch_out_pct : 5,
    switchInPct: typeof autoSwap.switch_in_pct === 'number' ? autoSwap.switch_in_pct : 25,
    tierPolicy: autoSwap.tier_policy || 'same-tier-first',
    mode: autoSwap.mode || 'turn-boundary',
    maxSwapsPerHour: typeof autoSwap.max_swaps_per_hour === 'number' ? autoSwap.max_swaps_per_hour : null,
    maxSwapsPerDay: typeof autoSwap.max_swaps_per_day === 'number' ? autoSwap.max_swaps_per_day : null,
    path: file,
    fileExists: config !== null
  };
}

/**
 * The quota group an account serves.
 *
 * A paid account carries the Claude and GPT pools, and a trial one does
 * not. The group is what decides whether an account can take over for
 * another: the daemon prefers the same tier, and the group is the tier's
 * fingerprint in the quota.
 *
 * The pool ids are `gemini-*` and `3p-*`, which say nothing on their own;
 * the label is what names the group ("Claude and GPT models ..."). The
 * label is matched, with the id as the fallback.
 */
function accountGroup(account) {
  const pools = Array.isArray(account?.pools) ? account.pools : [];
  const thirdParty = pools.some((pool) => {
    const text = `${pool?.label || ''} ${pool?.id || ''}`;
    return /claude|gpt|3p-/i.test(text);
  });
  return thirdParty ? 'Claude/GPT' : 'Gemini';
}

/**
 * The lowest quota of an account.
 *
 * This is the number that matters for the switch: the daemon moves when
 * the account runs out, and the quota that runs out first is the one to
 * watch.
 */
function lowestQuota(account) {
  const pools = Array.isArray(account?.pools) ? account.pools : [];
  const values = pools
    .map((pool) => (typeof pool.remaining_pct === 'number' ? pool.remaining_pct : null))
    .filter((value) => value !== null);
  return values.length ? Math.min(...values) : null;
}

/**
 * Who is serving, who stands by, and how close the switch is.
 */
export async function describeRotation({ keyringCheck = checkAgyKeyring } = {}) {
  const snapshot = await fetchAccountSnapshot().catch(() => null);
  const history = await callAgySwap({ path: '/v1/history' }).catch(() => null);
  const policy = await readAutoSwapPolicy();
  // A sticky keyring pin freezes rotation regardless of the daemon's swaps, so
  // the panel says so even when the daemon itself looks healthy. A read failure
  // is treated as "no pin" so the check can never take the panel down.
  const keyring = await keyringCheck().catch(() => ({ stuck: false, target: null, hint: null }));

  const provider = (snapshot?.providers || []).find((entry) => entry.id === 'agy');
  if (!provider) {
    return { ok: false, error: 'the swap daemon is not running', policy, keyring };
  }

  const accounts = (provider.accounts || []).filter((account) => account?.email);
  const active = accounts.find((account) => account.active === true) || null;
  const activeEmail = provider.active_account || null;

  const activeGroup = active ? accountGroup(active) : null;
  const activeRemaining = active ? lowestQuota(active) : null;

  // The standby: the account the daemon would move to.
  //
  // The rule is the daemon's own: the same group first, and only an
  // account with more than switch_in_pct left. When no account of the
  // same group qualifies, any eligible account with quota does - which is
  // what the daemon falls back to rather than leave the request unserved.
  const eligible = accounts.filter((account) => account.eligible !== false && account.active !== true);
  const sameGroup = eligible.filter((account) => accountGroup(account) === activeGroup);
  const otherGroup = eligible.filter((account) => accountGroup(account) !== activeGroup);

  const qualifies = (account) => {
    const remaining = lowestQuota(account);
    return remaining !== null && remaining >= policy.switchInPct;
  };

  const standby = sameGroup.find(qualifies) || otherGroup.find(qualifies) || null;

  // How close the switch is. The daemon moves when the active account
  // drops below switch_out_pct, so the gap to that line is the distance
  // the switch has left to travel.
  const switchAt = policy.switchOutPct;
  const gap = activeRemaining === null ? null : activeRemaining - switchAt;

  const recentSwitches = (history?.events || [])
    .filter((event) => event?.kind === 'switch')
    .slice(0, 8)
    .map((event) => ({ at: event.at, email: event.email }));

  return {
    ok: true,
    policy,
    keyring,
    active: activeEmail
      ? {
          email: activeEmail,
          group: activeGroup,
          remainingPct: activeRemaining,
          pools: (active.pools || []).map((pool) => ({
            id: pool.id,
            label: pool.label,
            remainingPct: pool.remaining_pct ?? null,
            resetAt: pool.reset_at || null
          }))
        }
      : null,
    standby: standby
      ? {
          email: standby.email,
          group: accountGroup(standby),
          remainingPct: lowestQuota(standby),
          sameGroup: accountGroup(standby) === activeGroup
        }
      : null,
    switchAtPct: switchAt,
    // The percentage points left before the daemon moves.
    gapToSwitchPct: gap === null ? null : Number(gap.toFixed(2)),
    // True when the active account is already below the line.
    switchDue: gap !== null && gap <= 0,
    // The accounts in the order the daemon would consider them.
    candidates: eligible
      .map((account) => ({
        email: account.email,
        group: accountGroup(account),
        remainingPct: lowestQuota(account),
        sameGroup: accountGroup(account) === activeGroup,
        slot: account.slot ?? null
      }))
      .sort((a, b) => {
        if (a.sameGroup !== b.sameGroup) return a.sameGroup ? -1 : 1;
        return (b.remainingPct ?? -1) - (a.remainingPct ?? -1);
      }),
    recentSwitches,
    observedAt: provider.observed_at || null
  };
}
