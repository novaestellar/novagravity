import { ProxyAgent } from 'undici';

/**
 * One proxy agent per account.
 *
 * Node resolves its proxy from the process environment at startup, so the
 * built-in fetch cannot pick a different proxy per request. undici can, but
 * the built-in fetch rejects an external dispatcher, so the requests that go
 * through a proxy have to use undici's own fetch.
 *
 * The agent is kept per account on purpose. A proxy connection is pinned to
 * the session key it was opened with, so a shared agent would send one
 * account's traffic out through another account's exit address. Reusing the
 * agent is also what keeps the connection warm: opening a tunnel per request
 * costs the handshake every time.
 */

const agents = new Map();
// Routing is off until the settings say otherwise. The name says it plainly:
// the flag is the state, not its negation.
let enabled = false;

/** Turn the routing on or off without touching the agents that already exist. */
export function setProxyRoutingEnabled(value) {
  enabled = Boolean(value);
}

/** A request only goes through a proxy when routing is on. */
export function isProxyRoutingEnabled() {
  return enabled;
}

function keyFor(proxyUrl, sessionKey) {
  return `${proxyUrl}|${sessionKey || ''}`;
}

/**
 * The dispatcher for an account, or null when the account has no proxy.
 *
 * The agent is created once and reused, so the tunnel and the TLS session
 * survive between requests of the same account.
 */
export function agentForAccount({ proxyUrl = null, sessionKey = null } = {}) {
  if (!proxyUrl) return null;
  const key = keyFor(proxyUrl, sessionKey);
  const existing = agents.get(key);
  if (existing) return existing;

  const agent = new ProxyAgent({
    uri: proxyUrl,
    // The sticky listeners read the session key from the CONNECT request.
    // undici sends these headers there; a plain header would go to the
    // origin instead.
    ...(sessionKey ? { headers: { 'X-NP-Session': sessionKey } } : {})
  });
  agents.set(key, agent);
  return agent;
}

/** Drop the pooled agents, for example when the proxy settings change. */
export async function resetProxyAgents() {
  const open = [...agents.values()];
  agents.clear();
  await Promise.all(open.map((agent) => agent.close().catch(() => {})));
}

/** How many agents are pooled, for the diagnostics in the dashboard. */
export function pooledAgentCount() {
  return agents.size;
}
