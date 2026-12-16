/**
 * The Agent Client Protocol, as spoken by the Antigravity CLI.
 *
 * The ACP exchange, observed against the real agent:
 *
 *   client -> agent  initialize
 *   agent -> client  result (protocolVersion, agentCapabilities, authMethods)
 *   client -> agent  session/new  { cwd, mcpServers }
 *   agent -> client  result { sessionId, models }
 *   client -> agent  session/prompt { sessionId, prompt }
 *   agent -> client  session/update { update: { sessionUpdate, ... } }
 *   agent -> client  session/request_permission { toolCall, options }
 *   client -> agent  result { outcome: { outcome: 'selected', optionId } }
 *   agent -> client  result { stopReason, usage }
 *
 * This module holds the protocol shapes and the parsing. It spawns nothing,
 * so every rule here is provable without the CLI present.
 */

const PROTOCOL_VERSION = 1;

/**
 * Parse one line from the agent.
 *
 * Returns null for a blank line, and an `error` kind for a line that does
 * not parse, so a malformed line never takes the whole request down.
 */
export function parseAcpMessage(line) {
  const text = String(line ?? '').trim();
  if (!text) return null;

  let payload;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    return { kind: 'error', message: String(error?.message || error).slice(0, 200) };
  }
  if (!payload || typeof payload !== 'object') {
    return { kind: 'error', message: 'the agent emitted a non-object line' };
  }

  if (payload.error) {
    return {
      kind: 'error',
      id: payload.id ?? null,
      code: payload.error.code ?? null,
      message: String(payload.error.message || 'unknown error')
    };
  }

  if (payload.method === 'session/update') {
    const update = payload.params?.update || {};
    return {
      kind: 'update',
      sessionId: payload.params?.sessionId || null,
      sessionUpdate: update.sessionUpdate || null,
      text: update.content?.text || null,
      toolCallId: update.toolCallId || null,
      toolName: update.name || null,
      args: update.args || update.rawInput || null,
      status: update.status || null,
      kind_: update.kind || null,
      rawOutput: update.rawOutput ?? null,
      content: update.content || null
    };
  }

  if (payload.method === 'session/request_permission') {
    return {
      kind: 'permission',
      id: payload.id ?? null,
      sessionId: payload.params?.sessionId || null,
      toolCallId: payload.params?.toolCall?.toolCallId || null,
      toolName: payload.params?.toolCall?.name || null,
      args: payload.params?.toolCall?.rawInput || payload.params?.toolCall?.args || null,
      options: Array.isArray(payload.params?.options) ? payload.params.options : []
    };
  }

  if (payload.method) {
    return { kind: 'request', id: payload.id ?? null, method: payload.method, params: payload.params || null };
  }

  if (payload.result) {
    const result = payload.result;
    return {
      kind: 'result',
      id: payload.id ?? null,
      sessionId: result.sessionId || null,
      protocolVersion: result.protocolVersion ?? null,
      agentCapabilities: result.agentCapabilities || null,
      models: result.models || null,
      stopReason: result.stopReason || null,
      usage: result.usage || null,
      result
    };
  }

  return { kind: 'unknown' };
}

/**
 * The initialize request.
 *
 * The client offers the filesystem and the terminal, so the agent can ask
 * for them.
 */
export function buildAcpInitialize({ id = 1, protocolVersion = PROTOCOL_VERSION } = {}) {
  return {
    jsonrpc: '2.0',
    id,
    method: 'initialize',
    params: {
      protocolVersion,
      clientCapabilities: {
        fs: { readTextFile: true, writeTextFile: true },
        terminal: true
      }
    }
  };
}

/**
 * The session request.
 *
 * The MCP servers listed here are the ones the agent may call. That is how
 * the caller's own tools reach the agent: the agent reads their schema and
 * calls them back through the server.
 *
 * `systemPromptAppend` is the one channel for instructions the user's own
 * message cannot carry - the agent appends it to its system prompt. The CLI
 * declares it (`_meta.antigravity.systemPrompt.append`) and ignores any other
 * shape, so the text travels nested exactly like this.
 */
