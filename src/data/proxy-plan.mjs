import crypto from 'node:crypto';

/**
 * The three ways an account's egress address can be chosen.
 *
 * `sticky-session` is the only one that can give two accounts different
 * addresses: it sends a per-account session key to a sticky proxy listener,
 * which pins one exit per key. The other two share a single rotating exit.
 */
export const EGRESS_PROXY_SOURCES = [
  {
    id: 'sticky-session',
    label: 'Sticky session per account',
    hint: 'One session key per account, so each account keeps its own exit address. Needs a sticky proxy listener.'
  },
  {
    id: 'rotating-shared',
    label: 'Shared rotating proxy',
    hint: 'Every account goes through the same rotating proxy. The address changes on every request, so no account is distinguishable.'
  },
  {
    id: 'per-account',
    label: 'Per-account proxy',
    hint: 'Each account uses the proxy configured for it. Accounts without one use the shared proxy.'
  }
];

export const DEFAULT_EGRESS_PROXY_SOURCE = 'sticky-session';
export const DEFAULT_EGRESS_PROXY_URL = 'http://127.0.0.1:8128';

/**
 * Derive a stable session key from an account identity.
 *
 * The key has to survive a restart, otherwise the sticky proxy would pin a
 * fresh exit on every dashboard start and the measured address would change
 * for reasons that have nothing to do with the account.
 */
export function sessionKeyForAccount(account = {}) {
  const identity = String(account.email || account.id || '').trim();
  if (!identity) return null;
  const digest = crypto.createHash('sha256').update(identity).digest('hex');
  return `novagravity-${digest.slice(0, 12)}`;
}

export function buildProxyUrlForAccount({ proxyUrl = null, sessionKey = null } = {}) {
  return proxyUrl || null;
}

/**
 * The proxy an account's own traffic should use.
 *
 * This is the same plan the measurement uses, so the address an account is
 * measured at is the address its traffic actually leaves from. An account
 * without a proxy returns null, which means the traffic goes out directly.
 */
export function proxyTargetForAccount(settings = {}, account = {}) {
  const plan = resolveProxyPlan(settings, [account]);
  const entry = plan.entries[0];
  if (!entry || !entry.proxyUrl) return null;
  return { proxyUrl: entry.proxyUrl, sessionKey: entry.sessionKey };
}

/**
 * Work out, for every account, which proxy it should be measured through.
 *
 * The plan is what the measurement and the request routing both read, so the
 * two can never disagree about which address belongs to which account.
 */
export function resolveProxyPlan(settings = {}, accounts = []) {
  const source = EGRESS_PROXY_SOURCES.some((s) => s.id === settings.egressProxySource)
    ? settings.egressProxySource
    : DEFAULT_EGRESS_PROXY_SOURCE;
  const sharedUrl = typeof settings.egressProxyUrl === 'string' && settings.egressProxyUrl.trim()
    ? settings.egressProxyUrl.trim()
    : DEFAULT_EGRESS_PROXY_URL;

  const entries = accounts
    .filter((account) => account && typeof account === 'object')
    .map((account) => {
      const own = typeof account.proxyUrl === 'string' && account.proxyUrl.trim() ? account.proxyUrl.trim() : null;
      const sessionKey = source === 'sticky-session' ? sessionKeyForAccount(account) : null;

      let proxyUrl = null;
      if (source === 'per-account') {
        proxyUrl = own || sharedUrl;
      } else if (source === 'rotating-shared') {
        proxyUrl = sharedUrl;
      } else {
        proxyUrl = sharedUrl;
      }

      return {
        email: account.email || account.id || null,
        proxyUrl,
        sessionKey,
        viaOwnProxy: source === 'per-account' && Boolean(own)
      };
    });

  return { source, sharedUrl, entries };
}
