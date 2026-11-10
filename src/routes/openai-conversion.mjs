function sanitizeFunctionName(name) {
  const sanitized = String(name || 'unnamed_tool').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return sanitized || 'unnamed_tool';
}

function parseArguments(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value !== 'string' || value.trim() === '') return {};
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('OpenAI function tool arguments must decode to a JSON object.');
  }
  return parsed;
}

function normalizeGeminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(normalizeGeminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const normalized = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type' && typeof value === 'string') normalized[key] = value.toUpperCase();
    else normalized[key] = normalizeGeminiSchema(value);
  }
  return normalized;
}

function toolDeclarations(tools = []) {
  const declarations = [];
  const seen = new Set();

  for (const tool of tools) {
    if (tool?.type !== 'function' || !tool.function) continue;
    const name = sanitizeFunctionName(tool.function.name);
    if (seen.has(name)) throw new TypeError(`Duplicate function tool name after normalization: ${name}`);
    seen.add(name);
    const declaration = { name };
    if (tool.function.description) declaration.description = String(tool.function.description);
    const schema = tool.function.parameters;
    declaration.parameters = schema && typeof schema === 'object' && !Array.isArray(schema)
      ? { ...normalizeGeminiSchema(schema), type: 'OBJECT' }
      : { type: 'OBJECT', properties: {} };
    declarations.push(declaration);
  }
  return declarations;
}

function toolConfig(toolChoice, declarations) {
  if (toolChoice === undefined || toolChoice === null || toolChoice === 'auto') return undefined;
  if (toolChoice === 'none') return null;
  if (toolChoice === 'required') return { functionCallingConfig: { mode: 'ANY' } };
  if (typeof toolChoice === 'object' && toolChoice.type === 'function') {
    const name = sanitizeFunctionName(toolChoice.function?.name);
    if (!declarations.some((item) => item.name === name)) {
      throw new TypeError(`tool_choice names an undeclared function: ${name}`);
    }
    return { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [name] } };
  }
  throw new TypeError('Unsupported OpenAI tool_choice value.');
}

function messageText(content) {
  if (typeof content === 'string') return content;
  if (content == null) return '';
  if (Array.isArray(content)) {
    return content.map((part) => typeof part === 'string' ? part : part?.type === 'text' ? part.text || '' : '').filter(Boolean).join('\n');
  }
  return String(content);
}

function toolResultPart(message, functionNameByCallId = new Map()) {
  const callId = message.tool_call_id ? String(message.tool_call_id) : '';
  const name = sanitizeFunctionName(message.name || functionNameByCallId.get(callId) || callId || 'tool_result');
  const raw = messageText(message.content);
  let response;
  try {
    response = JSON.parse(raw);
    if (!response || typeof response !== 'object' || Array.isArray(response)) response = { result: response };
  } catch {
    response = { result: raw };
  }
  const functionResponse = { name, response };
  if (callId) functionResponse.id = callId;
  return { functionResponse };
}

export function convertOpenAIChatRequest(body = {}) {
  const model = String(body.model || 'gemini-3.8-flash-high').replace(/^grav\//, '');
  const declarations = toolDeclarations(Array.isArray(body.tools) ? body.tools : []);
  const config = toolConfig(body.tool_choice, declarations);
  const functionNameByCallId = new Map();
  const contents = [];
  let systemPrompt = [];
  let pendingToolCalls = new Set();
  let lastToolResponseContent = null;

  for (const message of Array.isArray(body.messages) ? body.messages : []) {
    if (!message || typeof message !== 'object') continue;
    if (message.role === 'system' || message.role === 'developer') {
      const text = messageText(message.content);
      if (text) systemPrompt.push(text);
      continue;
    }
    if (message.role === 'tool' || message.role === 'function') {
      const callId = message.tool_call_id ? String(message.tool_call_id) : '';
      if (message.role === 'tool') lastToolResponseContent = messageText(message.content);
      if (callId && !pendingToolCalls.has(callId)) {
        throw new TypeError(`Tool result does not match a preceding assistant tool call: ${callId}`);
      }
      if (callId) pendingToolCalls.delete(callId);
      contents.push({ role: 'user', parts: [toolResultPart(message, functionNameByCallId)] });
      continue;
    }

    if (message.role === 'user' && pendingToolCalls.size) {
      throw new TypeError('Tool-call round trip is incomplete: provide results for every assistant tool call before the next user message.');
    }

    const role = message.role === 'assistant' ? 'model' : 'user';
    const parts = [];
    const text = messageText(message.content);
    if (text) parts.push({ text });
    if (role === 'model' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        if (call?.type !== 'function' || !call.function?.name) continue;
        const name = sanitizeFunctionName(call.function.name);
        if (call.id) {
          const callId = String(call.id);
          if (pendingToolCalls.has(callId)) throw new TypeError(`Duplicate assistant tool call id: ${callId}`);
          pendingToolCalls.add(callId);
          functionNameByCallId.set(callId, name);
        }
        const signature = typeof call.thought_signature === 'string' && call.thought_signature.length >= 10
          ? call.thought_signature
          : lastToolResponseContent
            ? 'skip_thought_signature_validator'
            : undefined;
        parts.push({
          functionCall: {
            name,
            args: parseArguments(call.function.arguments)
          },
          ...(signature ? { thought: true, thoughtSignature: signature } : {})
        });
      }
    }

    if (systemPrompt.length && role === 'user') {
      parts.unshift({ text: `[System Instructions]\n${systemPrompt.join('\n\n')}\n\n[User Message]` });
      systemPrompt = [];
    }
    if (parts.length) contents.push({ role, parts });
    if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
      lastToolResponseContent = null;
    }
  }

  if (systemPrompt.length) {
    const instruction = `[System Instructions]\n${systemPrompt.join('\n\n')}`;
    if (contents.length && contents[0].role === 'user') contents[0].parts.unshift({ text: instruction });
    else contents.unshift({ role: 'user', parts: [{ text: instruction }] });
  }

  const request = {
    contents,
    generationConfig: {
      temperature: typeof body.temperature === 'number' ? body.temperature : 0.4,
      maxOutputTokens: typeof body.max_tokens === 'number' ? body.max_tokens : 2048
    }
  };
  if (declarations.length && config !== null) request.tools = [{ functionDeclarations: declarations }];
  if (config) request.toolConfig = config;
  return { model, request };
}

