/**
 * The bridge to the official Antigravity CLI (`agy`).
 *
 * Until now novagravity held the OAuth tokens itself and called Google's
 * gateway directly, spoofing the User-Agent to look like the Hub client.
 * That is the shape Google warns about: a credential used as a raw model
 * proxy outside the official runtime.
 *
 * `agy` is Google's own CLI. Running it unmodified in headless mode is the
 * supported way to use the entitlement, and it holds the credential itself.
 * novagravity keeps the orchestration it already had - which account, which
 * model, how fast, how many - and delegates the actual request to `agy`.
 *
 * agy writes NDJSON when asked:
 *
 *   {"event":"init","conversation_id":"...","init":{...}}
 *   {"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"..."}}
 *   {"event":"step_update","step_update":{"step_type":"tool","tool_name":"...","tool_info":{...}}}
 *   {"event":"result","result":{"status":"SUCCESS","response":"...","usage":{...}}}
 *
 * This module parses that. It does not spawn anything: the spawn is
 * injected, so the parsing stays testable without the CLI present.
 */

/**
 * Parse one NDJSON line from agy.
 *
 * Returns null for a blank line, and an `error` kind for a line that does
 * not parse, so a malformed line never takes the whole response down.
 */
export function parseAgyStreamLine(line) {
  const text = String(line ?? '').trim();
  if (!text) return null;

  let payload;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    return { kind: 'error', message: String(error?.message || error).slice(0, 200) };
  }
  if (!payload || typeof payload !== 'object') {
    return { kind: 'error', message: 'agy emitted a non-object line' };
  }

  if (payload.event === 'init') {
    return {
      kind: 'init',
      conversationId: payload.conversation_id || null,
      model: payload.init?.model || null,
      tools: Array.isArray(payload.init?.tools) ? payload.init.tools : []
    };
  }

  if (payload.event === 'result') {
    const result = payload.result || {};
    return {
      kind: 'result',
      conversationId: result.conversation_id || null,
      status: result.status || 'unknown',
      text: typeof result.response === 'string' ? result.response : '',
      error: result.error || null,
      durationSeconds: result.duration_seconds ?? null,
      numTurns: result.num_turns ?? null,
      usage: result.usage || null
    };
  }

  if (payload.event === 'step_update') {
    const step = payload.step_update || {};
    if (step.step_type === 'tool') {
      return {
        kind: 'tool',
        conversationId: step.conversation_id || null,
        state: step.state || null,
        toolName: step.tool_name || step.tool_info?.name || null,
        parameters: step.tool_info?.parameters || null,
        output: step.output ?? null
      };
    }
    // A DONE agent_response carries the usage for the turn. It repeats the
    // last text_delta, so it is not treated as new text.
    return {
      kind: 'text',
      conversationId: step.conversation_id || null,
      state: step.state || null,
      text: typeof step.text_delta === 'string' ? step.text_delta : '',
      usage: step.usage || null
    };
  }

  return { kind: 'unknown', event: payload.event || null };
}

/**
 * Fold a whole agy stream into what the route above it needs: the text, the
 * deltas that produced it, the tool calls, the usage and the status.
 */
export function agyStreamToChunks(lines) {
  const out = {
    conversationId: null,
    text: '',
    deltas: [],
    toolCalls: [],
    usage: null,
    status: 'unknown',
    error: null,
    model: null,
    errors: []
  };

  for (const line of Array.isArray(lines) ? lines : []) {
    const parsed = parseAgyStreamLine(line);
    if (!parsed) continue;

    switch (parsed.kind) {
      case 'init':
        if (parsed.conversationId) out.conversationId = parsed.conversationId;
        if (parsed.model) out.model = parsed.model;
        break;
      case 'text':
        if (parsed.conversationId && !out.conversationId) out.conversationId = parsed.conversationId;
        // A DONE frame repeats the final delta. Counting it twice would
        // double the text.
        if (parsed.state === 'DONE') {
          if (parsed.usage) out.usage = parsed.usage;
          break;
        }
        if (parsed.text) {
          out.deltas.push(parsed.text);
          out.text += parsed.text;
        }
        if (parsed.usage) out.usage = parsed.usage;
        break;
      case 'tool': {
        if (parsed.conversationId && !out.conversationId) out.conversationId = parsed.conversationId;
        // The same tool call is reported twice: once when it starts
        // (ACTIVE) and once when it finishes (DONE, with the output). The
        // finished frame replaces the started one, so a caller sees the
        // call once, with its output.
        const existing = out.toolCalls.find((call) => call.name === parsed.toolName);
        const entry = {
          name: parsed.toolName,
          arguments: parsed.parameters || {},
          output: parsed.output ?? null,
          state: parsed.state
        };
        if (existing) {
          if (parsed.state === 'DONE') {
            existing.output = entry.output;
            existing.state = entry.state;
            if (entry.arguments && Object.keys(entry.arguments).length) {
              existing.arguments = entry.arguments;
            }
          }
        } else {
          out.toolCalls.push(entry);
        }
        break;
      }
      case 'result':
        if (parsed.conversationId) out.conversationId = parsed.conversationId;
        out.status = parsed.status;
        if (parsed.error) out.error = parsed.error;
        if (parsed.usage) out.usage = parsed.usage;
        // The result carries the whole response. The deltas already produced
        // it, so it is only used when no delta arrived.
        if (!out.text && parsed.text) {
          out.text = parsed.text;
          out.deltas = parsed.text ? [parsed.text] : [];
        }
        break;
      case 'error':
        out.errors.push(parsed.message);
        break;
      default:
        break;
    }
  }

  return out;
}
