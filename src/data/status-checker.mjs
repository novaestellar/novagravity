/**
 * The account status check.
 *
 * The dashboard used to learn an account's state from inference errors: a
 * ToS ban was discovered only after a request came back 403, and an account
 * Google unbanned kept its stale ban flag until someone edited the vault by
 * hand.
 *
 * Google already answers the question without spending quota. `loadCodeAssist`
 * reports the account's tier, its paid tier, and any tier the account is
 * ineligible for - and that ineligibility list is where a suspension and a
 * verification gate are told apart.
 *
 * The check runs every account on a timer, including suspended ones. An
 * account Google unbans has to come back on its own.
 *
 * The Google calls are injected so the rules stay provable without a live
 * account.
 */

import { accountStatusFromAssist, applyAccountStatus } from './account-status.mjs';
import { planStatusChecks, statusCheckIntervalMs } from './status-scheduler.mjs';

/**
 * Check every account that is due and fold the result into the vault.
 *
 * `refreshToken(email)` returns an access token or throws.
 * `loadAssist(token, email)` returns the loadCodeAssist payload.
 */
export async function checkAccountStatuses(vault, {
  refreshToken,
  loadAssist,
  now = Date.now(),
  intervalMs = statusCheckIntervalMs()
} = {}) {
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  const due = planStatusChecks(accounts, { now, intervalMs });
  const results = [];

  for (const account of due) {
    const email = account.email || account.id || null;

    let token = null;
    try {
      token = await refreshToken(email, account);
    } catch (error) {
      const code = error?.code || error?.message || 'unknown';
      // invalid_grant means the credential is gone, not that the account was
      // banned. The two need different fixes, so they stay different states.
      const state = String(code).includes('invalid_grant') ? 'credential-dead' : 'probe-error';
      account.statusCheckedAt = new Date(now).toISOString();
      account.statusState = state;
      results.push({ email, state, error: String(code).slice(0, 200) });
      continue;
    }

    let payload = null;
    try {
      payload = await loadAssist(token, email);
    } catch (error) {
      account.statusCheckedAt = new Date(now).toISOString();
      account.statusState = 'probe-error';
      results.push({ email, state: 'probe-error', error: String(error?.message || error).slice(0, 200) });
      continue;
    }

    const status = accountStatusFromAssist(payload);
    applyAccountStatus(account, status, { now });
    results.push({
      email,
      state: status.state,
      tier: status.tier,
      paidTier: status.paidTier,
      blockedReason: status.blockedReason || null,
      verificationUrl: status.verificationUrl || null
    });
  }

  return { checked: results.length, accounts: results, at: new Date(now).toISOString() };
}

/**
 * Count the states a check saw, so the dashboard can show "1 suspended,
 * 2 trial, 3 paid" without walking the account list itself.
 */
export function summarizeStatusCheck(result) {
  const accounts = Array.isArray(result?.accounts) ? result.accounts : [];
  const summary = {
    total: accounts.length,
    ok: 0,
    verify: 0,
    suspended: 0,
    'credential-dead': 0,
    'probe-error': 0,
    paid: 0,
    trial: 0,
    free: 0
  };

  for (const account of accounts) {
    if (account.state in summary) summary[account.state] += 1;
    if (account.tier === 'full-pro') summary.paid += 1;
    else if (account.tier === 'trial') summary.trial += 1;
    else if (account.tier === 'free') summary.free += 1;
  }

  return summary;
}
