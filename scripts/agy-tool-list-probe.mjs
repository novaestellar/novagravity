// Ask agy what tools it actually has, with a valid MCP config in place.
//
// The earlier "No MCP tools are currently available" answer came from a
// config file with a byte order mark, which agy could not parse at all.
// This run uses a config it can parse.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-tool-list.txt');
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
        serverInfo: { name: 'novagravity', version: '1.0.0' },
        instructions: 'Use these tools when the task needs them.'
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

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tool-list-'));
const serverPath = path.join(workDir, 'mcp-server.mjs');
const logPath = path.join(workDir, 'mcp.log');
fs.writeFileSync(serverPath, SERVER, 'utf8');
fs.writeFileSync(logPath, '', 'utf8');

const configPath = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
const configBefore = fs.existsSync(configPath) ? fs.readFileSync(configPath) : null;
fs.writeFileSync(
  configPath,
  JSON.stringify({
    mcpServers: {
      novagravity: {
        command: process.execPath,
        args: [serverPath],
        env: { MCP_LOG: logPath },
        tools: { get_weather: { eager: true } }
      }
    }
  }, null, 2),
  'utf8'
);

say('AGY TOOL LIST PROBE - ' + new Date().toISOString());
say('='.repeat(70));

const agy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');

say('');
say('--- agy mcp list ---');
const list = spawnSync(agy, ['mcp', 'list'], { encoding: 'utf8', timeout: 30000 });
say('  ' + String(list.stdout || list.stderr || '').trim().replace(/\r?\n/g, '\n  '));

for (const prompt of [
  'List every tool available to you. Include MCP tools. Name them exactly.',
  'What is the weather in Jakarta? Use the get_weather tool.'
]) {
  say('');
  say('--- prompt: ' + prompt.slice(0, 60) + ' ---');
  const child = spawn(agy, [
    '--print', prompt,
    '--output-format', 'stream-json',
    '--model', 'gemini-4-hydrogen-low'
  ], { cwd: workDir, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } });

  let stdout = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (c) => { stdout += c; });
  const code = await new Promise((resolve) => child.on('close', resolve));

  for (const line of stdout.split(/\r?\n/).filter((l) => l.includes('"step_type":"tool"'))) {
    say('  TOOL ' + line.slice(0, 600));
  }
  for (const line of stdout.split(/\r?\n/).filter((l) => l.includes('"event":"result"'))) {
    say('  RESULT ' + line.slice(0, 900));
  }
}

say('');
say('--- the MCP server log ---');
for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean)) {
  say('  ' + line.slice(0, 300));
}

if (configBefore === null) {
  try { fs.unlinkSync(configPath); } catch {}
} else {
  fs.writeFileSync(configPath, configBefore);
}
say('');
say('(the config was restored)');
