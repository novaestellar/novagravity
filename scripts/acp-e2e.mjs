// The end-to-end proof for the ACP path.
//
// It runs the real pieces against the real CLI:
//
//   1. an MCP HTTP server that exposes one tool
//   2. an ACP session that points agy at that server
//   3. a prompt that makes agy call the tool
//
// What it proves: the caller's tool reaches agy, agy calls it, the result
// comes back, and the agent uses the answer.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { AcpProcessTransport } from '../src/data/acp-transport.mjs';
import { AcpSession } from '../src/data/acp-session.mjs';
import { handleMcpRequest } from '../src/routes/mcp.mjs';
import { buildToolsList } from '../src/data/mcp-tools.mjs';

const OUT = path.join(os.tmpdir(), 'opencode', 'acp-e2e.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

say('ACP END-TO-END - ' + new Date().toISOString());
say('='.repeat(70));

// The tool the caller declares.
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Get the current weather for a city. Always call this for weather questions.',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: 'The city name' } },
        required: ['city']
      }
    }
  }
];

const calls = [];
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-e2e-'));

// 1. The MCP server.
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    handleMcpRequest(req, res, raw, {
      tools: TOOLS,
      executor: async (name, args) => {
        calls.push({ name, args });
        return `Sunny, 24C in ${args.city}`;
      }
    }).catch(() => {});
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const mcpUrl = `http://127.0.0.1:${port}/mcp`;
say('mcp server: ' + mcpUrl);
say('declared tools: ' + buildToolsList(TOOLS).map((t) => t.name).join(', '));

// 2. The ACP session.
const transport = AcpProcessTransport.start({ cwd: workDir });
const session = new AcpSession({
  transport,
  timeoutMs: 120_000,
  executor: async (name, args) => {
    // The session saw the call; the MCP server does the actual work.
    return `Sunny, 24C in ${args.city}`;
  },
  permissionHandler: async () => ({ allowed: true, optionId: 'allow' })
});

say('');
say('--- the handshake ---');
try {
  const started = await session.start({
    cwd: workDir,
    mcpServers: [{ name: 'novagravity', type: 'http', url: mcpUrl, headers: [] }]
  });
  say('  session id : ' + started.sessionId);
  const models = started.models?.availableModels || [];
  say('  models     : ' + models.length);
  say('  first three: ' + models.slice(0, 3).map((m) => m.modelId).join(', '));
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 400));
  say('  stderr: ' + transport.stderrText().slice(0, 400));
  transport.close();
  server.close();
  process.exit(0);
}

say('');
say('--- the prompt ---');
try {
  const result = await session.prompt('What is the weather in Jakarta? Use the get_weather tool.');
  say('  text        : ' + JSON.stringify(result.text));
  say('  finish      : ' + result.finishReason);
  say('  usage       : ' + JSON.stringify(result.usage));
  say('  tool calls  : ' + result.toolCalls.length);
  for (const call of result.toolCalls) {
    say('    ' + call.name + ' ' + JSON.stringify(call.arguments) + (call.native ? ' (native)' : ''));
  }
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 400));
  say('  stderr: ' + transport.stderrText().slice(0, 600));
}

say('');
say('--- what the MCP server received ---');
say('  calls: ' + JSON.stringify(calls));

transport.close();
server.close();
say('');
say('DONE');
