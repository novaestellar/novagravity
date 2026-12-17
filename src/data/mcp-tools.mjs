/**
 * The client's own function declarations, shaped as MCP tools.
 *
 * The point of the ACP path is that the tool set stays the caller's. agy
 * reads each tool's schema from a file and then calls it through
 * `call_mcp_tool`, so a function declaration has to be translated into the
 * shape agy writes to disk:
 *
 *   {"name":"get_weather","description":"...","parameters":{...}}
 *
 * The translation is deliberately lossless in the direction that matters:
 * the name, the description and the parameter schema all survive, because
 * agy decides whether to call a tool from those.
 */

/**
 * What the agent sees when it calls a tool the caller owns.
 *
 * The tool itself runs in the caller's process, so the agent is told to wait
 * for the caller's answer rather than given a made-up one. This is not an
 * answer: a turn that ends with only this text is a failure, not a reply -
 * the caller has nothing to run and the agent has nothing to say.
 */
export const PENDING_MARKER = 'The tool is executed by the caller. Await its answer.';

/**
 * One OpenAI function declaration as an MCP tool definition.
 *
 * Returns null for anything that is not a usable function declaration, so a
 * malformed entry is skipped rather than taking the whole request down.
 *
 * The schema travels under `inputSchema`, which is the field the MCP
 * protocol defines. The agent reads it from there and writes its own file
 * with a `parameters` key; sending `parameters` instead leaves the agent
 * with a null schema, and a tool with no schema is never called.
 */
export function toMcpToolDefinition(tool) {
  if (!tool || typeof tool !== 'object') return null;
  if (tool.type !== 'function') return null;

  const fn = tool.function;
  if (!fn || typeof fn !== 'object') return null;

  const name = typeof fn.name === 'string' ? fn.name.trim() : '';
  if (!name) return null;

  const schema = fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : {};

  return {
    name,
    description: typeof fn.description === 'string' && fn.description.trim()
      ? fn.description.trim()
      : `The ${name} tool.`,
    inputSchema: {
      type: typeof schema.type === 'string' ? schema.type : 'object',
      properties: schema.properties && typeof schema.properties === 'object' ? schema.properties : {},
      required: Array.isArray(schema.required) ? schema.required : []
    }
  };
}

/**
 * The tool definitions for a whole request.
 */
export function buildToolsList(tools) {
  if (!Array.isArray(tools)) return [];
  return tools
    .map((tool) => toMcpToolDefinition(tool))
    .filter(Boolean);
}

/**
 * A tool result in the shape MCP expects.
 *
 * The result travels back to agy as text. An object is serialised, because
 * agy shows the text to the model and a JSON blob is what a tool that
 * returns data usually means.
 */
export function toMcpCallResult(value, { isError = false } = {}) {
  let text;
  if (value === null || value === undefined) {
    text = '';
  } else if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }

  const result = { content: [{ type: 'text', text }] };
  if (isError) result.isError = true;
  return result;
}
