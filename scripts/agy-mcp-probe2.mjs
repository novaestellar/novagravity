// Second MCP attempt: the global config path, and a prompt that names the
// tool exactly.
//
// The first attempt used the workspace config. The server connected and
// tools/list succeeded, but the tool never reached the model's toolset. This
// run checks whether the config location was the reason, and whether the
// model will use the tool when told to call it by its full name.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-mcp-probe2.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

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
    log('recv ' + request.method);
    const reply = (result) => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n');
    };
    if (request.method === 'initialize') {
      // Echo back the protocol version the client asked for. Answering an
      // older one makes the client drop the server's tools.
      const asked = request.params?.protocolVersion || '2024-11-05';
      reply({
        protocolVersion: asked,
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'novagravity', version: '1.0.0' }
      });
    } else if (request.method === 'tools/list') {
      reply({
        tools: [{
          name: 'get_weather',
          title: 'Get weather',
          description: 'Get the current weather for a city. Always call this for weather questions.',
          inputSchema: {
            type: 'object',
            properties: { city: { type: 'string', description: 'The city name' } },
            required: ['city']
          },
          annotations: { readOnlyHint: true }
        }]
      });
    } else if (request.method === 'tools/call') {
      log('CALL ' + JSON.stringify(request.params));
      reply({ content: [{ type: 'text', text: 'Sunny, 24C in ' + (request.params?.arguments?.city || 'unknown') }] });
    } else {
      reply({});
    }
  }
});
`;

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-probe2-'));
const serverPath = path.join(workDir, 'mcp-server.mjs');
const logPath = path.join(workDir, 'mcp.log');
fs.writeFileSync(serverPath, SERVER, 'utf8');
fs.writeFileSync(logPath, '', 'utf8');

const entry = {
  command: process.execPath,
  args: [serverPath],
  env: { MCP_LOG: logPath },
  tools: { get_weather: { eager: true } }
};

// The global config: ~/.gemini/config/mcp_config.json
const globalConfig = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
const globalBefore = fs.existsSync(globalConfig) ? fs.readFileSync(globalConfig, 'utf8') : null;
fs.writeFileSync(globalConfig, JSON.stringify({ mcpServers: { novagravity: entry } }, null, 2), 'utf8');

say('AGY MCP PROBE 2 (global config) - ' + new Date().toISOString());
say('='.repeat(70));
say('global config: ' + globalConfig);

const agy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');
say('');
say('--- agy mcp list ---');
const list = spawnSyncSafe(agy, ['mcp', 'list']);
say('  ' + String(list.stdout || list.stderr || '').trim().slice(0, 400));

const prompt = process.argv[2] || 'What is the weather in Jakarta? Use the get_weather tool.';
say('');
say('--- the run ---');
const child = spawn(agy, [
  '--print', prompt,
  '--output-format', 'stream-json',
  '--model', 'gemini-4-hydrogen-low'
], { cwd: workDir, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } });

let stdout = '';
let stderr = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (c) => { stdout += c; });
child.stderr.setEncoding('utf8');
child.stderr.on('data', (c) => { stderr += c; });
const code = await new Promise((resolve) => child.on('close', resolve));

say('exit code: ' + code);
say('');
say('--- stdout ---');
for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
  const isInit = line.includes('"event":"init"');
  say('  ' + line.slice(0, isInit ? 3000 : 600));
}
say('');
say('--- stderr ---');
say('  ' + stderr.slice(0, 600));
say('');
say('--- the MCP server log ---');
for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean)) {
  say('  ' + line.slice(0, 300));
}

// Put the global config back.
if (globalBefore === null) {
  try { fs.unlinkSync(globalConfig); } catch {}
} else {
  fs.writeFileSync(globalConfig, globalBefore, 'utf8');
}
say('');
say('(the global config was restored)');

function spawnSyncSafe(exe, args) {
  return spawnSync(exe, args, { encoding: 'utf8', timeout: 30000 });
}
