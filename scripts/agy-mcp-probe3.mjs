// Third MCP attempt: a working server, a config without a BOM.
//
// The first two attempts failed for a reason that had nothing to do with
// eager loading or the protocol version: the config file was written with a
// byte order mark, so agy could not parse it at all. The server connected
// because agy falls back to another path, but the tool never registered.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-mcp-probe3.txt');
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
      // Exactly the shape the working AGY-run MCP server uses: echo the
      // requested protocol version, advertise tools with listChanged false,
      // and include the instructions field.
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

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp3-'));
const serverPath = path.join(workDir, 'mcp-server.mjs');
const logPath = path.join(workDir, 'mcp.log');
fs.writeFileSync(serverPath, SERVER, 'utf8');
fs.writeFileSync(logPath, '', 'utf8');

// The config, written without a byte order mark. agy cannot parse a BOM
// here, and a config it cannot parse means the tools never register.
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

say('AGY MCP PROBE 3 (no BOM) - ' + new Date().toISOString());
say('='.repeat(70));

const agy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');

say('');
say('--- agy mcp list ---');
const list = spawnSync(agy, ['mcp', 'list'], { encoding: 'utf8', timeout: 30000 });
say('  ' + String(list.stdout || list.stderr || '').trim().replace(/\r?\n/g, '\n  '));

const child = spawn(agy, [
  '--print', 'What is the weather in Jakarta? Use the get_weather tool.',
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

say('');
say('exit code: ' + code);
say('');
say('--- tool steps ---');
for (const line of stdout.split(/\r?\n/).filter((l) => l.includes('"step_type":"tool"'))) {
  say('  ' + line.slice(0, 700));
}
say('');
say('--- result ---');
for (const line of stdout.split(/\r?\n/).filter((l) => l.includes('"event":"result"'))) {
  say('  ' + line.slice(0, 700));
}
say('');
say('--- stderr ---');
say('  ' + stderr.slice(0, 500));
say('');
say('--- the MCP server log ---');
for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean)) {
  say('  ' + line.slice(0, 300));
}

// Put the config back exactly as it was.
if (configBefore === null) {
  try { fs.unlinkSync(configPath); } catch {}
} else {
  fs.writeFileSync(configPath, configBefore);
}
say('');
say('(the config was restored)');
