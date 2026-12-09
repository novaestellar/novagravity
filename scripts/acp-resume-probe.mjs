// What does the agent do when a session is loaded, and does it see the MCP
// tools again?
//
// The second turn of a tool call has to reach the agent, so the conversation
// has to be resumed. This checks which request actually works.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import { AcpProcessTransport } from '../src/data/acp-transport.mjs';
import { AcpSession } from '../src/data/acp-session.mjs';
import { handleMcpRequest, setSessionTools } from '../src/routes/mcp.mjs';

const OUT = path.join(os.tmpdir(), 'opencode', 'acp-resume-probe.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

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

// A tiny MCP server that records what it was asked.
const calls = [];
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    handleMcpRequest(req, res, raw, { conversationKey: 'probe' }).catch(() => {});
    try {
      const parsed = JSON.parse(raw || '{}');
      if (parsed.method) calls.push(parsed.method);
    } catch {}
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const mcpUrl = `http://127.0.0.1:${port}/mcp?conversation=probe`;

setSessionTools('probe', TOOLS);

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-resume-'));

say('ACP RESUME PROBE - ' + new Date().toISOString());
say('='.repeat(70));

// The first turn: the agent asks for the tool.
const transport1 = AcpProcessTransport.start({ cwd: workDir });
const session1 = new AcpSession({ transport: transport1, timeoutMs: 120_000 });
await session1.start({ cwd: workDir, mcpServers: [{ name: 'novagravity', type: 'http', url: mcpUrl, headers: [] }] });
const first = await session1.prompt('What is the weather in Jakarta? Use the get_weather tool.');
say('');
say('turn 1 conversation id : ' + first.conversationId);
say('turn 1 text            : ' + JSON.stringify(first.text));
say('turn 1 tool calls      : ' + first.toolCalls.length);
for (const call of first.toolCalls) say('    ' + call.name + ' ' + JSON.stringify(call.arguments));
say('mcp calls so far       : ' + JSON.stringify(calls));
transport1.close();

// The second turn: load the conversation and ask again.
say('');
say('--- turn 2: session/load ---');
const transport2 = AcpProcessTransport.start({ cwd: workDir });
const session2 = new AcpSession({ transport: transport2, timeoutMs: 120_000 });
const loaded = await session2.start({
  cwd: workDir,
  mcpServers: [{ name: 'novagravity', type: 'http', url: mcpUrl, headers: [] }],
  resumeConversationId: first.conversationId
});
say('loaded session id : ' + loaded.sessionId);
const second = await session2.prompt('The tool answered: Sunny, 24C in Jakarta. Now tell me the weather in one short sentence.');
say('turn 2 text       : ' + JSON.stringify(second.text));
say('turn 2 tool calls : ' + second.toolCalls.length);
for (const call of second.toolCalls) say('    ' + call.name + ' ' + JSON.stringify(call.arguments));
say('mcp calls total   : ' + JSON.stringify(calls));
transport2.close();
server.close();
