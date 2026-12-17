/**
 * Which account the agent path uses.
 *
 * In the agent path the credential lives with the official CLI, and the swap
 * daemon decides which account is active. So the route's own account
 * selection has to agree with the daemon, or the dashboard would show one
 * account while the request went out on another.
 *
 * The daemon's snapshot says which account is active and which ones can
 * serve a model. The route asks it, and it asks the daemon to move when the
 * active account cannot serve the model.
 */

import { selectAccountForModel } from './model-aware-rotation.mjs';

/**
 * The text that names a partner quota pool.
 *
 * The Claude and GPT models draw from their own pool, and only the paid
 * accounts carry it.
 */
function isPartnerPool(pool) {
  const text = `${pool?.id || ''} ${pool?.label || ''}`.toLowerCase();
  return text.includes('3p-') || text.includes('claude') || text.includes('gpt');
}

/**
 * Whether the daemon's record says the account is a paid one.
 *
 * The snapshot has no `paid` field: the daemon reports a tier name that a
 * trial and a paid account share ("Google AI Pro"). What tells them apart is
 * the partner pool - a trial account has the Gemini pools only. A record
 * that does carry `paid` is trusted over the pool.
 */
export function isPaidAccount(account) {
  if (account?.paid === true) return true;
  if (account?.paid === false) return false;
  const pools = Array.isArray(account?.pools) ? account.pools : [];
  return pools.some(isPartnerPool);
}

/**
 * The partner quota an account has left.
 *
 * A paid account with an empty partner pool cannot serve a Claude or GPT
 * model, however full its Gemini pools are. -1 when the account has no
 * partner pool at all, so it sorts last.
 */
function partnerQuotaOf(account) {
  const pools = Array.isArray(account?.pools) ? account.pools : [];
  const partner = pools.filter(isPartnerPool);
  if (!partner.length) return -1;

  return Math.min(...partner.map((pool) => (
    typeof pool?.remaining_pct === 'number' ? pool.remaining_pct : 100
  )));
}

/**
 * The account the agent path should use.
 *
 * `needsSwap` says whether the daemon has to be asked to move. It is false
 * when no account can serve the model: moving would not help, and it would
 * burn a swap from the daemon's budget for nothing.
 */
export function agentAccountPlan({ snapshot, model = null, catalog = [] } = {}) {
  if (!snapshot || snapshot.available === false || !snapshot.active) {
    return { account: null, needsSwap: false, useSnapshot: false, reason: 'no daemon snapshot' };
  }

  const accounts = Array.isArray(snapshot.accounts) ? snapshot.accounts : [];
  const active = accounts.find((account) => account.email === snapshot.active) || null;

  // An account the daemon already considers ineligible is not used.
  if (active && active.eligible === false) {
    const alternative = accounts.find((account) => account.eligible === true);
    if (!alternative) {
      return { account: snapshot.active, needsSwap: false, useSnapshot: true, reason: 'no eligible account' };
    }
    return { account: alternative.email, needsSwap: true, useSnapshot: true, reason: 'the active account is not eligible' };
  }

  if (model && accounts.length) {
    // The daemon's snapshot says which accounts are paid, and the paid ones
    // carry the models the trial ones do not.
    const paid = accounts.filter((account) => isPaidAccount(account));
    const trial = accounts.filter((account) => !isPaidAccount(account));

    // The models that exist only on the paid accounts.
    const paidOnly = /claude-|gpt-|carbon|neon/i.test(String(model));

    if (paidOnly && paid.length) {
      // The one with the most partner quota goes first: a paid account whose
      // partner pool is empty cannot serve the model, however full its
      // Gemini pools are.
      const ranked = [...paid].sort((a, b) => partnerQuotaOf(b) - partnerQuotaOf(a));
      const target = ranked.find((account) => canServeModel(model, account.email, catalog)) || ranked[0];
      if (target.email !== snapshot.active) {
        return { account: target.email, needsSwap: true, useSnapshot: true, reason: 'the model needs a paid account' };
      }
      return { account: snapshot.active, needsSwap: false, useSnapshot: true, reason: 'the active account is paid' };
    }

    // A model the trial accounts carry too: the trial account goes first,
    // so the paid quota stays for the models only paid accounts serve.
    // A trial account that cannot serve the model (the catalog says so, or
    // the daemon marked it ineligible) is not asked to.
    //
    // Among the trial accounts, the one with the most quota left goes
    // first. Without that, the first in the daemon's order carried every
    // request until it ran dry while its peers sat idle. A tie keeps the
    // daemon's order.
    if (!paidOnly && trial.length) {
      const target = trial
        .filter((account) => account.eligible === true && canServeModel(model, account.email, catalog))
        .sort((a, b) => quotaOf(b) - quotaOf(a))[0] || null;

      if (target && target.email !== snapshot.active) {
        return { account: target.email, needsSwap: true, useSnapshot: true, reason: 'the trial account serves it and keeps the paid quota' };
      }
      if (target) {
        return { account: snapshot.active, needsSwap: false, useSnapshot: true, reason: 'the trial account serves it' };
      }
    }
  }

  return { account: snapshot.active, needsSwap: false, useSnapshot: true, reason: 'the active account serves it' };
}

/**
 * How much quota the daemon says the account has left.
 *
 * An account whose quota was never observed is not preferred over one with
 * a known number: -1 sorts it last, and the daemon's order breaks the tie.
 */
function quotaOf(account) {
  return typeof account?.remainingPct === 'number' ? account.remainingPct : -1;
}

/**
 * Can this account serve the model, according to the catalog?
 *
 * An account the catalog does not mention is assumed able to serve
 * anything, because refusing would make every unknown model fail.
 */
function canServeModel(model, email, catalog) {
  if (!Array.isArray(catalog) || !catalog.length) return true;

  const rows = catalog.filter((row) => row?.id === model);
  if (!rows.length) return true;

  const servedBy = rows.map((row) => String(row.servedBy || '')).filter(Boolean);
  if (!servedBy.length) return true;

  return servedBy.includes(String(email || ''));
}

/**
 * The account to use for this model, out of the ones the route knows.
 *
 * This is the fallback for when the daemon's snapshot says nothing: the
 * route still has a vault, and it still knows which account can serve which
 * model.
 */
export function pickAgentAccount({ accounts = [], catalog = [], model = null, activeEmail = null } = {}) {
  if (!model) {
    const active = accounts.find((account) => String(account.email || '') === String(activeEmail || ''));
    return active || accounts[0] || null;
  }
  return selectAccountForModel({ model, catalog, accounts, activeEmail });
}
