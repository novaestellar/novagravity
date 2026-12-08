// Does an MCP server's tool become a native tool declaration inside agy?
//
// This decides the whole architecture. If yes, novagravity can expose the
// OpenAI client's function declarations as an MCP server, and agy will call
// them. If no, the agy path cannot serve OpenAI tool calls.
//
// The server here is deliberately tiny: one tool, one argument, one result.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-mcp-probe.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

// A minimal MCP server over stdio: it answers initialize, tools/list and
// tools/call, and does nothing else.
const SERVER = `
import fs from 'node:fs';
const log = (msg) => fs.appendFileSync(process.env.MCP_LOG, msg + '\\n');
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\\n')) !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let request;
    try { request = JSON.parse(line); } catch { continue; }
    log('recv ' + JSON.stringify(request));
    const reply = (result) => {
      const payload = JSON.stringify({ jsonrpc: '2.0', id: request.id, result });
      process.stdout.write(payload + '\\n');
      log('sent ' + payload);
    };
    if (request.method === 'initialize') {
      reply({
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'novagravity-probe', version: '0.0.1' }
      });
    } else if (request.method === 'tools/list') {
      reply({
        tools: [{
          name: 'get_weather',
          description: 'Get the current weather for a city.',
          inputSchema: {
            type: 'object',
            properties: { city: { type: 'string', description: 'The city name' } },
            required: ['city']
          }
        }]
      });
    } else if (request.method === 'tools/call') {
      log('CALL ' + JSON.stringify(request.params));
      reply({
        content: [{ type: 'text', text: 'Sunny, 24C in ' + (request.params?.arguments?.city || 'unknown') }]
      });
    } else {
      reply({});
    }
  }
});
`;

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-probe-'));
const serverPath = path.join(workDir, 'mcp-server.mjs');
const logPath = path.join(workDir, 'mcp.log');
fs.writeFileSync(serverPath, SERVER, 'utf8');
fs.writeFileSync(logPath, '', 'utf8');

say('AGY MCP PROBE - ' + new Date().toISOString());
say('='.repeat(70));
say('work dir: ' + workDir);

// The MCP config agy reads from the workspace.
fs.mkdirSync(path.join(workDir, '.agents'), { recursive: true });
fs.writeFileSync(
  path.join(workDir, '.agents', 'mcp_config.json'),
  JSON.stringify({
    mcpServers: {
      novagravity: {
        command: process.execPath,
        args: [serverPath],
        env: { MCP_LOG: logPath },
        // Eager loading registers the tool in the model's native tool
        // declarations. Without it the tool stays lazy, and the model never
        // sees it. The map is per tool, not per server.
        tools: {
          get_weather: { eager: true }
        },
        enabledTools: ['get_weather']
      }
    }
  }, null, 2),
  'utf8'
);

const agy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');
const prompt = process.argv[2] || 'Use the get_weather tool for the city Jakarta and tell me the weather.';
const child = spawn(agy, [
  '--print',
  prompt,
  '--output-format', 'stream-json',
  '--model', 'gemini-4-hydrogen-low',
  '--mode', 'auto'
], { cwd: workDir, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } });

let stdout = '';
let stderr = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (c) => { stdout += c; });
child.stderr.setEncoding('utf8');
child.stderr.on('data', (c) => { stderr += c; });

const code = await new Promise((resolve) => child.on('close', resolve));

say('');
say('exit code: ' + code);
say('');
say('--- agy stdout ---');
for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
  // The init line carries the full tool list, so it is written in full.
  const isInit = line.includes('"event":"init"');
  say('  ' + line.slice(0, isInit ? 4000 : 700));
}
say('');
say('--- agy stderr (first 800) ---');
say('  ' + stderr.slice(0, 800));
say('');
say('--- the MCP server log ---');
for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean)) {
  say('  ' + line.slice(0, 500));
}
