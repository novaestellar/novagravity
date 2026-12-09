/**
 * Which transport carries a request to the model.
 *
 * Two reach the model, and the choice depends on what the request carries.
 *
 *   print  - agy -p --output-format stream-json. Proven for text, streaming,
 *            resume and the agent's own tools. It cannot call the caller's
 *            own functions.
 *
 *   acp    - an ACP session with the caller's tools handed over as an MCP
 *            server. That is what carries the caller's tools.
 *
 *   legacy - the old path, where novagravity held the credential and called
 *            the gateway itself. It stays until the agent path is proven in
 *            production, and it is never the default.
 */

export const TRANSPORT_MODES = ['print', 'acp', 'legacy'];

/**
 * Does this request carry a function the caller declared?
 *
 * Only those need the MCP bridge. The agent's own tools work in the print
 * mode, so a request with only those stays on the cheaper transport.
 */
function hasCallerFunctions(tools) {
  if (!Array.isArray(tools)) return false;
  return tools.some((tool) => {
    if (!tool || tool.type !== 'function') return false;
    const fn = tool.function;
    if (!fn || typeof fn !== 'object') return false;
    return typeof fn.name === 'string' && fn.name.trim().length > 0;
  });
}

/**
 * The transport for this request.
 *
 * A pinned mode wins: the two transports have different latencies, and the
 * operator may want one for everything.
 *
 * The default is the ACP path for everything. The print path starts a fresh
 * agent process on every request, and the agent keeps its conversations on
 * disk, so resuming one costs more than it saves. The ACP path keeps the
 * process alive, so the second turn of a conversation does not pay for the
 * start up again.
 */
export function selectTransport({ tools = null, mode = null } = {}, { env = process.env } = {}) {
  const pinned = String(mode || env?.NOVAGRAVITY_TRANSPORT || '').trim().toLowerCase();
  if (TRANSPORT_MODES.includes(pinned) && pinned !== 'legacy') return pinned;

  return 'acp';
}

/**
 * The transport implementation for a mode.
 */
export function transportFor(transports, mode) {
  const wanted = TRANSPORT_MODES.includes(mode) ? mode : 'print';
  return transports?.[wanted] || transports?.print;
}
