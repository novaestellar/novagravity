import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertOpenAIChatRequest,
  convertGeminiResponse,
  parseGeminiStreamEvent,
  cacheToolCallSignature,
  getCachedToolCallSignature,
  clearToolCallSignatureCache
} from '../src/routes/openai-conversion.mjs';

const frame = (parts, finishReason = 'STOP') => ({ response: { candidates: [{ content: { role: 'model', parts }, finishReason }] } });
const sse = (...frames) => frames.map(value => `data: ${JSON.stringify(value)}\n\n`).join('');
const call = (city, extra = {}) => ({ functionCall: { name: 'lookup', args: { city } }, ...extra });

test('nonstream preserves parallel calls to the same function without ids', () => {
  const result = convertGeminiResponse(sse(frame([call('Paris'), call('Tokyo')])));
  assert.deepEqual(result.message.tool_calls.map(value => [value.id, JSON.parse(value.function.arguments)]), [
    ['call_lookup_0', { city: 'Paris' }], ['call_lookup_1', { city: 'Tokyo' }]
  ]);
});

test('invalid supplied function arguments fail rather than becoming empty objects', () => {
  for (const args of [[], 42, false, null]) {
    const invalid = frame([{ functionCall: { id: 'a', name: 'lookup', args } }]);
    assert.throws(() => convertGeminiResponse(sse(invalid)), /arguments/i);
    assert.throws(() => convertGeminiResponse(sse(frame([{ functionCall: { id: 'a', name: 'lookup', args: { q: 'valid' } } }]), invalid)), /arguments/i);
  }
});

test('explicit upstream call ids reject invalid values and name changes', () => {
  for (const id of ['', 42, {}, null]) {
    assert.throws(() => convertGeminiResponse(sse(frame([{ functionCall: { id, name: 'lookup', args: {} } }]))), /id/i);
  }
  assert.throws(() => convertGeminiResponse(sse(
    frame([{ functionCall: { id: 'a', name: 'read', args: { path: 'x' } } }]),
    frame([{ functionCall: { id: 'a', name: 'delete', args: { path: 'y' } } }])
  )), /identity/i);
});

for (const reason of ['MAX_TOKENS', 'SAFETY']) {
  test(`withholds executable tools when generation ends with ${reason}`, () => {
    const result = convertGeminiResponse(sse(frame([{ text: 'partial' }, call('Paris')], reason)));
    assert.equal(result.message.tool_calls, undefined);
    assert.equal(result.message.content, 'partial');
  });
}

test('nonstream retains a signature arriving in a later snapshot', () => {
  const signature = 's'.repeat(80);
  const result = convertGeminiResponse(sse(frame([call('Par')]), frame([call('Paris', { thoughtSignature: signature })])));
  assert.equal(result.message.tool_calls.length, 1);
  assert.equal(result.message.tool_calls[0].function.arguments, '{"city":"Paris"}');
  assert.equal(result.message.tool_calls[0].thought_signature, signature);
});

for (const [reason, expected] of [['STOP', 'stop'], ['MAX_TOKENS', 'length'], ['SAFETY', 'content_filter'], ['RECITATION', 'content_filter']]) {
  test(`nonstream maps ${reason} to OpenAI ${expected}`, () => {
    assert.equal(convertGeminiResponse(sse(frame([{ text: 'partial' }], reason))).finishReason, expected);
  });
}

test('incomplete tool calls cannot override MAX_TOKENS as a successful tool finish', () => {
  assert.equal(convertGeminiResponse(sse(frame([call('Paris')], 'MAX_TOKENS'))).finishReason, 'length');
});

for (const [name, raw] of [
  ['empty', ''], ['malformed JSON', 'data: {broken}\n\n'],
  ['malformed trailing frame', sse(frame([{ text: 'prefix' }])) + 'data: {broken}\n\n'],
  ['upstream error', JSON.stringify({ error: { message: 'synthetic failure', code: 500 } })],
  ['no candidate', '{}'], ['thought-only', sse(frame([{ text: 'hidden', thought: true }]))]
]) {
  test(`nonstream rejects ${name} instead of silently succeeding`, () => {
    assert.throws(() => convertGeminiResponse(raw));
  });
}

test('stream parser rejects malformed or upstream error frames', () => {
  assert.throws(() => parseGeminiStreamEvent('{broken}'));
  assert.throws(() => parseGeminiStreamEvent(JSON.stringify({ error: { message: 'synthetic failure' } })));
  assert.deepEqual(parseGeminiStreamEvent('[DONE]'), []);
});

