/**
 * What to do when the model says the quota ran out.
 *
 * The Claude and GPT models live on the paid accounts only, and each paid
 * account has its own five-hour window for them. When that window is used
 * up, Google answers with a rate limit that names the reset, and the
 * request has to go to the other account that can serve the model.
 *
 * The daemon would do that on its own, but it only does it for the agent
 * panes it supervises, and there are none here: the supervisor needs a
 * helper binary that is not installed. So the route does the move itself.
 *
 * Two things make the move safe:
 *
 *   - Only the accounts that can serve the model are considered. A trial
 *     account cannot serve Claude at all - the CLI says so plainly - so
 *     sending the request there would waste a turn and confuse the answer.
 *
 *   - The account that failed is remembered, so the retry does not go back
 *     to it.
 */

import { fetchAccountSnapshot, switchAccount } from './agy-swap-client.mjs';

/**
 * Does this answer mean the quota ran out?
 *
 * Two different messages mean it, and they mean different things:
 *
 *   "5-hour third-party usage limit reached ... Resets in 2h21m" is the
 *   plain answer: this account's window for the partner models is used up
 *   and it comes back on its own.
 *
 *   "Your AI credits balance is too low" is what the same refusal looks
 *   like when the credit overage is switched on: the CLI tries to pay for
 *   the overage from the credits, finds none, and says so. It is still a
 *   refusal to serve, and another account would answer it.
 *
 * So both are a quota refusal, and both are answered by moving.
 */
export function isQuotaRefusal(text) {
  const message = String(text || '').toLowerCase();
  if (!message) return false;

  return (
    message.includes('usage limit reached') ||
    message.includes('third-party quota') ||
    message.includes('quota reached') ||
    message.includes('switch to gemini models') ||
    message.includes('resource_exhausted') ||
    message.includes('credits balance is too low') ||
    message.includes('quota exceeded') ||
    message.includes('rate limit') ||
    message.includes('resource has been exhausted')
  );
}

/**
 * Can this account serve the model?
 *
 * The daemon's account records carry the quota pools, and the partner
 * models have their own pool. An account without it cannot serve the
 * model at all: the CLI says "not recognized as a known model" rather
 * than a rate limit.
 */
function canServe(account, model) {
  const pools = Array.isArray(account?.pools) ? account.pools : [];
  const name = String(model || '').toLowerCase();

  const wantsPartner = name.includes('claude') || name.includes('gpt') || name.includes('argon');
  if (!wantsPartner) return pools.length > 0 || account?.eligible !== false;

  const hasPartnerPool = pools.some((pool) => {
    const text = `${pool?.id || ''} ${pool?.label || ''}`.toLowerCase();
    return text.includes('3p-') || text.includes('claude') || text.includes('gpt');
  });

  return hasPartnerPool;
}

/**
 * The accounts that could serve this model instead of the one that failed.
 */
export async function standbyAccountsFor(model, { exclude = [] } = {}) {
  const snapshot = await fetchAccountSnapshot().catch(() => null);
  const provider = (snapshot?.providers || []).find((entry) => entry.id === 'agy');
  const accounts = Array.isArray(provider?.accounts) ? provider.accounts : [];

  // The account that is serving is the one that just refused, so it is
  // excluded by the daemon's own record rather than by the route's idea of
  // which account served the turn. The route's `currentAccount` comes from
  // the latency pick, which is not always the account the CLI used.
  const excluded = new Set(exclude.map((email) => String(email).toLowerCase()));
  if (provider?.active_account) excluded.add(String(provider.active_account).toLowerCase());

  return accounts
    .filter((account) => {
      if (!account?.email) return false;
      if (account.eligible === false) return false;
      if (excluded.has(String(account.email).toLowerCase())) return false;
      return canServe(account, model);
    })
    .map((account) => ({
      email: account.email,
      pools: (account.pools || []).map((pool) => ({
        id: pool.id,
        remainingPct: pool.remaining_pct ?? null,
        resetAt: pool.reset_at || null
      }))
    }))
    // The one with the most left goes first: it is the one least likely to
    // run out during the request.
    .sort((a, b) => {
      const lowest = (entry) => Math.min(
        ...entry.pools.map((pool) => (typeof pool.remainingPct === 'number' ? pool.remainingPct : 100))
      );
      return lowest(b) - lowest(a);
    });
}

/**
 * The account the CLI is actually using.
 *
 * In the agent path the daemon owns the credential, so the daemon's active
 * account is the one that served the request. The route's own pick is a
 * latency choice and can name a different account, which made the activity
 * log credit the wrong one.
 */
export async function servingAccount(fallbackEmail = null) {
  const snapshot = await fetchAccountSnapshot().catch(() => null);
  const provider = (snapshot?.providers || []).find((entry) => entry.id === 'agy');
  return provider?.active_account || fallbackEmail;
}

/**
 * Move to another account that can serve the model.
 *
 * Returns the account it moved to, or null when there was nowhere to go.
 */
export async function moveToStandby(model, { exclude = [] } = {}) {
  const candidates = await standbyAccountsFor(model, { exclude });
  if (!candidates.length) return null;

  const target = candidates[0];
  const result = await switchAccount(target.email).catch(() => null);

  if (!result || result.switched === false) return null;

  return { email: target.email, pools: target.pools };
}
