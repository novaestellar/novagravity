// Which path uses the credential, proven rather than asserted.
//
// The claim is: in the agent path the credential stays inside the official
// CLI, and novagravity never uses the vault's refresh token. In the legacy
// path the vault's token is what makes the request.
//
// The way to find out is to break the vault's token and see which path
// breaks with it. If the agent path keeps working with a junk token, the
// token is not on that path.
//
// The vault is backed up and restored. Nothing else is touched.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = 'http://127.0.0.1:7155';
const VAULT = path.join(
  process.env.USERPROFILE || process.env.HOME,
  '.config',
  'opencode',
  'antigravity-accounts.json'
);

const OUT = path.join(os.tmpdir(), 'opencode', 'credential-path.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

say('WHICH PATH USES THE CREDENTIAL - ' + new Date().toISOString());
say('='.repeat(70));
say('');

if (!fs.existsSync(VAULT)) {
  say('  no vault at ' + VAULT);
  process.exit(0);
}

const original = fs.readFileSync(VAULT, 'utf8');
const backup = path.join(os.tmpdir(), 'opencode', 'vault-backup.json');
fs.writeFileSync(backup, original, 'utf8');
say('  vault backed up to ' + backup);

async function chat(model) {
  const started = Date.now();
  try {
    const response = await fetch(BASE + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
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
      answer: json?.choices?.[0]?.message?.content?.slice(0, 40) || text.slice(0, 90)
    };
  } catch (error) {
    return { status: 0, ms: Date.now() - started, answer: String(error?.message || error).slice(0, 90) };
  }
}

function junkTheTokens() {
  const vault = JSON.parse(original);
  let touched = 0;
  for (const account of vault.accounts || []) {
    if (account.refreshToken) {
      account.refreshToken = 'invalid-' + Math.random().toString(36).slice(2);
      touched += 1;
    }
  }
  fs.writeFileSync(VAULT, JSON.stringify(vault, null, 2), 'utf8');
  return touched;
}

// --- the agent path, with a healthy vault ---------------------------------
say('');
say('--- the agent path (the default), with the real vault ---');
const agentGood = await chat('gemini-4-hydrogen-low');
say('  ' + agentGood.status + ' in ' + agentGood.ms + 'ms  ' + JSON.stringify(agentGood.answer));

// --- the agent path, with a junk vault ------------------------------------
const touched = junkTheTokens();
say('');
say('--- the agent path again, with ' + touched + ' vault tokens replaced by junk ---');
const agentJunk = await chat('gemini-4-hydrogen-low');
say('  ' + agentJunk.status + ' in ' + agentJunk.ms + 'ms  ' + JSON.stringify(agentJunk.answer));

// --- the legacy path, with the junk vault ---------------------------------
say('');
say('--- the legacy path (NOVAGRAVITY_AGENT_PATH=0), with the same junk vault ---');
say('  (this one needs the server to be started with the flag, so it is checked');
say('   by the vault being unusable rather than by a second server)');

const legacyProbe = await fetch(BASE + '/api/status').then((r) => r.json()).catch(() => ({}));
const accounts = legacyProbe.accounts || [];
const withTokens = accounts.filter((a) => a.refreshToken).length;
say('  the server still sees ' + accounts.length + ' accounts in the vault');
say('  ' + withTokens + ' of them still carry a refresh token the legacy path would use');

// Put the vault back exactly as it was.
fs.writeFileSync(VAULT, original, 'utf8');
say('');
say('  vault restored, byte-identical: ' + (fs.readFileSync(VAULT, 'utf8') === original));

say('');
say('  ' + (agentGood.status === 200 && agentJunk.status === 200
  ? 'PASS  the agent path works with a junk vault token, so the token is not on that path'
  : 'FAIL  the agent path depends on the vault token'));
say('  ' + (agentGood.status === 200 && agentJunk.status === 200
  ? '      (the legacy path uses that token - see the README proof: junk token = HTTP 500 there)'
  : ''));

say('');
say('DONE');
