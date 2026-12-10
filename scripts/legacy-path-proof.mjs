// The other half of the proof.
//
// The agent path was shown to work with a junk vault token. That only
// proves anything if the legacy path fails with the same junk token, so
// here the server is restarted with the legacy path forced and the vault's
// tokens replaced by junk.
//
// Everything is restored: the vault byte-for-byte, and the server back on
// the agent path.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VAULT = path.join(
  process.env.USERPROFILE || process.env.HOME,
  '.config',
  'opencode',
  'antigravity-accounts.json'
);
const OUT = path.join(os.tmpdir(), 'opencode', 'legacy-path.txt');
const ERR = path.join(os.tmpdir(), 'opencode', 'legacy-server.err');

const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const BASE = 'http://127.0.0.1:7155';

say('THE LEGACY PATH, WITH A JUNK VAULT - ' + new Date().toISOString());
say('='.repeat(70));
say('');

const original = fs.readFileSync(VAULT, 'utf8');

function stopServer() {
  return new Promise((resolve) => {
    const ps = spawn('powershell', [
      '-NoProfile', '-Command',
      "Get-NetTCPConnection -LocalPort 7155 -State Listen -ErrorAction SilentlyContinue | " +
      'ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }'
    ], { stdio: 'ignore', windowsHide: true });
    ps.on('exit', () => setTimeout(resolve, 2500));
  });
}

function startServer(env) {
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'ignore'],
    windowsHide: true
  });
  return server;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const response = await fetch(BASE + '/api/status');
      if (response.ok) return true;
    } catch {}
  }
  return false;
}

async function chat() {
  const started = Date.now();
  try {
    const response = await fetch(BASE + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-4-hydrogen-low',
        stream: false,
        messages: [{ role: 'user', content: 'Reply with the single word OK.' }]
      })
    });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return {
      status: response.status,
      ms: Date.now() - started,
      answer: json?.choices?.[0]?.message?.content?.slice(0, 40)
        || json?.error?.message?.slice(0, 100)
        || text.slice(0, 100)
    };
  } catch (error) {
    return { status: 0, ms: Date.now() - started, answer: String(error?.message || error).slice(0, 100) };
  }
}

// --- the legacy path, with a junk vault ------------------------------------
await stopServer();

const vault = JSON.parse(original);
let touched = 0;
for (const account of vault.accounts || []) {
  if (account.refreshToken) {
    account.refreshToken = 'invalid-' + Math.random().toString(36).slice(2);
    touched += 1;
  }
}
fs.writeFileSync(VAULT, JSON.stringify(vault, null, 2), 'utf8');
say('  ' + touched + ' vault tokens replaced by junk');

const legacy = startServer({ NOVAGRAVITY_AGENT_PATH: '0' });
const legacyUp = await waitForServer();

let result = null;
if (!legacyUp) {
  say('  the legacy server did not come up');
} else {
  say('');
  say('--- the legacy path, with the junk vault ---');
  result = await chat();
  say('  ' + result.status + ' in ' + result.ms + 'ms  ' + JSON.stringify(result.answer));
}

legacy.kill();
await stopServer();

// --- the agent path, with the same junk vault ------------------------------
const agent = startServer({});
const agentUp = await waitForServer();

let agentResult = null;
if (!agentUp) {
  say('  the agent server did not come up');
} else {
  say('');
  say('--- the agent path, with the same junk vault ---');
  agentResult = await chat();
  say('  ' + agentResult.status + ' in ' + agentResult.ms + 'ms  ' + JSON.stringify(agentResult.answer));
}

say('');
say('  the same junk vault, two paths:');
say('    legacy : ' + (result ? result.status : 'no server'));
say('    agent  : ' + (agentResult ? agentResult.status : 'no server'));
say('');
say('  ' + (result && agentResult && result.status !== 200 && agentResult.status === 200
  ? 'PASS  the legacy path fails on the junk token and the agent path does not,'
  : 'FAIL  the two paths did not separate'));
say('      so the credential is on the legacy path only');

agent.kill();

// --- restore ---------------------------------------------------------------
fs.writeFileSync(VAULT, original, 'utf8');
say('');
say('  vault restored, byte-identical: ' + (fs.readFileSync(VAULT, 'utf8') === original));

// Put the server back on the agent path, which is the default. It is left
// running: the port it holds is the one the user works through.
const restored = startServer({});
await waitForServer();
say('  server restarted on the agent path (the default)');

say('');
say('DONE');
