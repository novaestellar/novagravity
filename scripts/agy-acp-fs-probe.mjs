// The decisive test for the ACP architecture.
//
// The ACP client owns the filesystem and the terminal. If agy really asks
// the client to read a file and to run a command, then OpenCode can be the
// one executing agy's tools, which means tool-calling survives a TOS-clean
// path.
//
// This answers one question: which client-side methods does agy actually
// call, and does it use the answers?

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-acp-fs.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-acp-fs-'));
const secretFile = path.join(workDir, 'answer.txt');
fs.writeFileSync(secretFile, 'THE_FILE_SAYS_4271\n', 'utf8');

say('AGY ACP FS/TERMINAL PROBE - ' + new Date().toISOString());
say('='.repeat(70));
say('work dir: ' + workDir);
say('answer file: ' + secretFile);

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

    // 1. The handshake.
    if (message.id === 1 && message.method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {
            loadSession: false,
            promptCapabilities: { image: false, audio: false, embeddedContext: true }
          },
          agentInfo: { name: 'novagravity-acp-client' }
        }
      });
      continue;
    }

    // 2. The session.
    if (message.id === 2 && message.result?.sessionId) {
      sessionId = message.result.sessionId;
      say('session: ' + sessionId);
      continue;
    }

    // 3. A request from the agent to the client. This is the interesting one.
    if (message.method && message.id !== undefined && message.method !== 'session/update') {
      clientCalls.push(message.method);
      say('CLIENT REQUEST: ' + message.method);
      say('  params: ' + JSON.stringify(message.params || {}).slice(0, 500));

      if (message.method === 'fs/read_text_file') {
        const requested = message.params?.path || secretFile;
        // Serve the file from the workspace, the way a real client would.
        const resolved = path.resolve(workDir, requested);
        const target = resolved.startsWith(workDir) ? resolved : secretFile;
        let content = '';
        try { content = fs.readFileSync(target, 'utf8'); } catch { content = ''; }
        say('  -> serving ' + target + ' (' + content.length + ' bytes)');
        send({ jsonrpc: '2.0', id: message.id, result: { content } });
        continue;
      }

      if (message.method === 'terminal/create') {
        send({
          jsonrpc: '2.0',
          id: message.id,
          result: { terminalId: 'term-1' }
        });
        continue;
      }

      if (message.method === 'terminal/output') {
        send({
          jsonrpc: '2.0',
          id: message.id,
          result: { output: 'ACP_TERMINAL_OK\n', exitStatus: null, truncated: false }
        });
        continue;
      }

      if (message.method === 'terminal/wait_for_exit') {
        send({ jsonrpc: '2.0', id: message.id, result: { exitCode: 0, signal: null } });
        continue;
      }

      if (message.method === 'session/request_permission') {
        send({
          jsonrpc: '2.0',
          id: message.id,
          result: { outcome: { outcome: 'selected', optionId: 'allow' } }
        });
        continue;
      }

      // Anything else: allow it.
      send({ jsonrpc: '2.0', id: message.id, result: {} });
      continue;
    }

    // 4. Session updates: the agent's progress and its tool calls.
    if (message.method === 'session/update') {
      const update = message.params?.update || {};
      if (String(update.sessionUpdate || '').includes('tool')) {
        toolUpdates.push(update);
        say('TOOL UPDATE: ' + JSON.stringify(update).slice(0, 600));
      }
      if (update.content?.text) agentText.push(update.content.text);
      continue;
    }

    // 5. The prompt result.
    if (message.id === 3) {
      say('PROMPT DONE: ' + line.slice(0, 500));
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
    clientCapabilities: {
      fs: { readTextFile: true, writeTextFile: true },
      terminal: true
    }
  }
});

await new Promise((r) => setTimeout(r, 1500));

send({
  jsonrpc: '2.0',
  id: 2,
  method: 'session/new',
  params: { cwd: workDir, mcpServers: [] }
});

await new Promise((r) => setTimeout(r, 3000));

if (sessionId) {
  send({
    jsonrpc: '2.0',
    id: 3,
    method: 'session/prompt',
    params: {
      sessionId,
      prompt: [{
        type: 'text',
        text: 'Read the file answer.txt and tell me exactly what number it contains. Use the read_file tool.'
      }]
    }
  });
}

await new Promise((r) => setTimeout(r, 40000));
child.kill();

say('');
say('='.repeat(70));
say('client methods called: ' + (clientCalls.length ? clientCalls.join(', ') : '(none)'));
say('tool updates: ' + toolUpdates.length);
for (const update of toolUpdates) say('  ' + JSON.stringify(update).slice(0, 500));
say('agent text: ' + JSON.stringify(agentText.join('')).slice(0, 800));
say('');
say('stderr: ' + stderr.slice(0, 600));