test('stream parser does not replace prior args when only a signature arrives', () => {
  const state = new Map();
  parseGeminiStreamEvent(JSON.stringify(frame([call('Paris')])), state);
  const events = parseGeminiStreamEvent(JSON.stringify(frame([{ functionCall: { name: 'lookup' }, thoughtSignature: 's'.repeat(80) }])), state);
  assert.equal(events[0].toolCall.function.arguments, '{"city":"Paris"}');
});

test('tool history rejects calls and results without nonempty string ids', () => {
  for (const id of [undefined, '', 123]) {
    assert.throws(() => convertOpenAIChatRequest({ messages: [{ role: 'assistant', tool_calls: [{ id, type: 'function', function: { name: 'lookup', arguments: '{}' } }] }] }), /id/i);
    assert.throws(() => convertOpenAIChatRequest({ messages: [{ role: 'tool', tool_call_id: id, content: 'orphan' }] }), /id/i);
  }
});

test('unsupported partialArgs is rejected rather than executing empty arguments', () => {
  const raw = JSON.stringify(frame([{ functionCall: { name: 'lookup', partialArgs: [{ jsonPath: '$.city', stringValue: 'Paris' }] } }]));
  assert.throws(() => parseGeminiStreamEvent(raw), /partial/i);
});

test('request provides a reversible map for normalized tool names', () => {
  const converted = convertOpenAIChatRequest({ tools: [{ type: 'function', function: { name: 'default_api:read', parameters: { type: 'object' } } }], messages: [{ role: 'user', content: 'read' }] });
  assert.equal(converted.nameMap?.get('default_api_read'), 'default_api:read');
});

test('unsupported primitive intersections fail instead of silently changing schema type', () => {
  assert.throws(() => convertOpenAIChatRequest({ tools: [{ type: 'function', function: {
    name: 'lookup', parameters: { type: 'object', properties: { count: { allOf: [{ type: 'integer' }, { minimum: 1 }] } } }
  } }], messages: [] }), /allOf/i);
});

test('nested unions are fully sanitized and boolean enums are not invented', () => {
  const converted = convertOpenAIChatRequest({ tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object', properties: {
    value: { anyOf: [{ anyOf: [{ type: 'string' }, { type: 'number' }] }] },
    flag: { anyOf: [{ type: 'boolean', const: true }, { type: 'string' }] },
    count: { allOf: [{ type: 'integer', minimum: 1 }] }
  } } } }], messages: [{ role: 'user', content: 'go' }] });
  const props = converted.request.tools[0].functionDeclarations[0].parameters.properties;
  assert.equal(props.value.anyOf, undefined);
  assert.equal(props.flag.enum, undefined);
  assert.match(props.flag.description, /true/);
  assert.equal(props.count.type, 'INTEGER');
  assert.equal(props.count.minimum, 1);
});