export function buildAcpSessionNew({ cwd, mcpServers = [], id = 2, systemPromptAppend = null } = {}) {
  const params = {
    cwd,
    mcpServers
  };

  const append = String(systemPromptAppend || '').trim();
  if (append) {
    params._meta = { antigravity: { systemPrompt: { append } } };
  }

  return {
    jsonrpc: '2.0',
    id,
    method: 'session/new',
    params
  };
}

/**
 * The model request.
 *
 * The session has to be told which model to use. Without it the agent
 * answers with its own default, whatever the caller asked for - and a
 * caller that asked for a model the agent does not know gets a successful
 * answer from the wrong model instead of a failure.
 */
export function buildAcpSetModel({ sessionId, modelId, id = 4 } = {}) {
  const name = String(modelId || '').trim();
  if (!name) return null;

  return {
    jsonrpc: '2.0',
    id,
    method: 'session/set_model',
    params: {
      sessionId,
      modelId: name
    }
  };
}

/**
 * The thinking level, in the names the session's config option uses.
 *
 * The caller's `reasoning_effort` has more levels than the agent offers;
 * the nearest one is used, and an unknown value is left alone rather than
 * guessed.
 */
const THOUGHT_LEVELS = {
  none: 'low',
  minimal: 'low',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'xhigh'
};

export function thoughtLevelFor(effort) {
  const name = String(effort || '').trim().toLowerCase();
  return THOUGHT_LEVELS[name] || null;
}

/**
 * The request that sets one of the session's config options.
 *
 * The session lists them when it starts (`thought_level` among them), and
 * this is how one is changed without starting a new session.
 */
export function buildAcpSetConfigOption({ sessionId, configId, value, id = 5 } = {}) {
  const name = String(configId || '').trim();
  if (!name || value === undefined || value === null) return null;

  return {
    jsonrpc: '2.0',
    id,
    method: 'session/set_config_option',
    params: { sessionId, configId: name, value }
  };
}

/**
 * The prompt request.
 *
 * The prompt is a list of content blocks: the text, and any image the caller
 * sent along. The agent declared it takes images, so an image the caller sent
 * is not dropped on the way.
 */
export function buildAcpPrompt({ sessionId, prompt, images = [], id = 3 } = {}) {
  const blocks = [];

  const text = String(prompt ?? '');
  if (text) blocks.push({ type: 'text', text });

  for (const image of Array.isArray(images) ? images : []) {
    if (!image?.data) continue;
    blocks.push({
      type: 'image',
      mimeType: String(image.mimeType || 'image/png'),
      data: String(image.data)
    });
  }

  if (!blocks.length) blocks.push({ type: 'text', text });

  return {
    jsonrpc: '2.0',
    id,
    method: 'session/prompt',
    params: {
      sessionId,
      prompt: blocks
    }
  };
}

/**
 * Ask the agent to stop working on the running prompt.
 *
 * This is a notification, not a request: the agent answers the prompt
 * itself with a cancelled stop reason, so there is no reply to pair.
 * Without it, a client that goes away leaves the agent working for its
 * whole timeout, and the session cannot serve the next turn.
 */
export function buildAcpCancel({ sessionId } = {}) {
  return {
    jsonrpc: '2.0',
    method: 'session/cancel',
    params: { sessionId }
  };
}

/**
 * The answer to a permission request.
 *
 * An unanswered permission falls back to refusing. Fail closed: a permission
 * that nobody answered must not turn into an approval.
 */
export function acpPermissionOptions({ allowed = false, optionId = null } = {}) {
  const chosen = allowed && optionId ? optionId : 'reject';
  return { outcome: { outcome: 'selected', optionId: chosen } };
}

/**
 * What kind of tool call this is.
 *
 * `mcp-call` is a call to a tool on an MCP server, which is the path the
 * caller's own tools travel. `native` is one of the agent's own tools.
 * `foreign` is an MCP call to a server that is not ours.
 */
export function classifyAcpToolCall({ toolName, args = null } = {}) {
  if (toolName !== 'call_mcp_tool') {
    return { kind: 'native', tool: toolName || null, arguments: args || {} };
  }

  const server = args?.ServerName || args?.server_name || null;
  const tool = args?.ToolName || args?.tool_name || null;
  const callArguments = args?.Arguments || args?.arguments || {};

  if (server !== 'novagravity') {
    return { kind: 'foreign', server, tool, arguments: callArguments };
  }

  return { kind: 'mcp-call', server, tool, arguments: callArguments };
}
