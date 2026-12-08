/**
 * The schedule for the account status check.
 *
 * Google reports an account's real state (suspended, gated behind a
 * verification, or entitled) only when asked. The dashboard used to learn
 * this from inference errors, which meant a ban was discovered only after a
 * request failed, and an unbanned account stayed blocked until someone
 * edited the vault by hand.
 *
 * `loadCodeAssist` answers the same question without spending quota, so the
 * check can run on a timer. This module only decides *when*; the check
 * itself lives in the routes layer.
 *
 * Every account is checked, including a suspended one. That is the point:
 * an account Google unbans has to come back on its own.
 */

/**
 * How often a single account is re-checked.
 *
 * loadCodeAssist is free, but it is still one request per account, so the
 * interval is kept long enough that the traffic looks like a normal IDE
 * rather than a polling loop.
 */
export function statusCheckIntervalMs() {
  return 15 * 60 * 1000;
}

/**
 * Is this account due for a status check?
 */
export function shouldCheckAccount(account, { now = Date.now(), intervalMs = statusCheckIntervalMs() } = {}) {
  if (!account || typeof account !== 'object') return false;
  // Nothing to check without a credential.
  if (!account.refreshToken) return false;

  const checkedAt = account.statusCheckedAt ? Date.parse(account.statusCheckedAt) : NaN;
  if (!Number.isFinite(checkedAt)) return true;

  return now - checkedAt >= intervalMs;
}

/**
 * The accounts that are due for a status check, in vault order.
 */
export function planStatusChecks(accounts, options = {}) {
  if (!Array.isArray(accounts)) return [];
  return accounts.filter((account) => shouldCheckAccount(account, options));
}
