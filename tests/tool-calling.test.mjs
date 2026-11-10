import test from 'node:test';
import assert from 'node:assert/strict';
import {
  convertOpenAIChatRequest,
  convertGeminiResponse,
  convertGeminiToolChunk,
  parseGeminiStreamEvent
} from '../src/routes/openai-conversion.mjs';

test('converts OpenAI tool declarations, assistant call and result into Gemini conversation parts', () => {
  const result = convertOpenAIChatRequest({
    model: 'grav/gemini-3.8-flash-high',
    tool_choice: 'auto',
    tools: [{
      type: 'function',
      function: {
        name: 'get_weather',
        description: 'Get current weather',
        parameters: {
          type: 'object',
          properties: { city: { type: 'string' } },
          required: ['city']
        }
      }
    }],
    messages: [
      { role: 'system', content: 'Use tools for current facts.' },
      { role: 'user', content: 'Weather in Paris?' },
      { role: 'assistant', content: null, tool_calls: [
        { id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Paris"}' } }
      ] },
      { role: 'tool', tool_call_id: 'call_1', content: 'Sunny, 18 C' }
    ]
  });

  assert.equal(result.model, 'gemini-3.8-flash-high');
  assert.equal(result.request.contents.length, 3);
  assert.deepEqual(result.request.contents[0].parts, [
    { text: '[System Instructions]\nUse tools for current facts.\n\n[User Message]' },
    { text: 'Weather in Paris?' }
  ]);
  assert.deepEqual(result.request.tools, [{
    functionDeclarations: [{
      name: 'get_weather',
      description: 'Get current weather',
      parameters: {
        type: 'OBJECT',
        properties: { city: { type: 'STRING' } },
        required: ['city']
      }
    }]
  }]);
  assert.deepEqual(result.request.contents[1], {
    role: 'model',
    parts: [{ functionCall: { name: 'get_weather', args: { city: 'Paris' } } }]
  });
  assert.deepEqual(result.request.contents[2], {
    role: 'user',
    parts: [{ functionResponse: { name: 'get_weather', response: { result: 'Sunny, 18 C' }, id: 'call_1' } }]
  });
});

test('rejects an incomplete tool round trip before sending another user turn', () => {
  assert.throws(() => convertOpenAIChatRequest({
    tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }],
    messages: [
      { role: 'user', content: 'Look this up.' },
      { role: 'assistant', content: null, tool_calls: [
        { id: 'call_missing_result', type: 'function', function: { name: 'lookup', arguments: '{}' } }
      ] },
      { role: 'user', content: 'Continue without tool result.' }
    ]
  }), /incomplete/i);
});

test('maps function tool_choice to Gemini ANY mode and restricts the allowed function', () => {
  const converted = convertOpenAIChatRequest({
    tool_choice: { type: 'function', function: { name: 'lookup' } },
    tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }],
    messages: [{ role: 'user', content: 'lookup now' }]
  });

  assert.deepEqual(converted.request.toolConfig, {
    functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['lookup'] }
  });
});

test('maps tool_choice none to no Gemini tool declarations', () => {
  const converted = convertOpenAIChatRequest({
    tool_choice: 'none',
    tools: [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }],
    messages: [{ role: 'user', content: 'answer in text' }]
  });
  assert.equal('tools' in converted.request, false);
  assert.equal('toolConfig' in converted.request, false);
});

test('preserves Gemini thought signature through OpenAI tool-call round trip', () => {
  const signature = 'opaque-google-thought-signature';
  const source = [
    `data: ${JSON.stringify({ response: { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'get_weather', args: { city: 'Paris' } }, thoughtSignature: signature }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 6, totalTokenCount: 18 } } })}`,
    '', 'data: [DONE]', ''
  ].join('\n');

  const result = convertGeminiResponse(source);
  assert.equal(result.message.content, null);
  assert.deepEqual(result.message.tool_calls, [{
    id: 'call_get_weather_0',
    type: 'function',
    function: { name: 'get_weather', arguments: '{"city":"Paris"}' },
    thought_signature: signature
  }]);
  assert.equal(result.finishReason, 'tool_calls');
  assert.equal(result.usage.totalTokenCount, 18);
});

test('emits OpenAI SSE tool-call delta with stable id, arguments and retained Google signature', () => {
  const mapped = convertGeminiToolChunk({ name: 'get_weather', args: { city: 'Paris' }, thoughtSignature: 'opaque-signature-12345' }, 0, 'call_get_weather_0');
  assert.deepEqual(mapped, {
    index: 0,
    id: 'call_get_weather_0',
    type: 'function',
    function: { name: 'get_weather', arguments: '{"city":"Paris"}' },
    thought_signature: 'opaque-signature-12345'
  });
});

test('keeps a stable call id/index as Gemini streams updated argument snapshots', () => {
  const state = new Map();
  const first = parseGeminiStreamEvent(JSON.stringify({
    response: { candidates: [{ content: { parts: [{ functionCall: { name: 'lookup', args: { city: 'Par' } } }] } }] }
  }), state);
  const second = parseGeminiStreamEvent(JSON.stringify({
    response: { candidates: [{ content: { parts: [{ functionCall: { name: 'lookup', args: { city: 'Paris' } } }] } }] }
  }), state);

  assert.equal(first[0].toolCall.id, 'call_lookup_0');
  assert.equal(second[0].toolCall.id, 'call_lookup_0');
  assert.equal(first[0].toolCall.index, 0);
  assert.equal(second[0].toolCall.index, 0);
  assert.equal(second[0].toolCall.function.arguments, '{"city":"Paris"}');
});
