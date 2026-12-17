/**
 * The MCP server that hands the caller's tools to the agent.
 *
 * The agent can only call its own tools, so the caller's function
 * declarations never reach it. The way through is the Agent Client
 * Protocol: the client starts an ACP session, points the agent at an MCP
 * server over HTTP, and the agent calls the caller's tools through it.
 *
 * The direction is the point. The credential stays with the agent, the tool
 * set stays the caller's, and the caller's runtime executes the tools.
 *
 * The exchange agy performs, observed against the real CLI:
 *
 *   POST /mcp  server/discover
 *   POST /mcp  initialize
 *   POST /mcp  notifications/initialized
 *   GET  /.well-known/oauth-protected-resource/mcp
 *   POST /mcp  tools/list
 *   POST /mcp  tools/call
 *
 * The OAuth discovery probes have to be answered, or agy treats the
 * endpoint as protected and never reaches the tools.
 *
 * One thing the server must NOT do: execute the caller's tools. The caller
 * is the one that owns them - in OpenCode's case, the editor process - so
 * the server records the call and hands it back to the route, which returns
 * it to the caller in the OpenAI shape. The caller runs the tool and sends
 * the result back, and the turn continues.
 */

import { buildToolsList, toMcpCallResult, PENDING_MARKER } from '../data/mcp-tools.mjs';

const SERVER_NAME = 'novagravity';
const SERVER_VERSION = '1.0.0';
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';

// Kept as this module's export: the tests and the route read it here.
export { PENDING_MARKER };

/**
 * The sessions, one per caller conversation.
 *
 * Each holds the tools the caller declared and the turns it ran. A turn is
 * the unit that owns the calls: the caller's tools are executed by the
 * caller, and a call only means something inside the turn that asked for it.
 */
const sessions = new Map();

// A turn is named by a counter: the name only has to tell two open turns of
// one conversation apart.
let turnCounter = 0;

/**
 * The session for a conversation.
 */
export function getMcpSession(conversationKey) {
  const key = String(conversationKey || 'default');
  if (!sessions.has(key)) {
    sessions.set(key, {
      tools: [],
      // The turns a prompt is running for, oldest first. The calls of each
      // turn are kept apart: a retry or a cancelled request must never read
      // the calls of another one.
      turns: [],
      results: []
    });
  }
  return sessions.get(key);
}

/**
 * Open a turn: the calls the agent makes until it closes belong to it.
 *
 * Opened right before the prompt goes out and closed when it settles, inside
 * the session's prompt queue - so two requests of one conversation never
 * own the same turn.
 */
export function beginToolTurn(conversationKey) {
  const session = getMcpSession(conversationKey);
  const turn = { id: `turn-${++turnCounter}`, calls: [] };
  session.turns.push(turn);
  return turn;
}

/**
 * The calls of a turn, handed over once.
 */
export function takeTurnToolCalls(turn) {
  if (!turn) return [];
  const calls = turn.calls;
  turn.calls = [];
  return calls;
}

/**
 * Close a turn, discarding whatever the caller never took.
 *
 * A refused, cancelled or failed turn must not leave its calls behind: the
 * next turn would return them as if the agent had just asked for them.
 */
export function endToolTurn(conversationKey, turn) {
  if (!turn) return;
  const session = sessions.get(String(conversationKey || 'default'));
  if (session) {
    const index = session.turns.indexOf(turn);
    if (index >= 0) session.turns.splice(index, 1);
  }
  turn.calls = [];
}

/**
 * Forget a conversation.
 */
export function dropMcpSession(conversationKey) {
  sessions.delete(String(conversationKey || 'default'));
}

/**
 * The answers the caller sent back.
 */
export function takeToolResults(conversationKey) {
  const session = sessions.get(String(conversationKey || 'default'));
  if (!session?.results?.length) return [];
  const results = session.results;
  session.results = [];
  return results;
}

/**
 * Record the tools the caller declared.
 */
export function setSessionTools(conversationKey, tools) {
  const session = getMcpSession(conversationKey);
  session.tools = Array.isArray(tools) ? tools : [];
  return session;
}

/**
 * Answer one request from the agent.
 */
export async function handleMcpRequest(req, res, raw, state = {}) {
  const path = (req.url || '').split('?')[0];
  const session = state.session || getMcpSession(state.conversationKey);
  // The tools come from the session when there is one, and from the state
  // otherwise, so the server can be exercised without a conversation.
  const tools = session?.tools?.length ? session.tools : (state.tools || []);

  // The OAuth discovery probes. agy asks whether the endpoint is protected;
  // answering "no" lets it continue to the tools.
  if (path.startsWith('/.well-known/oauth-protected-resource')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ resource: 'http://127.0.0.1:7155/mcp' }));
    return;
  }

  if (req.method === 'GET') {
    // A streamable HTTP endpoint may be asked to open a server-sent event
    // stream. There is nothing to send, so the stream is closed politely.
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.end();
    return;
  }

  let request = null;
  try {
    request = JSON.parse(raw || '{}');
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
    return;
  }

  const id = request?.id ?? null;

  // A notification has no id and expects no result.
  if (id === null) {
    res.writeHead(202);
    res.end();
    return;
  }

  const reply = (result) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  };

  const fail = (code, message) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
  };

  switch (request.method) {
    case 'server/discover':
      // agy asks what the server offers before it initializes.
      reply({});
      return;

    case 'initialize':
      reply({
        protocolVersion: request.params?.protocolVersion || DEFAULT_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION }
      });
      return;

    case 'ping':
      reply({});
      return;

    case 'tools/list':
      reply({ tools: buildToolsList(tools) });
      return;

    case 'tools/call': {
      const name = request.params?.name;
      const args = request.params?.arguments || {};
      const known = buildToolsList(tools).some((tool) => tool.name === name);

      if (!known) {
        // An unknown tool is an error the model can read and react to, not a
        // crash that takes the request down.
        reply(toMcpCallResult(`There is no tool named ${name}.`, { isError: true }));
        return;
      }

      // The call belongs to the turn that is running. Without one there is
      // nobody to run the tool: answering the marker anyway would tell the
      // model the tool is on its way when no caller will ever see it.
      const turn = session?.turns?.length ? session.turns[session.turns.length - 1] : null;
      if (!turn) {
        reply(toMcpCallResult(
          `There is no running turn for ${name}. The caller cannot run it now; do not call it again.`,
          { isError: true }
        ));
        return;
      }

      // The caller owns the tool, so the server records the call instead of
      // running it. The route picks the turn's calls up and returns them to
      // the caller. Several calls in one turn are kept, not overwritten.
      turn.calls.push({ name, arguments: args });

      reply(toMcpCallResult(PENDING_MARKER));
      return;
    }

    default:
      fail(-32601, `Method not found: ${request.method}`);
  }
}
