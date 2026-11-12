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
    { text: 'Weather in Paris?' }
  ]);
  assert.equal(result.request.systemInstruction.role, 'user');
  assert.match(result.request.systemInstruction.parts[0].text, /You are Antigravity/);
  assert.match(result.request.systemInstruction.parts[0].text, /Use tools for current facts\./);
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
    parts: [{
      functionCall: { name: 'get_weather', args: { city: 'Paris' } },
      thoughtSignature: 'skip_thought_signature_validator',
      thought_signature: 'skip_thought_signature_validator'
    }]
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

test('preserves an unsigned Gemini stream tool call for request-boundary signature sanitization', () => {
  const chunks = parseGeminiStreamEvent(JSON.stringify({
    response: { candidates: [{ content: { parts: [{ functionCall: { name: 'read', args: { filePath: 'README.md' } } }] } }] }
  }));

  assert.equal(chunks[0].type, 'tool_call');
  assert.equal(chunks[0].toolCall.function.name, 'read');
  assert.equal('thought_signature' in chunks[0].toolCall, false);
});

test('keeps only the first valid long signature among parallel calls', () => {
  const signature = 'opaque-original-google-signature-1234567890-long-enough-for-plugin';
  const { request } = convertOpenAIChatRequest({
    messages: [
      {
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: 'call_signed',
          type: 'function',
          thought_signature: signature,
          function: { name: 'lookup', arguments: '{}' }
        }, {
          id: 'call_read',
          type: 'function',
          thought_signature: 'another-valid-parallel-signature-abcdefghijklmnopqrstuvwxyz-0123456789',
          function: { name: 'read', arguments: '{}' }
        }, {
          id: 'call_stat',
          type: 'function',
          function: { name: 'stat', arguments: '{}' }
        }]
      },
      { role: 'tool', tool_call_id: 'call_signed', name: 'lookup', content: 'signed result' },
      { role: 'tool', tool_call_id: 'call_read', name: 'read', content: 'read result' },
      { role: 'tool', tool_call_id: 'call_stat', name: 'stat', content: 'stat result' }
    ]
  });
  const parts = request.contents.find((content) => content.role === 'model').parts;

  assert.equal(parts[0].functionCall.name, 'lookup');
  assert.equal(parts[0].thought_signature, signature);
  assert.equal(parts[0].thoughtSignature, signature);
  assert.equal(parts[1].functionCall.name, 'read');
  assert.equal(parts[1].thought_signature, undefined);
  assert.equal(parts[1].thoughtSignature, undefined);
  assert.equal(parts[2].functionCall.name, 'stat');
  assert.equal(parts[2].thought_signature, undefined);
  assert.equal(parts[2].thoughtSignature, undefined);
});

test('keeps only the first function call signed across a long multi-turn tool history', () => {
  const messages = [{ role: 'user', content: 'Start a synthetic long session.' }];
  const roundCount = 32;
  for (let round = 0; round < roundCount; round++) {
    const id = `call_round_${round}`;
    const name = `tool_${round}`;
    messages.push({
      role: 'assistant',
      content: null,
      tool_calls: [{ id, type: 'function', thought_signature: `short-${round}`, function: { name, arguments: '{}' } }]
    });
    messages.push({ role: 'tool', tool_call_id: id, name, content: `result-${round}` });
  }
  const { request } = convertOpenAIChatRequest({ messages });
  const modelBlocks = request.contents.filter((content) => content.role === 'model');

  assert.equal(modelBlocks.length, roundCount);
  for (const [round, block] of modelBlocks.entries()) {
    assert.equal(block.parts[0].functionCall.name, `tool_${round}`);
    assert.equal(block.parts[0].thought_signature, 'skip_thought_signature_validator');
    assert.equal(block.parts[0].thoughtSignature, 'skip_thought_signature_validator');
  }
});

