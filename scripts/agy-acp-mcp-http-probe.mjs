// Can agy take its tools from an MCP server that the client supplies?
//
// agy acp advertises mcpCapabilities: { http: true }, and the session/new
// request accepts an mcpServers list. The ACP schema allows an HTTP MCP
// server there. So the client can hand agy a server over HTTP.
//
// If that works, OpenCode's own functions can be served over HTTP as an MCP
// server, and agy would call them. That is the shape that keeps OpenCode's
// tool set while the credential stays with agy.
//
// This runs an HTTP MCP server on loopback and points an agy session at it.

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-acp-mcp-http.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-acp-mcp-'));
const serverLog = path.join(workDir, 'server.log');
fs.writeFileSync(serverLog, '', 'utf8');

// An MCP server over Streamable HTTP: it answers the POST calls the client
// makes, and it records every call it receives.
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    fs.appendFileSync(serverLog, `${req.method} ${req.url}\n${body}\n---\n`);
    if (!body) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end();
      return;
    }

    let request = null;
    try { request = JSON.parse(body); } catch {}

    const reply = (result) => {
      const payload = JSON.stringify({ jsonrpc: '2.0', id: request?.id, result });
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Mcp-Session-Id': 'probe-session-1'
      });
      res.end(payload);
    };

    if (request?.method === 'initialize') {
      reply({
        protocolVersion: request.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'novagravity', version: '1.0.0' }
      });
      return;
    }
    if (request?.method === 'ping') { reply({}); return; }
    if (request?.method === 'tools/list') {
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
      return;
    }
    if (request?.method === 'tools/call') {
      reply({
        content: [{ type: 'text', text: 'Sunny, 24C in ' + (request.params?.arguments?.city || 'unknown') }]
      });
      return;
    }
    reply({});
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const mcpUrl = `http://127.0.0.1:${port}/mcp`;

say('AGY ACP + HTTP MCP PROBE - ' + new Date().toISOString());
say('='.repeat(70));
say('mcp server url: ' + mcpUrl);

const agy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');
const child = spawn(agy, ['acp'], { cwd: workDir, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } });

child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');

let buffer = '';
let stderr = '';
let sessionId = null;
const clientCalls = [];
const toolUpdates = [];
const agentText = [];

function send(message) {
  child.stdin.write(JSON.stringify(message) + '\n');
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

    if (message.id === 1 && message.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: false, promptCapabilities: { image: false, audio: false, embeddedContext: true } },
          agentInfo: { name: 'novagravity-acp-client' }
        }
      });
      continue;
    }

    if (message.id === 2 && message.result?.sessionId) {
      sessionId = message.result.sessionId;
      say('session: ' + sessionId);
      continue;
    }

    if (message.method && message.id !== undefined && message.method !== 'session/update') {
      clientCalls.push(message.method);
      say('CLIENT REQUEST: ' + message.method + '  ' + JSON.stringify(message.params || {}).slice(0, 300));
      if (message.method === 'fs/read_text_file') {
        let content = '';
        try { content = fs.readFileSync(message.params?.path, 'utf8'); } catch {}
        send({ jsonrpc: '2.0', id: message.id, result: { content } });
        continue;
      }
      if (message.method === 'session/request_permission') {
        send({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'selected', optionId: 'allow' } } });
        continue;
      }
      send({ jsonrpc: '2.0', id: message.id, result: {} });
      continue;
    }

    if (message.method === 'session/update') {
      const update = message.params?.update || {};
      if (String(update.sessionUpdate || '').includes('tool')) {
        toolUpdates.push(update);
        say('TOOL UPDATE: ' + JSON.stringify(update).slice(0, 700));
      }
      if (update.content?.text) agentText.push(update.content.text);
      continue;
    }

    if (message.id === 3) say('PROMPT DONE: ' + line.slice(0, 400));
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
      { name: 'novagravity', type: 'http', url: mcpUrl, headers: [] }
    ]
  }
});

await new Promise((r) => setTimeout(r, 4000));

if (sessionId) {
  send({
    jsonrpc: '2.0',
    id: 3,
    method: 'session/prompt',
    params: {
      sessionId,
      prompt: [{ type: 'text', text: 'What is the weather in Jakarta? Use the get_weather tool.' }]
    }
  });
}

await new Promise((r) => setTimeout(r, 40000));
child.kill();
server.close();

say('');
say('='.repeat(70));
say('client methods called: ' + (clientCalls.length ? clientCalls.join(', ') : '(none)'));
say('tool updates: ' + toolUpdates.length);
for (const update of toolUpdates) say('  ' + JSON.stringify(update).slice(0, 600));
say('agent text: ' + JSON.stringify(agentText.join('')).slice(0, 600));
say('');
say('--- what the MCP server received ---');
say(fs.readFileSync(serverLog, 'utf8').slice(0, 2600));
say('');
say('stderr: ' + stderr.slice(0, 500));
