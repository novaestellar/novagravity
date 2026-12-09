/**
 * The agent transport: one place that talks to the model, whichever way it
 * goes.
 *
 *   print - agy -p --output-format stream-json. The whole response arrives
 *           as one string, and it is split into the pieces the OpenAI route
 *           expects: the text, the tool calls, the usage, the finish reason.
 *
 *   acp   - an ACP session. The text arrives in chunks, so it can be
 *           streamed, and the caller's tools travel through the MCP server.
 *
 * Both have to produce the same shape, so the route above them does not
 * have to know which one ran.
 */

/**
 * Build the request that goes to the model.
 */
export function buildAgentRequest({
  prompt = '',
  model = null,
  systemPrompt = null,
  tools = null,
  conversationId = null,
  agentConversationId = null,
  effort = null
} = {}) {
  return {
    prompt: String(prompt ?? ''),
    model: model || null,
    systemPrompt: systemPrompt || null,
    tools: Array.isArray(tools) ? tools : null,
    conversationId: conversationId || null,
    // The agent's own conversation id, so a second turn can resume it.
    agentConversationId: agentConversationId || null,
    effort: effort || null
  };
}
/**
 * The shape both transports produce, and the one the OpenAI route reads.
 *
 * A request that ends with a tool call and no text is still a success: the
 * agent answered by asking for a tool, which is what the caller asked for.
 */
export function normalizeAgentResult(result) {
  const source = result || {};
  const text = typeof source.text === 'string' ? source.text : '';
  const toolCalls = Array.isArray(source.toolCalls) ? source.toolCalls : [];
  const usage = source.usage || {};

  const normalizedUsage = {
    prompt_tokens: Number(usage.prompt_tokens) || 0,
    completion_tokens: Number(usage.completion_tokens) || 0,
    total_tokens: Number(usage.total_tokens) || 0,
    cached_tokens: Number(usage.cached_tokens) || 0,
    reasoning_tokens: Number(usage.reasoning_tokens) || 0
  };

  const hasContent = Boolean(text) || toolCalls.length > 0;
  const ok = source.ok === false ? false : hasContent;

  return {
    ok,
    status: Number(source.status) || 200,
    ms: Number(source.ms) || 0,
    text,
    thought: source.thought || '',
    toolCalls,
    usage: normalizedUsage,
    finishReason: source.finishReason || (ok ? 'stop' : 'error'),
    // The agent's own conversation id, so the next turn can resume it.
    conversationId: source.conversationId || null,
    error: source.error || (ok ? null : 'the agent returned no content'),
    raw: source.raw || ''
  };
}
