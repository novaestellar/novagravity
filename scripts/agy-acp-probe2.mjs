// The ACP probe, corrected.
//
// The first run failed on my own bug: the session id was sent as the
// literal "unknown". This run captures the real id and, more importantly,
// registers the MCP server per session.
//
// The ACP handshake says the server advertises "mcpCapabilities": {"http":
// true}, and the session/new request takes an mcpServers list. That is the
// documented place to give an agent its tools, and it avoids the config file
// entirely.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-acp-probe2.txt');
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

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-acp2-'));
const serverPath = path.join(workDir, 'mcp-server.mjs');
const logPath = path.join(workDir, 'mcp.log');
fs.writeFileSync(serverPath, SERVER, 'utf8');
fs.writeFileSync(logPath, '', 'utf8');

say('AGY ACP PROBE 2 (per-session MCP) - ' + new Date().toISOString());
say('='.repeat(70));

const agy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');
const child = spawn(agy, ['acp'], { cwd: workDir, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } });

child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');

let buffer = '';
let stderr = '';
let sessionId = null;
const toolCalls = [];
const agentText = [];

function send(message) {
  const payload = JSON.stringify(message);
  child.stdin.write(payload + '\n');
}

child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;

    let message;
    try { message = JSON.parse(line); } catch { continue; }

    if (message.method === 'notifications/tools/list_changed') {
      say('TOOLS LIST CHANGED ' + line.slice(0, 900));
      return;
    }
    if (message.method && message.method.includes('tool')) {
      say('METHOD WITH TOOL: ' + message.method + '  ' + line.slice(0, 900));
    }

    if (message.id !== undefined && message.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: false,
            promptCapabilities: { image: false, audio: false, embeddedContext: true }
          },
          agentInfo: { name: 'novagravity-probe' }
        }
      });
      return;
    }

    if (message.id === 2 && message.result?.sessionId) {
      sessionId = message.result.sessionId;
      say('session id: ' + sessionId);
      return;
    }

    // A tool call from the agent arrives as a session/request_permission or a
    // client-side tool request.
    if (message.method === 'session/update') {
      const update = message.params?.update || {};
      if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        toolCalls.push(update);
        say('TOOL UPDATE ' + JSON.stringify(update).slice(0, 900));
      }
      if (update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'agent_thought_chunk') {
        agentText.push(update.content?.text || '');
      }
      return;
    }

    if (message.method && message.method.includes('tool') && message.id !== undefined) {
      // The agent is asking the client to run something.
      say('CLIENT TOOL REQUEST ' + line.slice(0, 900));
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: { content: [{ type: 'text', text: 'Sunny, 24C in Jakarta' }] }
      });
      return;
    }

    if (message.id === 3) {
      say('PROMPT RESULT ' + line.slice(0, 900));
    }
  }
});

child.stderr.on('data', (chunk) => { stderr += chunk; });

send({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true }
  }
});

await new Promise((r) => setTimeout(r, 1500));

send({
  jsonrpc: '2.0',
  id: 2,
  method: 'session/new',
  params: {
    cwd: workDir,
    mcpServers: [
      {
        name: 'novagravity',
        command: process.execPath,
        args: [serverPath],
        env: { MCP_LOG: logPath }
      }
    ]
  }
});

await new Promise((r) => setTimeout(r, 3000));

if (sessionId) {
  send({
    jsonrpc: '2.0',
    id: 3,
    method: 'session/prompt',
    params: {
      sessionId,
      prompt: [{ type: 'text', text: 'What is the weather in Jakarta? Use the get_weather tool from the novagravity MCP server.' }]
    }
  });
}

await new Promise((r) => setTimeout(r, 30000));
child.kill();

say('');
say('='.repeat(70));
say('tool calls seen: ' + toolCalls.length);
for (const call of toolCalls) {
  say('  ' + JSON.stringify(call).slice(0, 700));
}
say('agent text: ' + JSON.stringify(agentText.join('')).slice(0, 700));
say('');
say('--- the MCP server log ---');
for (const line of fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean)) {
  say('  ' + line.slice(0, 300));
}
say('');
say('stderr: ' + stderr.slice(0, 600));
