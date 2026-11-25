import { isIP } from 'node:net';

export function accountIdentity(account) {
  return account?.id || account?.email || account?.refreshToken || '';
}

/**
 * Hide the credentials of a proxy URL. The dashboard may show which proxy an
 * account uses, but never its username or password.
 */
export function maskProxyUrl(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return '';
  try {
    const url = new URL(value);
    if (!url.username && !url.password) return value;
    // The credentials are replaced by hand rather than through URL.toString(),
    // because that would also rewrite the rest of the address (a trailing
    // slash, for example) and the masked value has to stay recognisable.
    const authority = url.host;
    const pathname = url.pathname === '/' ? '' : url.pathname;
    return `${url.protocol}//***@${authority}${pathname}${url.search}${url.hash}`;
  } catch {
    return 'invalid-proxy-url';
  }
}

/**
 * Group accounts that were measured on the same egress IP.
 *
 * Only valid IPs are considered, and an IP shared by a single account is not
 * a duplicate. The result is ordered so the panel renders the same way on
 * every refresh.
 */
export function buildDuplicateEgressIpGroups(accounts = []) {
  const byIp = new Map();

  for (const account of accounts) {
    if (!account || typeof account !== 'object') continue;
    const ip = String(account.egressIp || '').trim();
    if (isIP(ip) === 0) continue;
    const email = String(account.email || account.id || 'unknown');
    const emails = byIp.get(ip) || [];
    emails.push(email);
    byIp.set(ip, emails);
  }

  return [...byIp.entries()]
    .filter(([, emails]) => emails.length > 1)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ip, emails]) => ({ ip, emails: [...emails].sort((a, b) => a.localeCompare(b)) }));
}
