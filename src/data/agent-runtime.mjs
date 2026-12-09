/**
 * Running a request through the agent.
 *
 * This is where the two transports meet. The print transport is proven and
 * cheap; the ACP transport carries the caller's tools.
 *
 * Both hand back the same shape, so the route above them does not have to
 * know which one ran.
 */

import { AcpProcessTransport } from './acp-transport.mjs';
import { AcpSession } from './acp-session.mjs';
import { agyStreamToChunks } from './agy-bridge.mjs';
import { buildAgentRequest, normalizeAgentResult } from './agent-transport.mjs';
import { runAgy } from './agy-runner.mjs';
import { selectTransport } from './transport.mjs';
import { setSessionTools, takePendingToolCall } from '../routes/mcp.mjs';

/**
 * The print transport: one agy run, one response.
 *
 * The whole answer arrives as a string, so it cannot be streamed. The tool
 * calls it reports are the agent's own tools.
 */
async function runViaPrint({ prompt, model, systemPrompt, conversationId, effort, signal, onSent }) {
  const startedAt = Date.now();

  const result = await runAgy({
    prompt,
    model,
    systemPrompt,
    conversationId,
    effort,
    signal,
    timeoutMs: 600_000
  });

  // The request went out, so the rate guard measures its gap from here.
  if (typeof onSent === 'function') {
    try { onSent(); } catch { /* the send already happened */ }
  }

  const parsed = agyStreamToChunks(result.lines);

  return normalizeAgentResult({
    ok: parsed.status !== 'ERROR',
    status: parsed.status === 'ERROR' ? 502 : 200,
    ms: Date.now() - startedAt,
    text: parsed.text,
    toolCalls: parsed.toolCalls.map((call) => ({
      name: call.name,
      arguments: call.arguments,
      output: call.output
    })),
    usage: {
      prompt_tokens: parsed.usage?.input_tokens || 0,
      completion_tokens: parsed.usage?.output_tokens || 0,
      total_tokens: parsed.usage?.total_tokens || 0,
      cached_tokens: parsed.usage?.cache_read_tokens || 0,
      reasoning_tokens: parsed.usage?.thinking_tokens || 0
    },
    error: parsed.error || (parsed.errors?.length ? parsed.errors.join('; ') : null)
  });
}

/**
 * The ACP transport: a session that streams and carries the caller's tools.
 */
async function runViaAcp({
  prompt,
  model,
  systemPrompt,
  tools,
  cwd,
  mcpServerUrl,
  conversationKey,
  agentConversationId,
  permissionHandler,
  signal,
  onSent
}) {
  const startedAt = Date.now();

  // The MCP server hands the caller's tools to the agent. It has to know
  // which tools this conversation declared, or the agent would see the list
  // of a different conversation.
  if (conversationKey) {
    setSessionTools(conversationKey, tools || []);
  }

  const transport = AcpProcessTransport.start({ cwd });
  const session = new AcpSession({
    transport,
    timeoutMs: 600_000,
    permissionHandler: permissionHandler || null,
    // The tool itself is executed by the caller, so the session only has to
    // notice the call.
    executor: async () => null
  });

  try {
    await session.start({
      cwd,
      mcpServers: mcpServerUrl
        ? [{ name: 'novagravity', type: 'http', url: mcpServerUrl, headers: [] }]
        : [],
      resumeConversationId: agentConversationId || null
    });

    if (typeof onSent === 'function') {
      try { onSent(); } catch { /* the send already happened */ }
    }

    const result = await session.prompt(prompt);

    // A tool the agent asked for comes back to the caller, which runs it and
    // sends the answer back. The server only recorded the call.
    const pending = conversationKey ? takePendingToolCall(conversationKey) : null;

    // The agent reports the caller's tools twice: once when it reads the
    // schema, once when it calls the tool. Only the call belongs in the
    // answer, and the agent's own tools do not belong there either.
    const callerToolNames = new Set((tools || []).map((tool) => tool?.function?.name).filter(Boolean));

    return normalizeAgentResult({
      ok: true,
      status: 200,
      ms: Date.now() - startedAt,
      text: result.text,
      conversationId: result.conversationId || null,
      toolCalls: pending
        ? [{ name: pending.name, arguments: pending.arguments, output: null }]
        : result.toolCalls
            .filter((call) => callerToolNames.has(call.name))
            .map((call) => ({
              name: call.name,
              arguments: call.arguments,
              output: null
            })),
      usage: result.usage,
      finishReason: pending ? 'tool_calls' : result.finishReason
    });
  } finally {
    transport.close();
  }
}

/**
 * Run a request through the agent.
 *
 * The transport is picked by what the request carries: the caller's own
 * functions need the ACP path, everything else takes the print path.
 */
export async function agentRequest(options = {}) {
  const request = buildAgentRequest(options);
  const mode = selectTransport(request, options);

  if (mode === 'acp') {
    return runViaAcp({ ...request, ...options, mode });
  }
  return runViaPrint({ ...request, ...options, mode });
}