test('signature validity boundary is 50 characters for either input alias', () => {
  for (const alias of ['thoughtSignature', 'thought_signature']) {
    for (const length of [0, 49, 50, 51]) {
      const signature = 's'.repeat(length);
      const { request } = convertOpenAIChatRequest({ messages: [
        { role: 'assistant', tool_calls: [{ id: 'a', type: 'function', [alias]: signature, function: { name: 'lookup', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'a', content: 'result' }
      ] });
      const part = request.contents.find(content => content.role === 'model').parts[0];
      assert.equal(part.thoughtSignature, length >= 50 ? signature : 'skip_thought_signature_validator');
      assert.equal(part.thought_signature, part.thoughtSignature);
      assert.equal(part.thought, undefined);
    }
  }
});

test('valid signatures survive 64 actual converter round trips without cross-call transfer', () => {
  const messages = [{ role: 'user', content: 'synthetic' }];
  for (let round = 0; round < 64; round++) {
    const signature = `round-${round}-` + 's'.repeat(80);
    const parts = [call('Paris', { thoughtSignature: signature }), call('Tokyo', { thoughtSignature: 'later-' + 'x'.repeat(80) })];
    parts.forEach((part, index) => { part.functionCall.id = `round_${round}_${index}`; });
    const { message } = convertGeminiResponse(sse(frame(parts)));
    messages.push(message);
    for (const item of message.tool_calls) messages.push({ role: 'tool', tool_call_id: item.id, content: 'synthetic result' });
    const { request } = convertOpenAIChatRequest({ messages });
    const model = request.contents.filter(content => content.role === 'model').at(-1);
    assert.equal(model.parts[0].thoughtSignature, signature);
    assert.equal(model.parts[1].thoughtSignature, undefined);
  }
});

test('256 rounds preserve large history, signature loss recovery and parallel call identity', () => {
  const messages = [{ role: 'user', content: 'Synthetic history only.' }];
  const payload = 'archive-record-中文-0123456789 '.repeat(64);
  for (let round = 0; round < 256; round++) {
    const signature = `signature-${round}-` + 's'.repeat(64);
    const calls = Array.from({ length: 3 }, (_,index) => ({
      id: `r${round}c${index}`, type: 'function',
      ...(round % 3 === 0 ? { thought_signature: signature } : round % 3 === 1 ? { thoughtSignature: signature } : {}),
      function: { name: 'lookup', arguments: JSON.stringify({ round, index }) }
    }));
    messages.push({ role: 'assistant', content: `Round ${round}`, tool_calls: calls });
    for (const item of calls) messages.push({ role: 'tool', tool_call_id: item.id, content: payload });
  }
  const original = JSON.stringify(messages);
  assert.ok(Buffer.byteLength(original) > 1_000_000);
  const { request } = convertOpenAIChatRequest({ messages });
  assert.equal(JSON.stringify(messages), original, 'conversion must not mutate retained history');
  const models = request.contents.filter(content => content.role === 'model');
  const results = request.contents.flatMap(content => content.parts).filter(part => part.functionResponse);
  assert.equal(models.length, 256);
  assert.equal(results.length, 768);
  for (let round = 0; round < 256; round++) {
    const parts = models[round].parts.filter(part => part.functionCall);
    assert.equal(parts.length, 3);
    const expected = round % 3 === 2 ? 'skip_thought_signature_validator' : `signature-${round}-` + 's'.repeat(64);
    assert.equal(parts[0].thoughtSignature, expected);
    assert.equal(parts[0].thought_signature, expected);
    for (let index = 0; index < 3; index++) {
      assert.deepEqual(parts[index].functionCall.args, { round, index });
      if (index) {
        assert.equal(parts[index].thoughtSignature, undefined);
        assert.equal(parts[index].thought_signature, undefined);
      }
      assert.equal(results[round * 3 + index].functionResponse.id, `r${round}c${index}`);
      assert.equal(results[round * 3 + index].functionResponse.response.result, payload);
    }
  }
});

test('a dangling final tool call is rejected before gateway invocation', () => {
  assert.throws(() => convertOpenAIChatRequest({ messages: [
    { role: 'user', content: 'lookup' },
    { role: 'assistant', tool_calls: [{ id: 'dangling', type: 'function', function: { name: 'lookup', arguments: '{}' } }] }
  ] }), /incomplete/i);
});

test('tool results with a mismatched explicit name cannot silently corrupt history', () => {
  assert.throws(() => convertOpenAIChatRequest({ messages: [
    { role: 'assistant', tool_calls: [{ id: 'paired', type: 'function', function: { name: 'lookup', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'paired', name: 'other', content: 'result' }
  ] }), /name/i);
});

test('thinking models enforce a 65536 maxOutputTokens floor and Gemini 3 tier thinkingLevel so low max_tokens cannot starve output', () => {
  const flashHigh = convertOpenAIChatRequest({
    model: 'grav/gemini-3.8-flash-high',
    max_tokens: 1024,
    messages: [{ role: 'user', content: 'analyze large archive' }]
  });
  assert.equal(flashHigh.request.generationConfig.maxOutputTokens, 65536);
  assert.deepEqual(flashHigh.request.generationConfig.thinkingConfig, {
    includeThoughts: true,
    thinkingLevel: 'high'
  });

  const flashLow = convertOpenAIChatRequest({
    model: 'gemini-3.8-flash-low',
    max_completion_tokens: 512,
    messages: [{ role: 'user', content: 'quick check' }]
  });
  assert.equal(flashLow.request.generationConfig.maxOutputTokens, 65536);
  assert.deepEqual(flashLow.request.generationConfig.thinkingConfig, {
    includeThoughts: true,
    thinkingLevel: 'low'
  });

  const nonThinking = convertOpenAIChatRequest({
    model: 'gpt-oss-120b-medium',
    max_tokens: 1024,
    messages: [{ role: 'user', content: 'plain model' }]
  });
  assert.equal(nonThinking.request.generationConfig.maxOutputTokens, 1024);
  assert.equal(nonThinking.request.generationConfig.thinkingConfig, undefined);
});

test('populates official Antigravity systemInstruction and stable sessionId on converted requests', () => {
  const first = convertOpenAIChatRequest({
    model: 'grav/gemini-3.8-flash-high',
    messages: [
      { role: 'system', content: 'First system rule.' },
      { role: 'developer', content: 'Second developer rule.' },
      { role: 'user', content: 'Inspect the repository.' }
    ]
  }, { projectId: 'proj-123' });
  const second = convertOpenAIChatRequest({
    model: 'grav/gemini-3.8-flash-low',
    messages: [
      { role: 'system', content: 'First system rule.' },
      { role: 'developer', content: 'Second developer rule.' },
      { role: 'user', content: 'Inspect the repository.' },
      { role: 'assistant', content: 'Checking.' }
    ]
  }, { projectId: 'proj-123' });

  assert.equal(typeof first.request.sessionId, 'string');
  assert.match(first.request.sessionId, /^-[0-9a-f-]{36}:gemini-3\.8-flash:proj-123:seed-[0-9a-f]{16}$/);
  assert.equal(first.request.sessionId, second.request.sessionId, 'sessionId stays stable across turns and tier switches');
  assert.equal(first.request.systemInstruction.role, 'user');
  assert.match(first.request.systemInstruction.parts[0].text, /^You are Antigravity, a powerful agentic AI coding assistant/);
  assert.match(first.request.systemInstruction.parts[0].text, /First system rule\.\n\nSecond developer rule\.$/);
  assert.deepEqual(first.request.contents[0].parts, [{ text: 'Inspect the repository.' }]);
});

test('recovers real thought_signature from server-side call_id cache when client strips custom tool_calls fields', () => {
  clearToolCallSignatureCache();
  const realSignature = 'real-upstream-google-signature-' + 'x'.repeat(60);
  const ssePayload = `data: ${JSON.stringify({
    response: {
      candidates: [{
        content: {
          role: 'model',
          parts: [{
            functionCall: { name: 'read_fixture', args: { key: 'k1' } },
            thoughtSignature: realSignature
          }]
        },
        finishReason: 'STOP'
      }]
    }
  })}\n\n`;

  const firstResponse = convertGeminiResponse(ssePayload, 'turn1');
  const generatedCall = firstResponse.message.tool_calls[0];
  assert.equal(generatedCall.id, 'call_turn1_read_fixture_0');
  assert.equal(generatedCall.thought_signature, realSignature);
  assert.equal(getCachedToolCallSignature(generatedCall.id, 'read_fixture'), realSignature);

  // Simulate 9Router / OpenCode client stripping thought_signature on follow-up turn
  const strippedAssistantCall = {
    id: generatedCall.id,
    type: 'function',
    function: {
      name: generatedCall.function.name,
      arguments: generatedCall.function.arguments
    }
  };
  const followUp = convertOpenAIChatRequest({
    model: 'grav/gemini-3.8-flash-high',
    messages: [
      { role: 'user', content: 'Read k1' },
      { role: 'assistant', content: null, tool_calls: [strippedAssistantCall] },
      { role: 'tool', tool_call_id: generatedCall.id, content: '{"ok":true}' }
    ]
  });

  const modelPart = followUp.request.contents.find((c) => c.role === 'model').parts[0];
  assert.equal(modelPart.thoughtSignature, realSignature);
  assert.equal(modelPart.thought_signature, realSignature);
});

test('a thought part is streamed as reasoning, not as the answer', () => {
  // agy sends the model's thinking as thought parts. They are output the
  // client shows in its thinking panel, but they are not the answer.
  const events = parseGeminiStreamEvent(JSON.stringify(frame([
    { text: 'weighing it', thought: true },
    { text: 'the answer' }
  ])));

  assert.deepEqual(events, [
    { type: 'reasoning', text: 'weighing it' },
    { type: 'text', text: 'the answer' }
  ]);
});

test('the nonstream answer carries the reasoning beside the text', () => {
  const result = convertGeminiResponse(sse(frame([
    { text: 'weighing it', thought: true },
    { text: 'the answer' }
  ])));

  assert.equal(result.message.content, 'the answer');
  assert.equal(result.message.reasoning_content, 'weighing it');
});

test('a thought-only answer is still rejected as empty', () => {
  // Reasoning without an answer is not an answer: the caller would show an
  // empty reply as a success.
  assert.throws(() => convertGeminiResponse(sse(frame([{ text: 'only thinking', thought: true }]))), /Empty upstream response/);
});

test('an image in a user message becomes an inline part', () => {
  // The image is content like the text. It travels in the same message so
  // the agent can see both.
  const converted = convertOpenAIChatRequest({
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'what is this?' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
      ]
    }]
  });

  const last = converted.request.contents.at(-1);
  assert.deepEqual(last.parts, [
    { text: 'what is this?' },
    { inlineData: { mimeType: 'image/png', data: 'AAAA' } }
  ]);
});

test('an image link is not downloaded and not carried', () => {
  // Only the bytes that travel with the request are used; the gateway will
  // not fetch an arbitrary address for the model.
  const converted = convertOpenAIChatRequest({
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'what is this?' },
        { type: 'image_url', image_url: { url: 'https://example.test/cat.png' } }
      ]
    }]
  });

  const last = converted.request.contents.at(-1);
  assert.ok(!last.parts.some((part) => part.inlineData), 'no image part for a link');
});
