/**
 * Account status derived from Google's own metadata.
 *
 * The dashboard used to show two things per account: enabled, and a block
 * flag that was written once and never re-validated. That is how a ToS ban
 * kept rendering as healthy, and how an account Google unbanned kept
 * rendering as banned forever.
 *
 * `loadCodeAssist` is the same metadata endpoint the plugin already calls
 * for tier display. It costs no quota and no inference, so it can run on a
 * timer for every account and answer three questions at once:
 *
 *   - is the account suspended (a real ToS ban) or only gated behind a
 *     verification the owner can complete in a browser?
 *   - is the account a paid subscription or a trial?
 *   - what is the account still entitled to call?
 *
 * The tier id cannot answer the paid-versus-trial question: a paid account
 * and a trial account both carry `g1-pro-tier`. Only the tier *name* tells
 * them apart, so that is what this module keys off.
 */

// A reason code that means Google disabled the account. These are distinct
// from a verification gate, which the owner can clear in a browser.
const SUSPENDED_REASONS = new Set([
  'TOS_VIOLATION',
  'SUSPENDED',
  'BANNED',
  'DISABLED',
  'POLICY_VIOLATION'
]);

const VERIFY_REASONS = ['VALIDATION', 'VERIF'];

/**
 * Is this reason code a suspension (an account Google will not serve) rather
 * than a verification gate (an account the owner can still restore)?
 */
export function isAccountSuspendedReason(reason) {
  const code = String(reason || '').trim().toUpperCase();
  if (!code) return false;
  if (SUSPENDED_REASONS.has(code)) return true;
  return SUSPENDED_REASONS.has(code.split(/[_\s-]+/)[0]);
}

/**
 * Is this reason code a verification gate?
 */
export function isAccountVerifyReason(reason) {
  const code = String(reason || '').trim().toUpperCase();
  if (!code) return false;
  return VERIFY_REASONS.some((needle) => code.includes(needle));
}

/**
 * Classify the subscription tier of a loadCodeAssist payload.
 *
 * Returns 'full-pro' for a paid subscription, 'trial' for a trial or
 * non-paid Pro, 'free' when there is no paid tier at all.
 */
export function classifyTier(assist) {
  const paidName = String(assist?.paidTier?.name || '');
  if (!paidName) return 'free';
  if (!/pro/i.test(paidName)) return 'free';
  // The paid name has no "Trial" and no "non-paid" marker.
  if (/trial|non-?paid/i.test(paidName)) return 'trial';
  return 'full-pro';
}

/**
 * Derive the account status from a loadCodeAssist payload.
 *
 * `state` is one of:
 *   - 'ok'        the account is serving and entitled
 *   - 'verify'    the owner has to verify the account in a browser
 *   - 'suspended' Google disabled the account
 */
export function accountStatusFromAssist(assist) {
  const ineligible = Array.isArray(assist?.ineligibleTiers) ? assist.ineligibleTiers : [];

  // Suspension wins over verification: a banned account that also lists a
  // verification gate is still banned.
  const suspended = ineligible.find((t) => isAccountSuspendedReason(t?.reasonCode));
  const verify = ineligible.find((t) => isAccountVerifyReason(t?.reasonCode));

  const paidTier = assist?.paidTier || null;
  const currentTier = assist?.currentTier || null;
  const tierClass = classifyTier(assist);

  const verificationUrl =
    (verify?.url || assist?.manageSubscriptionUri || assist?.upgradeSubscriptionUri || null);

  if (suspended) {
    return {
      state: 'suspended',
      blockedReason: 'TOS_VIOLATION',
      tier: tierClass,
      paidTier: paidTier?.name || null,
      paidTierId: paidTier?.id || null,
      currentTier: currentTier?.name || null,
      currentTierId: currentTier?.id || null,
      verificationUrl: null,
      ineligibleTiers: ineligible.map((t) => t?.reasonCode || null).filter(Boolean)
    };
  }

  if (verify) {
    return {
      state: 'verify',
      blockedReason: 'VALIDATION_REQUIRED',
      tier: tierClass,
      paidTier: paidTier?.name || null,
      paidTierId: paidTier?.id || null,
      currentTier: currentTier?.name || null,
      currentTierId: currentTier?.id || null,
      verificationUrl,
      ineligibleTiers: ineligible.map((t) => t?.reasonCode || null).filter(Boolean)
    };
  }

  return {
    state: 'ok',
    blockedReason: undefined,
    tier: tierClass,
    paidTier: paidTier?.name || null,
    paidTierId: paidTier?.id || null,
    currentTier: currentTier?.name || null,
    currentTierId: currentTier?.id || null,
    verificationUrl: null,
    ineligibleTiers: []
  };
}

/**
 * Fold a derived status into the persisted account.
 *
 * A clean status clears a stale block flag: the flag was write-once, so an
 * account Google unbanned kept rendering as banned forever.
 *
 * A verification gate keeps the account enabled. It is a task for the owner,
 * not a ban, and disabling the account would take capacity away for a
 * problem a browser click fixes.
 *
 * A suspension disables the account. That survives restarts, and it is never
 * retried until the owner resolves it outside the dashboard.
 */
export function applyAccountStatus(account, status, { now = Date.now() } = {}) {
  if (!account || !status) return account;

  const checkedAt = new Date(now).toISOString();

  account.tierClass = status.tier;
  account.subscriptionStatus =
    status.tier === 'full-pro' ? 'paid' : status.tier === 'trial' ? 'trial' : 'free';
  if (status.paidTier) account.paidTier = status.paidTier;
  if (status.paidTierId) account.paidTierId = status.paidTierId;
  if (status.currentTier) account.currentTier = status.currentTier;
  if (status.currentTierId) account.currentTierId = status.currentTierId;
  account.statusCheckedAt = checkedAt;
  account.statusState = status.state;

  if (status.state === 'suspended') {
    account.blockedReason = 'TOS_VIOLATION';
    account.blockedAt = now;
    account.enabled = false;
    delete account.verificationRequired;
    delete account.verificationRequiredAt;
    delete account.verificationRequiredReason;
    delete account.verificationUrl;
    return account;
  }

  if (status.state === 'verify') {
    account.blockedReason = 'VALIDATION_REQUIRED';
    account.blockedAt = now;
    account.verificationRequired = true;
    account.verificationRequiredAt = checkedAt;
    account.verificationRequiredReason = 'VALIDATION_REQUIRED';
    if (status.verificationUrl) account.verificationUrl = status.verificationUrl;
    // A verification gate is not a ban. Keep the account selectable.
    if (account.enabled === false && account.blockedReason === 'VALIDATION_REQUIRED') {
      account.enabled = true;
    }
    return account;
  }

  // Clean. Clear every gate flag so a resolved account becomes usable again.
  delete account.blockedReason;
  delete account.blockedAt;
  delete account.verificationRequired;
  delete account.verificationRequiredAt;
  delete account.verificationRequiredReason;
  delete account.verificationUrl;
  account.enabled = true;

  return account;
}
