/**
 * The model catalog, as the union of what the accounts can serve.
 *
 * The catalog used to come from the active account alone. That account is
 * often a trial one, so the models a paid account can serve - Claude Opus
 * 5.5, Claude Sonnet 5.5, Gemini 4 Carbon, Gemini 4 Neon - showed up as
 * disabled, and the Overview never listed them. The panel then looked like
 * the paid entitlements did not exist.
 *
 * The catalog has to be the union: a model is selectable when *any* account
 * can serve it, and the account that serves it is recorded so the panel can
 * say which one.
 */

/**
 * The name the agent knows a model by.
 *
 * The gateway lists a model that is not generally available with a
 * "-disabled" suffix. The agent knows it without the suffix and with an
 * effort level, and it rejects the suffixed name outright.
 */
export function toAgyModelName(id) {
  const name = String(id || '');
  if (!name.endsWith('-disabled')) return name;

  const base = name.slice(0, -'-disabled'.length);
  if (base === 'claude-opus-5-5') return 'claude-opus-5-5-high';
  if (base === 'claude-sonnet-5-5') return 'claude-sonnet-5-5-high';
  if (base === 'gemini-4-carbon') return 'gemini-4-carbon-high';
  if (base === 'gemini-4-neon') return 'gemini-4-neon-high';
  return base;
}

// The gateway and the agent name a few models differently:
//
//   gateway  claude-opus-5-5-disabled     agent  claude-opus-5-5-high
//   gateway  gemini-4-carbon-disabled     agent  gemini-4-carbon-high
//   gateway  gemini-4-carbon-high        agent  gemini-4-carbon-high
//
// A trial account lists the first form, a paid one the second, and both
// describe the same model. The "-disabled" row folds into the row of the
// same effort level, which is "high" - the agent's default.
//
// The effort level stays part of the key, because the effort levels are
// different models with different quotas and the panel lists them separately.
// Folding them would leave only one of them visible.
//
// The Gemini effort levels that are part of the model name - hydrogen-medium,
// hydrogen-low - are the same thing, so they fold with their effort.
const EFFORT = /-(low|medium|high|xhigh|max)$/;

// The models the two sides name differently, with the effort level outside.
const RENAMED = /^(claude-(opus|sonnet)-\d+(?:-\d+)?|gemini-4-(carbon|neon))$/;

function keyOf(id) {
  const name = String(id || '');
  if (!name.endsWith('-disabled')) {
    // The effort level is part of the key: the effort levels are different
    // models with different quotas and the panel lists them separately.
    return name;
  }

  // The disabled name: the same model, with the effort level the agent
  // would use by default.
  const plain = name.slice(0, -'-disabled'.length);
  if (RENAMED.test(plain)) return `${plain}-high`;
  return name;
}

function agentNameOf(id, key) {
  if (id === key) return key;
  // The agent knows these models with an effort level.
  if (RENAMED.test(key.replace(/-disabled$/, ''))) {
    return `${key.replace(/-disabled$/, '')}-high`;
  }
  return key.replace(/-disabled$/, '');
}

/**
 * Is the active account a free-tier one?
 *
 * Only a positive signal counts: the explicit "free-tier" id, or a tier name
 * that is present and is not a Pro one. A trial is still a Pro tier, so it is
 * not free. When the tier is unknown - the vault account has not been status
 * checked yet, so neither the id nor the name is set - the account is NOT
 * assumed free: assuming free there would drop a real paid account's quota.
 * (9router's google.js treats a missing id as free, but it reads a fresh
 * subscription record where the id is always present; the vault here is not.)
 */
export function isFreeTierAccount(account) {
  const id = String(account?.paidTierId || '');
  if (id) return id === 'free-tier';
  const name = String(account?.paidTier || '');
  if (name) return !/pro/i.test(name);
  return false;
}

/**
 * Drop the per-model quota of a free-tier catalog.
 *
 * On a free tier, fetchAvailableModels' per-model remainingFraction is
 * misleading: a missing value defaults to 0, or it reflects the weekly limit
 * rather than a short window. The weekly overlay is the only meaningful
 * number, so the per-model fraction and reset are cleared and the row shows
 * no made-up percentage. The row itself is kept so the model stays listed.
 */
export function dropUnreliablePerModelQuota(models) {
  return (Array.isArray(models) ? models : []).map((model) => ({
    ...model,
    remainingFraction: null,
    resetTime: null
  }));
}

/**
 * Merge the catalogs of several accounts.
 *
 * The catalogs are given in the order that matters: the account whose quota
 * the panel should show first. The first catalog that lists a model owns its
 * quota number and servedBy; a later catalog only flips a disabled row
 * enabled, so a model is selectable when any account can serve it while the
 * leading account keeps the quota of the rows it serves.
 */
export function mergeCatalogs(catalogs) {
  if (!Array.isArray(catalogs)) return [];

  const byKey = new Map();

  for (const catalog of catalogs) {
    const models = Array.isArray(catalog?.models) ? catalog.models : [];
    for (const model of models) {
      const id = model?.id;
      if (!id) continue;

      const key = keyOf(id);
      const existing = byKey.get(key);

      if (!existing) {
        byKey.set(key, {
          ...model,
          id: agentNameOf(id, key),
          disabled: model.disabled === true,
          servedBy: catalog.account || null
        });
        continue;
      }

      // A model one account can serve is selectable, even when another
      // account cannot.
      if (existing.disabled && model.disabled === false) {
        existing.disabled = false;
        existing.servedBy = catalog.account || existing.servedBy;
        if (model.remainingFraction !== null && model.remainingFraction !== undefined) {
          existing.remainingFraction = model.remainingFraction;
        }
        if (model.resetTime) existing.resetTime = model.resetTime;
        // The enabled row carries the name the request path sends.
        existing.id = model.id;
      }
    }
  }

  return [...byKey.values()];
}
