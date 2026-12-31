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
const REFUSAL_NOTICE_MAX_CHARS = 500;

// An answer with numbered or bulleted items is explaining something, not a
// short refusal notice. This was the shape of the answer that got cut off:
// it quoted "rate limit" and "quota exceeded" in a numbered explanation.
const LIST_ANSWER = /(^|\n)\s*(?:\d+[.)]|[-*•])\s+/;

const STRONG_REFUSAL_MARKERS = [
  'usage limit reached',
  'third-party quota',
  'quota reached',
  'switch to gemini models',
  'resource_exhausted',
  'credits balance is too low',
  'resource has been exhausted'
];

const WEAK_REFUSAL_MARKERS = [
  'quota exceeded',
  'rate limit exceeded',
  'rate limit reached',
  'too many requests'
];

export function isDefiniteQuotaRefusal(text) {
  const message = String(text || '').toLowerCase().trim();
  if (!message || message.length > REFUSAL_NOTICE_MAX_CHARS) return false;
  if (LIST_ANSWER.test(message)) return false;
  return STRONG_REFUSAL_MARKERS.some((marker) => message.includes(marker));
}

export function isQuotaRefusal(text) {
  if (isDefiniteQuotaRefusal(text)) return true;

  const message = String(text || '').toLowerCase().trim();
  if (!message || message.length > REFUSAL_NOTICE_MAX_CHARS) return false;
  if (LIST_ANSWER.test(message)) return false;

  const noticeLead = /^(?:⚠\s*)?(?:quota|rate limit|http\s*429|error|too many|api)\b/i.test(message);
  return noticeLead
    && WEAK_REFUSAL_MARKERS.some((marker) => message.includes(marker))
    && looksLikeQuotaNotice(message);
}

/**
 * Does this read like a quota notice, even one nobody taught the classifier?
 *
 * The exact wording is Google's to change, and it has changed before. This
 * is deliberately looser than isQuotaRefusal: it only says "this looks like
 * a limit notice", and the caller confirms it against the account's quota
 * before treating it as a refusal. A false positive here costs nothing on
 * its own.
 */
export function looksLikeQuotaNotice(text) {
  const message = String(text || '').toLowerCase().trim();
  if (!message || message.length > REFUSAL_NOTICE_MAX_CHARS) return false;
  if (LIST_ANSWER.test(message)) return false;

  const namesALimit = /quota|limit|credit|exhaust|rate.?limit|429|subscription|upgrade/.test(message);
  const soundsRefused = /reached|exhausted|exceeded|too low|upgrade|switch to|try again|resets? in|ran out/.test(message);

  return namesALimit && soundsRefused;
}

/**
 * The reset named in a refusal, as an absolute moment.
 *
 * "Resets in 3h34m38s" becomes now + that. `precise` says whether the text
 * carried seconds: only then can two refusals be compared to the minute, and
 * only a precise pair may be treated as the same window.
 */
export function quotaResetAt(text, now = Date.now()) {
  const match = /resets? in\s+([0-9hms\s]+)/i.exec(String(text || ''));
  if (!match) return null;
  const part = match[1];
  const hours = /(\d+)\s*h/i.exec(part);
  const minutes = /(\d+)\s*m/i.exec(part);
  const seconds = /(\d+)\s*s/i.exec(part);
  const ms = ((Number(hours?.[1]) || 0) * 3600 + (Number(minutes?.[1]) || 0) * 60 + (Number(seconds?.[1]) || 0)) * 1000;
  if (!ms) return null;
  return { at: now + ms, precise: Boolean(seconds) };
}

// What this process learned: an account that refused, and until when.
//
// The daemon's pool data can be stale (it once showed 100% for an account
// whose five-hour window was empty), so the only reliable record is the
// refusal itself. Remembering it keeps the next request from moving back to
// an account that just said no.
const exhaustedUntil = new Map();

// A refusal always cools the account for at least this long, even when the
// text names no reset. Mirrors 9router's TRANSIENT_COOLDOWN_MS.
export const REFUSAL_COOLDOWN_FLOOR_MS = 30 * 1000;

// The named reset is never trusted whole. The daemon's pool numbers were
// shown stale, and a refusal can claim hours; 9router caps a provider reset
// at MAX_RATE_LIMIT_COOLDOWN_MS (30m) and retries rather than locking an
// account out on one number. novagravity does the same: at worst the capped
// account is tried again every 30m and refuses again, which is cheap next to
// sitting out a five-hour window that may already be over.
export const REFUSAL_COOLDOWN_CAP_MS = 30 * 60 * 1000;

/**
 * Remember a refusal for an account, cooling it for a bounded window.
 *
 * The window is the reset the text named, floored so a refusal without a
 * parseable time still counts, and capped so one stale or multi-hour number
 * cannot keep an account out of rotation for hours.
 */
