/**
 * Where the server listens.
 *
 * The port is fixed on purpose: the OAuth callback redirects to it, the
 * plugin looks for it, 9Router is told about it, and the agent calls the
 * MCP server on it. A variable that half of those honoured would break the
 * ones that did not, so there is one place that says what it is.
 */
export const SERVER_PORT = 7155;
export const SERVER_HOST = '127.0.0.1';

/**
 * The address the agent calls to reach the caller's own tools.
 *
 * The MCP server is mounted on this same server, so it shares the port. The
 * conversation key keeps one caller's tools apart from another's.
 */
export function mcpServerUrl(conversationKey = '') {
  const key = encodeURIComponent(String(conversationKey || 'default'));
  return `http://${SERVER_HOST}:${SERVER_PORT}/mcp?conversation=${key}`;
}
