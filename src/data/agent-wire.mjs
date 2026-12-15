/**
 * The agent result, in the shape the route above already understands.
 *
 * The route reads the upstream response as SSE or JSON, because that is what
 * the gateway sends. The agent path produces a plain result, so it has to be
 * turned into the same frames.
 *
 * Doing it this way means the route, the rotation, the rate guard and the
 * audit log keep working unchanged: only the bytes that leave the process
 * differ.
 */

// The gateway's finish reasons, in the names it uses.
const FINISH_REASONS = {
  stop: 'STOP',
  length: 'MAX_TOKENS',
  content_filter: 'SAFETY',
  tool_calls: 'STOP'
};

function finishReasonOf(result) {
  const mapped = FINISH_REASONS[result?.finishReason] || FINISH_REASONS[result?.finishReason || 'stop'];
  return mapped;
}

function usageOf(result) {
  const usage = result?.usage || {};
  return {
    promptTokenCount: Number(usage.prompt_tokens) || 0,
    candidatesTokenCount: Number(usage.completion_tokens) || 0,
    totalTokenCount: Number(usage.total_tokens) || 0,
    cachedContentTokenCount: Number(usage.cached_tokens) || 0,
    thoughtsTokenCount: Number(usage.reasoning_tokens) || 0
  };
}

function partsOf(result) {
  const parts = [];
  if (result?.text) parts.push({ text: result.text });

  for (const call of result?.toolCalls || []) {
    if (!call?.name) continue;
    parts.push({
      functionCall: {
        name: call.name,
        args: call.arguments && typeof call.arguments === 'object' ? call.arguments : {}
      }
    });
  }

  return parts;
}

/**
 * The result as the gateway's JSON payload.
 */
export function agentResultToJsonPayload(result) {
  const ok = result?.ok !== false;
  const payload = {
    candidates: [
      {
        content: { parts: partsOf(result), role: 'model' },
        finishReason: finishReasonOf(result),
        index: 0
      }
    ],
    usageMetadata: usageOf(result)
  };

  if (!ok) {
    payload.error = {
      code: Number(result?.status) || 502,
      message: result?.error || 'the agent returned no content',
      status: 'RESOURCE_EXHAUSTED'
    };
  }

  return payload;
}

/**
 * One text chunk as a stream frame.
 *
 * The frames are in the gateway's shape, not the OpenAI shape, because the
 * route above reads the upstream response as gateway frames and converts
 * them. A frame in any other shape is dropped there without a word - which
 * is exactly what an empty stream looks like from the outside.
 *
 * `reasoning` is the model's thinking, not its answer: it travels as a
 * thought part, the shape the converter already knows, so it reaches the
 * client's thinking panel instead of its answer.
 *
 * No finish reason here: that would end the turn at the first chunk.
 */
export function agentDeltaToSseFrame(text, { toolCalls = null, reasoning = null } = {}) {
  const parts = [];

  if (typeof text === 'string' && text.length) {
    parts.push({ text });
  }

  if (typeof reasoning === 'string' && reasoning.length) {
    parts.push({ text: reasoning, thought: true });
  }

  for (const call of Array.isArray(toolCalls) ? toolCalls : []) {
    if (!call?.name) continue;
    parts.push({
      functionCall: {
        name: call.name,
        args: call.arguments && typeof call.arguments === 'object'
          ? call.arguments
          : JSON.parse(String(call.arguments || '{}') || '{}')
      }
    });
  }

  if (!parts.length) return null;

  const payload = {
    candidates: [{ content: { parts, role: 'model' }, index: 0 }]
  };

  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * The usage and the finish reason, as the last frame of the stream.
 */
export function agentUsageToSseFrame(usage, finishReason = 'stop') {
  const payload = {
    candidates: [{ finishReason: finishReasonOf({ finishReason }), index: 0 }],
    usageMetadata: usageOf({ usage })
  };

  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * The result as the gateway's SSE frames.
 *
 * One frame carries the answer, the tool calls and the usage, so the route
 * above parses it exactly as it parses a gateway answer.
 */
export function agentResultToSseFrames(result) {
  const ok = result?.ok !== false;

  if (!ok) {
    const payload = {
      error: {
        code: Number(result?.status) || 502,
        message: result?.error || 'the agent returned no content',
        status: 'RESOURCE_EXHAUSTED'
      }
    };
    return [`data: ${JSON.stringify(payload)}\n\n`];
  }

  const frame = {
    candidates: [
      {
        content: { parts: partsOf(result), role: 'model' },
        finishReason: finishReasonOf(result),
        index: 0
      }
    ],
    usageMetadata: usageOf(result)
  };

  return [`data: ${JSON.stringify(frame)}\n\n`];
}
