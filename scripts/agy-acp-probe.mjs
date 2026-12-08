// Does the ACP session let the agent call back into the client?
//
// The CLI's print mode only exposes the agent's own tools. ACP is
// different: the client offers file and terminal capabilities, and the
// agent asks for them. If that channel also carries the client's own
// function declarations, it is the way to serve OpenAI tool calls.
//
// This is a raw probe: it speaks the protocol by hand so the shape of the
// exchange is visible.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-acp-probe.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const agy = path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-acp-'));

say('AGY ACP PROBE - ' + new Date().toISOString());
say('='.repeat(70));
say('work dir: ' + workDir);

const child = spawn(agy, ['acp'], {
  cwd: workDir,
  windowsHide: true,
  env: { ...process.env, NO_COLOR: '1' }
});

child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');

let buffer = '';
let stderr = '';
let sessionId = null;
let promptId = null;
const received = [];

child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;

    let message;
    try { message = JSON.parse(line); } catch {
      say('RAW(non-json): ' + line.slice(0, 300));
      continue;
    }
    received.push(message);
    say('RECV ' + line.slice(0, 1200));

    // Answer the handshake so the session starts.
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
    } else if (message.method === 'session/update') {
      // Nothing to do: the notification carries the agent's output.
    }
  }
});

child.stderr.on('data', (chunk) => {
  stderr += chunk;
});

function send(message) {
  const payload = JSON.stringify(message);
  say('SEND ' + payload.slice(0, 600));
  child.stdin.write(payload + '\n');
}

// Start the handshake.
send({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: true, writeTextFile: true },
      terminal: true
    }
  }
});

// Give it a moment, then open a session.
await new Promise((r) => setTimeout(r, 1500));

send({
  jsonrpc: '2.0',
  id: 2,
  method: 'session/new',
  params: {
    cwd: workDir,
    mcpServers: []
  }
});

// Give it a moment, then send a prompt.
await new Promise((r) => setTimeout(r, 2500));

send({
  jsonrpc: '2.0',
  id: 3,
  method: 'session/prompt',
  params: {
    sessionId: sessionId || 'unknown',
    prompt: [{ type: 'text', text: 'Reply with exactly: ACP_WORKS' }]
  }
});

// Wait for the run to finish.
await new Promise((r) => setTimeout(r, 25000));

child.kill();

say('');
say('='.repeat(70));
say('messages received: ' + received.length);
say('stderr: ' + stderr.slice(0, 800));