export function rememberQuotaRefusal(email, reset, now = Date.now()) {
  const key = String(email || '').toLowerCase();
  if (!key) return;
  const named = reset?.at && reset.at > now ? reset.at - now : 0;
  const cooldown = Math.min(REFUSAL_COOLDOWN_CAP_MS, Math.max(REFUSAL_COOLDOWN_FLOOR_MS, named));
  const until = now + cooldown;
  if (until > (exhaustedUntil.get(key) || 0)) exhaustedUntil.set(key, until);
}

/**
 * Is this account known to be out of quota right now?
 */
export function isQuotaExhausted(email, now = Date.now()) {
  const key = String(email || '').toLowerCase();
  const until = exhaustedUntil.get(key);
  if (!until) return false;
  if (until <= now) {
    exhaustedUntil.delete(key);
    return false;
  }
  return true;
}

/**
 * Forget what was learned - a reset, or a different account set.
 */
export function forgetQuotaExhaustion(email = null) {
  if (email) exhaustedUntil.delete(String(email || '').toLowerCase());
  else exhaustedUntil.clear();
}

/**
 * Is anything remembered right now? The caller uses it to avoid asking the
 * daemon for the serving account when there is nothing to forget.
 */
export function hasQuotaMemory(now = Date.now()) {
  for (const until of exhaustedUntil.values()) {
    if (until > now) return true;
  }
  return false;
}

/**
 * Is the account the CLI is using out of quota for this model?
 *
 * The daemon reports every account's quota pools, so this is the structured
 * side of the same question the text classifier answers: when the active
 * account has nothing left in a pool the model needs, a failure (or a
 * notice-shaped answer) is the quota, whatever the wording.
 *
 * A pool whose remaining share was never observed is not assumed empty.
 */
export function accountExhausted(snapshot, model) {
  const provider = (snapshot?.providers || []).find((entry) => entry.id === 'agy');
  const accounts = Array.isArray(provider?.accounts) ? provider.accounts : [];
  const activeEmail = String(provider?.active_account || '').toLowerCase();
  const active = accounts.find((account) => String(account?.email || '').toLowerCase() === activeEmail);
  if (!active) return false;

  const pools = Array.isArray(active.pools) ? active.pools : [];
  if (!pools.length) return false;

  const name = String(model || '').toLowerCase();
  const wantsPartner = name.includes('claude') || name.includes('gpt');

  const relevant = wantsPartner
    ? pools.filter((pool) => {
      const text = `${pool?.id || ''} ${pool?.label || ''}`.toLowerCase();
      return text.includes('3p-') || text.includes('claude') || text.includes('gpt');
    })
    : pools;

  // A partner model on an account without the partner bucket cannot be
  // served there at all.
  if (!relevant.length) return wantsPartner;

  return relevant.some((pool) => typeof pool.remaining_pct === 'number' && pool.remaining_pct <= 0);
}

/**
 * The same check, against the live daemon.
 */
export async function servingAccountExhausted(model) {
  const snapshot = await fetchAccountSnapshot().catch(() => null);
  return accountExhausted(snapshot, model);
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
 * Choose the accounts to move to, from a list of the daemon's account records.
 *
 * Pure so the choice can be tested without the daemon. The serving account and
 * anything excluded are out, and so is any account the process cooled after a
 * refusal - that is the only thing that holds an account out, and it expires on
 * its own, so a rate-limited account returns once its window passes. A low or
 * empty account is not excluded; it sorts last as a last resort, so a stale
 * number can never strand it.
 */
export function selectStandbyAccounts(accounts, model, { exclude = [], activeAccount = null, now = Date.now() } = {}) {
  const excluded = new Set(exclude.map((email) => String(email).toLowerCase()));
  if (activeAccount) excluded.add(String(activeAccount).toLowerCase());

  const lowest = (pools) => Math.min(
    ...pools.map((pool) => (typeof pool.remainingPct === 'number' ? pool.remainingPct : 100))
  );

  return (Array.isArray(accounts) ? accounts : [])
    .filter((account) => {
      if (!account?.email) return false;
      if (account.eligible === false) return false;
      if (excluded.has(String(account.email).toLowerCase())) return false;
      // An account that refused in this process is not a candidate again until
      // its cooldown passes (time-based, capped at 30m - not a daemon number).
      if (isQuotaExhausted(account.email, now)) return false;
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
    // The one with the most left goes first: it is the one least likely to run
    // out during the request.
    .sort((a, b) => lowest(b.pools) - lowest(a.pools));
}

/**
 * The accounts that could serve this model instead of the one that failed.
 *
 * The serving account is the one that just refused, so it is excluded by the
 * daemon's own record rather than the route's idea of which account served -
 * the route's `currentAccount` is a latency pick and is not always the account
 * the CLI used.
 */
export async function standbyAccountsFor(model, { exclude = [] } = {}) {
  const snapshot = await fetchAccountSnapshot().catch(() => null);
  const provider = (snapshot?.providers || []).find((entry) => entry.id === 'agy');
  const accounts = Array.isArray(provider?.accounts) ? provider.accounts : [];
  return selectStandbyAccounts(accounts, model, { exclude, activeAccount: provider?.active_account || null });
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
