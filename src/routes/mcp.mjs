/**
 * The MCP server that hands the caller's tools to agy.
 *
 * The ACP path works like this: the client (this process) starts an agy ACP
 * session and points it at an MCP server over HTTP. agy reads each tool's
 * schema, then calls the tool through `call_mcp_tool`, and this server
 * executes it.
 *
 * That direction is the point. The tool set stays the caller's: the caller's
 * function declarations are what agy may call, and the caller's runtime
 * executes them. The credential never leaves agy.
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
 */

import { buildToolsList, toMcpCallResult } from '../data/mcp-tools.mjs';

const SERVER_NAME = 'novagravity';
const SERVER_VERSION = '1.0.0';
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';

/**
 * Answer one request from agy.
 *
 * `state` carries the tools and the executor for the session that owns this
 * server, so two sessions never see each other's tools.
 */
export async function handleMcpRequest(req, res, raw, state = {}) {
  const path = (req.url || '').split('?')[0];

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
      reply({ tools: buildToolsList(state.tools) });
      return;

    case 'tools/call': {
      const name = request.params?.name;
      const args = request.params?.arguments || {};
      const known = buildToolsList(state.tools).some((tool) => tool.name === name);

      if (!known) {
        // An unknown tool is an error the model can read and react to, not a
        // crash that takes the request down.
        reply(toMcpCallResult(`There is no tool named ${name}.`, { isError: true }));
        return;
      }

      if (typeof state.executor !== 'function') {
        reply(toMcpCallResult(`The tool ${name} cannot run right now.`, { isError: true }));
        return;
      }

      try {
        const value = await state.executor(name, args);
        reply(toMcpCallResult(value));
      } catch (error) {
        reply(toMcpCallResult(String(error?.message || error), { isError: true }));
      }
      return;
    }

    default:
      fail(-32601, `Method not found: ${request.method}`);
  }
}
