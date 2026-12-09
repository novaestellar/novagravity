// The last blocker: can an MCP server's tools reach agy's native tool
// declarations?
//
// The earlier attempts failed, but one of them failed for a reason that had
// nothing to do with eager loading: the config file carried a byte order
// mark, so agy could not parse it at all. The config was registered with
// the official command this time, and the eager flag is added without
// touching the encoding.
//
// The docs also mention that agy writes each server's tool schema files to
// disk during initialization. Those files are the proof that the server was
// actually registered, so they are searched for afterwards.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-mcp-final.txt');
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
      reply({
        protocolVersion: request.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'novagravity', version: '1.0.0' }
      });
    } else if (request.method === 'ping') {
      reply({});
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
          }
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

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-final-'));
const serverPath = path.join(workDir, 'mcp-server.mjs');
const logPath = path.join(workDir, 'mcp.log');
fs.writeFileSync(serverPath, SERVER, 'utf8');
fs.writeFileSync(logPath, '', 'utf8');

const agy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');
const configPath = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
const configBefore = fs.existsSync(configPath) ? fs.readFileSync(configPath) : null;

say('AGY MCP FINAL PROBE - ' + new Date().toISOString());
say('='.repeat(70));

// Register with the official command, so the config is written by agy itself
// and its encoding is whatever agy expects.
const add = spawnSync(agy, ['mcp', 'add', 'novagravity', process.execPath, serverPath], {
  encoding: 'utf8',
  timeout: 30000,
  env: { ...process.env, MCP_LOG: logPath }
});
say('mcp add: ' + String(add.stdout || add.stderr || '').trim());

// Now add the eager flag, writing the file without a byte order mark.
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
config.mcpServers.novagravity.env = { MCP_LOG: logPath };
config.mcpServers.novagravity.tools = { get_weather: { eager: true } };
fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
const bytes = fs.readFileSync(configPath);
say('config first bytes: ' + bytes[0] + ',' + bytes[1] + ',' + bytes[2] + '  (a BOM is 239,187,191)');

say('');
say('--- agy mcp list ---');
const list = spawnSync(agy, ['mcp', 'list'], { encoding: 'utf8', timeout: 30000 });
say('  ' + String(list.stdout || list.stderr || '').trim().replace(/\r?\n/g, '\n  '));

// Look for the schema files the docs mention.
const geminiRoot = path.join(os.homedir(), '.gemini');
const before = new Set();
for (const dir of [geminiRoot, workDir]) {
  const walk = (base, depth = 0) => {
    if (depth > 4) return;
    let entries = [];
    try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(base, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else before.add(full);
    }
  };
  walk(dir);
}

say('');
say('--- the run ---');
const child = spawn(agy, [
  '--print', 'What is the weather in Jakarta? Use the get_weather tool.',
  '--output-format', 'stream-json',
  '--model', 'gemini-4-hydrogen-low'
], { cwd: workDir, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } });

let stdout = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (c) => { stdout += c; });
const code = await new Promise((resolve) => child.on('close', resolve));

say('exit code: ' + code);

const initLine = stdout.split(/\r?\n/).find((l) => l.includes('"event":"init"')) || '';
const toolNames = [...initLine.matchAll(/"([a-zA-Z0-9_]{3,})"/g)].map((m) => m[1]);
const mcpTools = toolNames.filter((n) => /mcp|weather/i.test(n));
say('init tool count: ' + toolNames.length);
say('mcp-ish tool names in init: ' + (mcpTools.length ? mcpTools.join(', ') : '(none)'));

for (const line of stdout.split(/\r?\n/).filter((l) => l.includes('"step_type":"tool"'))) {
  say('TOOL ' + line.slice(0, 600));
}
for (const line of stdout.split(/\r?\n/).filter((l) => l.includes('"event":"result"'))) {
  say('RESULT ' + line.slice(0, 600));
}

say('');
say('--- new files under .gemini (the schema files) ---');
const after = [];
const walk = (base, depth = 0) => {
  if (depth > 4) return;
  let entries = [];
  try { entries = fs.readdirSync(base, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(base, entry.name);
    if (entry.isDirectory()) walk(full, depth + 1);
    else if (!before.has(full)) after.push(full);
  }
};
walk(geminiRoot);
for (const file of after.slice(0, 20)) say('  ' + file);
if (!after.length) say('  (none)');

say('');
say('--- the MCP server log ---');
for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean)) {
  say('  ' + line.slice(0, 250));
}

if (configBefore === null) {
  try { fs.unlinkSync(configPath); } catch {}
} else {
  fs.writeFileSync(configPath, configBefore);
}
say('');
say('(the config was restored)');
