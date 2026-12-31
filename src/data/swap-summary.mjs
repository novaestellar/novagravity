/**
 * The shape of the swap daemon's state for the dashboard.
 *
 * agy-swap owns the multi-account decision: which account is active, how
 * much quota each has left, whether it is still eligible, and when it last
 * moved. The dashboard shows that state rather than keeping a second copy
 * of it, so the two can never disagree.
 *
 * These helpers only reshape the daemon's payload for display. They do not
 * decide anything.
 */

/**
 * Is this account a paid one?
 *
 * The daemon reports the same tier name, "Google AI Pro", for a paid account
 * and for a trial one. The quota pools are what tell them apart: a paid
 * account carries the buckets for the Claude and GPT models, a trial one
 * does not.
 *
 * An account with no pools at all is gated, so it is counted as neither.
 */
function isPaidAccount(account) {
  const pools = Array.isArray(account?.pools) ? account.pools : [];
  if (!pools.length) return false;
  return pools.some((pool) => /claude|gpt/i.test(String(pool?.label || '')));
}

/**
 * Summarize the daemon's snapshot for the dashboard.
 */
export function summarizeSwapAccounts(payload) {
  const providers = Array.isArray(payload?.providers) ? payload.providers : [];
  const provider = providers.find((p) => p.id === 'agy') || null;

  if (!provider) {
    return {
      available: false,
      provider: null,
      active: null,
      health: null,
      accounts: [],
      events: [],
      paidCount: 0,
      trialCount: 0
    };
  }

  const rawAccounts = Array.isArray(provider.accounts) ? provider.accounts : [];
  const accounts = rawAccounts.map((account) => {
    const pools = Array.isArray(account.pools) ? account.pools : [];
    return {
      email: account.email || account.id || null,
      label: account.label || null,
      tier: account.tier || null,
      eligible: account.eligible === true,
      health: account.health || 'unknown',
      remainingPct: typeof account.remaining_pct === 'number' ? account.remaining_pct : null,
      active: account.active === true,
      slot: typeof account.slot === 'number' ? account.slot : null,
      pools,
      poolCount: pools.length,
      paid: isPaidAccount(account),
      warnings: Array.isArray(account.warnings) ? account.warnings : []
    };
  });

  const rawEvents = Array.isArray(payload?.events) ? payload.events : [];
  // Newest first: the log is read from the top down.
  const events = rawEvents
    .map(formatSwapEvent)
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));

  return {
    available: true,
    provider: provider.id,
    active: provider.active_account || null,
    health: provider.health || 'unknown',
    remainingPct: typeof provider.remaining_pct === 'number' ? provider.remaining_pct : null,
    earliestResetAt: provider.earliest_reset_at || null,
    // When the daemon last measured the quota. The per-account numbers are
    // this snapshot, so the panel labels them with its age: a 100% from a
    // stale cache must not read as live.
    observedAt: provider.observed_at || null,
    accounts,
    events,
    paidCount: accounts.filter((a) => a.paid).length,
    trialCount: accounts.filter((a) => !a.paid && a.poolCount > 0).length
  };
}

/**
 * Format one swap event for the log.
 */
export function formatSwapEvent(event) {
  return {
    at: event?.at || null,
    kind: event?.kind || 'switch',
    email: event?.email || null,
    from: event?.from || null,
    to: event?.to || null,
    reason: event?.reason || null
  };
}