function parseGeminiFrames(raw) {
  const frames = [];
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('data:')) {
    for (const line of trimmed.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try { frames.push(JSON.parse(payload)); } catch {}
    }
  } else {
    try { frames.push(JSON.parse(trimmed)); } catch {}
  }
  return frames;
}

export function convertGeminiToolChunk(functionCall, index, id = `call_${sanitizeFunctionName(functionCall.name)}_${index}`) {
  const toolCall = {
    index,
    id,
    type: 'function',
    function: {
      name: sanitizeFunctionName(functionCall.name),
      arguments: JSON.stringify(functionCall.args || {})
    }
  };
  const signature = functionCall.thoughtSignature || functionCall.thought_signature;
  if (typeof signature === 'string' && signature.length >= 10) toolCall.thought_signature = signature;
  return toolCall;
}

export function convertGeminiResponse(raw) {
  let text = '';
  let usage = {};
  let finishReason = 'stop';
  const toolCalls = [];
  const functionIndexByName = new Map();

  for (const frame of parseGeminiFrames(raw)) {
    const response = frame.response || frame;
    usage = response.usageMetadata || usage;
    const candidate = response.candidates?.[0];
    if (candidate?.finishReason && candidate.finishReason !== 'STOP') finishReason = candidate.finishReason.toLowerCase();
    for (const part of candidate?.content?.parts || []) {
      if (typeof part.text === 'string' && !part.thought) text += part.text;
      if (part.functionCall?.name) {
        const name = sanitizeFunctionName(part.functionCall.name);
        const index = functionIndexByName.get(name) ?? functionIndexByName.size;
        functionIndexByName.set(name, index);
        const mapped = convertGeminiToolChunk({ ...part.functionCall, thoughtSignature: part.thoughtSignature || part.thought_signature }, index, part.functionCall.id || `call_${name}_${index}`);
        const existing = toolCalls.find((item) => item.id === mapped.id);
        if (existing) {
          existing.function.arguments = mapped.function.arguments;
        } else {
          toolCalls.push(mapped);
        }
      }
    }
  }
  if (toolCalls.length) finishReason = 'tool_calls';
  const openAIToolCalls = toolCalls.map(({ index, ...toolCall }) => toolCall);
  return {
    message: { role: 'assistant', content: text || null, ...(openAIToolCalls.length ? { tool_calls: openAIToolCalls } : {}) },
    finishReason,
    usage
  };
}

export function parseGeminiStreamEvent(payload, toolIndexById = new Map()) {
  let parsed;
  try { parsed = JSON.parse(payload); } catch { return []; }
  const response = parsed.response || parsed;
  const chunks = [];
  const parts = response.candidates?.[0]?.content?.parts || [];
  for (let partIndex = 0; partIndex < parts.length; partIndex++) {
    const part = parts[partIndex];
    if (typeof part.text === 'string' && !part.thought) chunks.push({ type: 'text', text: part.text });
    if (part.functionCall?.name) {
      const name = sanitizeFunctionName(part.functionCall.name);
      const explicitId = part.functionCall.id;
      const key = explicitId ? `id:${explicitId}` : `part:${partIndex}:${name}`;
      let entry = toolIndexById.get(key);
      if (!entry) {
        const index = toolIndexById.size;
        entry = { id: explicitId || `call_${name}_${index}`, index, name, args: {} };
        toolIndexById.set(key, entry);
      }
      entry.args = part.functionCall.args || {};
      entry.thoughtSignature = part.thoughtSignature || part.thought_signature || entry.thoughtSignature;
      const toolCall = convertGeminiToolChunk({ name: entry.name, args: entry.args, thoughtSignature: entry.thoughtSignature }, entry.index, entry.id);
      chunks.push({ type: 'tool_call', toolCall });
    }
  }
  return chunks;
}
