/**
 * Choosing the account that can serve a model.
 *
 * The Claude and GPT models exist only on the paid accounts; the Gemini
 * models exist on every account. So the rotation cannot be blind: a request
 * for Claude Opus has to go to an account that has it.
 *
 * The catalog records which account serves each model, so the entitlements
 * can be read from there instead of guessed from the tier name.
 */

/**
 * The catalog rows for a model.
 *
 * The gateway and the agent name a few models differently, so a row is
 * matched on the model family as well: "claude-opus-5-5-high" and
 * "claude-opus-5-5-disabled" are the same model.
 */
function rowsForModel(model, catalog) {
  if (!model || !Array.isArray(catalog)) return [];

  const wanted = String(model);
  const exact = catalog.filter((row) => row?.id === wanted);
  if (exact.length) return exact;

  // Fall back to the family: the effort level may differ, and the model
  // family is what decides the entitlement.
  const family = familyOf(wanted);
  if (!family) return [];

  return catalog.filter((row) => row?.family === family && row?.disabled === false);
}

function familyOf(model) {
  const name = String(model || '');
  if (/^claude-/.test(name)) return 'claude';
  if (/^gemini-4-(carbon|neon)/.test(name)) return 'gemini-flash';
  if (/^gemini-/.test(name)) return 'gemini-flash';
  return null;
}

/**
 * Can this account serve the model?
 *
 * An account that the catalog does not mention is assumed able to serve
 * anything, because refusing would make every unknown model fail.
 */
export function isModelServedBy(model, accountEmail, catalog) {
  const rows = rowsForModel(model, catalog);
  if (!rows.length) return true;

  const email = String(accountEmail || '');
  const servedBy = rows.map((row) => String(row.servedBy || '')).filter(Boolean);
  if (!servedBy.length) return true;

  return servedBy.includes(email);
}

/**
 * The accounts that may serve this model.
 *
 * A model nobody can serve offers nobody: the request has to fail loudly
 * rather than be sent to an account that cannot answer it.
 */
export function accountsForModel({ model, catalog = [], accounts = [] } = {}) {
  const rows = rowsForModel(model, catalog);

  const usable = (Array.isArray(accounts) ? accounts : []).filter((account) => {
    if (!account) return false;
    if (account.enabled === false) return false;
    if (account.blockedReason) return false;
    return true;
  });

  // A model the catalog does not know falls back to the whole pool.
  if (!rows.length) return usable;

  const servedBy = rows.map((row) => String(row.servedBy || '')).filter(Boolean);
  if (!servedBy.length) return usable;

  const matching = usable.filter((account) => servedBy.includes(String(account.email || account.id || '')));

  // The catalog named the accounts that serve it, but it is a snapshot. If
  // none of them are usable, the model still has to be tried somewhere.
  return matching.length ? matching : [];
}

/**
 * The account to use for this model.
 *
 * The active account stays when it can serve the model; otherwise the
 * rotation moves to one that can.
 */
export function selectAccountForModel({ model, catalog = [], accounts = [], activeEmail = null } = {}) {
  const eligible = accountsForModel({ model, catalog, accounts });
  if (!eligible.length) return null;

  const active = eligible.find((account) => String(account.email || account.id || '') === String(activeEmail || ''));
  if (active) return active;

  return eligible[0];
}
