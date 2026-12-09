import test from 'node:test';
import assert from 'node:assert/strict';

import { toMcpToolDefinition, buildToolsList, toMcpCallResult } from '../src/data/mcp-tools.mjs';

// The client's own function declarations have to reach agy as MCP tools.
//
// agy reads each tool's schema from a file, then calls it through
// call_mcp_tool with the server name, the tool name and the arguments. The
// shape below is the one agy wrote to disk during the probe:
//
//   {"name":"get_weather","description":"...","parameters":{...}}

test('an_openai_function_becomes_an_mcp_tool_definition', () => {
  const definition = toMcpToolDefinition({
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Get the weather for a city.',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: 'The city name' } },
        required: ['city']
      }
    }
  });

  assert.equal(definition.name, 'get_weather');
  assert.equal(definition.description, 'Get the weather for a city.');
  // The MCP protocol names the field inputSchema. Sending "parameters"
  // leaves the agent with a null schema, and a tool with no schema is never
  // called.
  assert.equal(definition.inputSchema.type, 'object');
  assert.deepEqual(definition.inputSchema.required, ['city']);
  assert.equal(definition.parameters, undefined);
});

test('a_function_without_a_description_still_gets_one', () => {
  // agy reads the description to decide whether the tool is worth calling.
  const definition = toMcpToolDefinition({
    type: 'function',
    function: { name: 'ping', parameters: { type: 'object', properties: {} } }
  });

  assert.ok(definition.description.length > 0);
});

test('a_function_without_parameters_still_gets_an_object_schema', () => {
  const definition = toMcpToolDefinition({
    type: 'function',
    function: { name: 'ping' }
  });

  assert.equal(definition.inputSchema.type, 'object');
  assert.deepEqual(definition.inputSchema.properties, {});
});

test('a_malformed_function_is_skipped_rather_than_crashing', () => {
  assert.equal(toMcpToolDefinition(null), null);
  assert.equal(toMcpToolDefinition({}), null);
  assert.equal(toMcpToolDefinition({ type: 'function' }), null);
  assert.equal(toMcpToolDefinition({ type: 'function', function: {} }), null);
});

test('a_non_function_tool_is_skipped', () => {
  assert.equal(toMcpToolDefinition({ type: 'web_search' }), null);
});

test('the_tools_list_holds_only_the_valid_functions', () => {
  const list = buildToolsList([
    { type: 'function', function: { name: 'a', parameters: { type: 'object', properties: {} } } },
    { type: 'function', function: {} },
    null,
    { type: 'function', function: { name: 'b', parameters: { type: 'object', properties: {} } } }
  ]);

  assert.equal(list.length, 2);
  assert.deepEqual(list.map((tool) => tool.name), ['a', 'b']);
});

test('a_tool_result_becomes_an_mcp_text_result', () => {
  const result = toMcpCallResult('the weather is sunny');

  assert.equal(result.content[0].type, 'text');
  assert.equal(result.content[0].text, 'the weather is sunny');
  assert.equal(result.isError, undefined);
});

test('a_failed_tool_result_is_marked_as_an_error', () => {
  const result = toMcpCallResult('the tool blew up', { isError: true });

  assert.equal(result.isError, true);
  assert.equal(result.content[0].text, 'the tool blew up');
});

test('a_tool_result_that_is_an_object_becomes_json_text', () => {
  const result = toMcpCallResult({ temperature: 24, sky: 'sunny' });

  assert.equal(result.content[0].type, 'text');
  assert.deepEqual(JSON.parse(result.content[0].text), { temperature: 24, sky: 'sunny' });
});

test('a_tool_result_that_is_null_becomes_an_empty_text', () => {
  const result = toMcpCallResult(null);

  assert.equal(result.content[0].type, 'text');
  assert.equal(result.content[0].text, '');
});