test('adds signature aliases only to the first function call in each model block', () => {
  const calls = [
    { id: 'call_search', type: 'function', function: { name: 'search', arguments: '{}' } },
    { id: 'call_stat', type: 'function', function: { name: 'stat', arguments: '{"path":"."}' } },
    { id: 'call_read', type: 'function', function: { name: 'default_api:read', arguments: '{"filePath":"README.md"}' } }
  ];
  const { request } = convertOpenAIChatRequest({
    model: 'grav/gemini-3.8-flash-high',
    messages: [
      { role: 'user', content: 'Inspect the project.' },
      { role: 'assistant', content: null, tool_calls: calls.slice(0, 2) },
      { role: 'tool', tool_call_id: 'call_search', name: 'search', content: 'found' },
      { role: 'tool', tool_call_id: 'call_stat', name: 'stat', content: 'directory' },
      { role: 'assistant', content: null, tool_calls: [calls[2]] },
      { role: 'tool', tool_call_id: 'call_read', name: 'default_api:read', content: 'file' }
    ]
  });
  const modelBlocks = request.contents.filter((content) => content.role === 'model');
  const firstCall = modelBlocks[0].parts[0];
  const thirdCall = modelBlocks[1].parts[0];

  assert.equal(firstCall.functionCall.name, 'search');
  assert.equal(firstCall.thought_signature, 'skip_thought_signature_validator');
  assert.equal(firstCall.thoughtSignature, 'skip_thought_signature_validator');
  assert.equal(modelBlocks[0].parts[1].functionCall.name, 'stat');
  assert.equal(modelBlocks[0].parts[1].thought_signature, undefined);
  assert.equal(modelBlocks[0].parts[1].thoughtSignature, undefined);
  assert.equal(thirdCall.functionCall.name, 'default_api_read');
  assert.equal(thirdCall.thought_signature, 'skip_thought_signature_validator');
  assert.equal(thirdCall.thoughtSignature, 'skip_thought_signature_validator');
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

const UNSUPPORTED_SCHEMA_KEYWORDS = [
  '$schema', '$id', '$comment', '$ref', '$defs', 'definitions', 'additionalProperties',
  'const', 'propertyNames', 'patternProperties', 'if', 'then', 'else', 'not',
  'unevaluatedProperties', 'unevaluatedItems', 'dependentRequired', 'dependentSchemas',
  'minContains', 'maxContains', 'minLength', 'maxLength', 'exclusiveMinimum',
  'exclusiveMaximum', 'pattern', 'minItems', 'maxItems', 'format', 'default',
  'examples', 'title'
];

function collectSchemaKeys(node, found = new Set()) {
  if (Array.isArray(node)) {
    for (const item of node) collectSchemaKeys(item, found);
    return found;
  }
  if (!node || typeof node !== 'object') return found;
  for (const [key, value] of Object.entries(node)) {
    found.add(key);
    collectSchemaKeys(value, found);
  }
  return found;
}

function convertToolParameters(parameters) {
  const converted = convertOpenAIChatRequest({
    model: 'grav/gemini-3.8-flash-high',
    tools: [{ type: 'function', function: { name: 'do_thing', description: 'Do the thing', parameters } }],
    messages: [{ role: 'user', content: 'go' }]
  });
  return converted.request.tools[0].functionDeclarations[0].parameters;
}

test('strips JSON Schema keywords that the Antigravity gateway rejects', () => {
  const parameters = convertToolParameters({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    required: ['path', 'ghost'],
    properties: {
      path: { type: 'string', minLength: 1 },
      offset: { type: 'integer', exclusiveMinimum: 0, exclusiveMaximum: 100, default: 10 },
      mode: { const: 'fast' },
      tags: { type: 'array', items: { type: 'string' }, minItems: 0 },
      nested: { type: 'object', properties: { flag: { type: 'boolean' } }, additionalProperties: false },
      maybe: { type: ['string', 'null'] },
      either: { anyOf: [{ type: 'string' }, { type: 'number' }] }
    }
  });

  const keys = collectSchemaKeys(parameters);
  for (const keyword of UNSUPPORTED_SCHEMA_KEYWORDS) {
    assert.equal(keys.has(keyword), false, `unsupported keyword survived: ${keyword}`);
  }
});

test('normalizes types, flattens unions and prunes unknown required entries', () => {
  const parameters = convertToolParameters({
    type: 'object',
    required: ['path', 'ghost'],
    properties: {
      path: { type: 'string' },
      offset: { type: 'integer', exclusiveMinimum: 0 },
      mode: { const: 'fast' },
      tags: { type: 'array', items: { type: 'string' } },
      nested: { type: 'object', properties: { flag: { type: 'boolean' } } },
      maybe: { type: ['string', 'null'] },
      either: { anyOf: [{ type: 'string' }, { type: 'number' }] }
    }
  });

  assert.equal(parameters.type, 'OBJECT');
  assert.deepEqual(parameters.required, ['path']);
  assert.equal(parameters.properties.path.type, 'STRING');
  assert.equal(parameters.properties.offset.type, 'INTEGER');
  assert.deepEqual(parameters.properties.mode.enum, ['fast']);
  assert.equal(parameters.properties.tags.type, 'ARRAY');
  assert.equal(parameters.properties.tags.items.type, 'STRING');
  assert.equal(parameters.properties.nested.properties.flag.type, 'BOOLEAN');
  assert.equal(parameters.properties.maybe.type, 'STRING');
  assert.match(parameters.properties.maybe.description, /nullable/i);
  assert.ok(['STRING', 'NUMBER'].includes(parameters.properties.either.type));
  assert.equal('anyOf' in parameters.properties.either, false);
});

test('does not emit non-string enum values for boolean const schemas', () => {
  const parameters = convertToolParameters({
    type: 'object',
    properties: {
      enabled: { type: 'boolean', const: true }
    }
  });

  assert.equal(parameters.properties.enabled.type, 'BOOLEAN');
  assert.equal('enum' in parameters.properties.enabled, false);
  assert.match(parameters.properties.enabled.description, /must be true/i);
});

test('replaces $ref with a description hint instead of forwarding the reference', () => {
  const parameters = convertToolParameters({
    type: 'object',
    properties: { target: { $ref: '#/$defs/Target' } }
  });

  assert.equal(parameters.properties.target.type, 'OBJECT');
  assert.match(parameters.properties.target.description, /Target/);
});

test('keeps plain JSON schemas intact', () => {
  const parameters = convertToolParameters({
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city']
  });

  assert.deepEqual(parameters, {
    type: 'OBJECT',
    properties: { city: { type: 'STRING' } },
    required: ['city']
  });
});
