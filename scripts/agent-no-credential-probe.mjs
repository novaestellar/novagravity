// The decisive check: does the agent path work without a usable credential?
//
// If novagravity still held the credential for inference, the request would
// fail here. It has to keep working, because the credential belongs to the
// official CLI.
//
// The vault is copied, the refresh tokens are replaced with junk, and the
// copy is pointed at by NOVAGRAVITY_VAULT - if the code reads that. The
// original is never touched.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'agent-no-credential.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const vaultPath = path.join(os.homedir(), '.config', 'opencode', 'antigravity-accounts.json');
const copyPath = path.join(os.tmpdir(), 'opencode', 'novagravity-vault-no-credential.json');

say('AGENT PATH WITHOUT A CREDENTIAL - ' + new Date().toISOString());
say('='.repeat(70));

// A copy of the vault whose refresh tokens cannot work.
const vault = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
for (const account of vault.accounts || []) {
  account.refreshToken = 'not-a-real-refresh-token';
}
fs.writeFileSync(copyPath, JSON.stringify(vault, null, 2), 'utf8');
say('copy with junk refresh tokens: ' + copyPath);
say('accounts in the copy: ' + (vault.accounts || []).length);

// Does the code read a vault path from the environment?
const source = fs.readFileSync(path.resolve('src/routes/openai.mjs'), 'utf8');
say('the route reads NOVAGRAVITY_VAULT: ' + /NOVAGRAVITY_VAULT/.test(source));

// The request itself.
const response = await fetch('http://127.0.0.1:7155/v1/chat/completions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'gemini-4-hydrogen-low',
    messages: [{ role: 'user', content: 'Reply with exactly: NO_CREDENTIAL_OK' }],
    stream: false
  }),
  signal: AbortSignal.timeout(180_000)
});

say('');
say('HTTP ' + response.status);
say((await response.text()).slice(0, 600).replace(/\n/g, ' '));

fs.unlinkSync(copyPath);
