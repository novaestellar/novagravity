import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'agent-rotation-forced.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const BASE = 'http://127.0.0.1:20128';
const KEY = process.env.NINE_ROUTER_API_KEY || 'sk-novagravity-local';

say('AGENT ROTATION, FORCED - ' + new Date().toISOString());
say('='.repeat(70));

async function daemonActive() {
  const response = await fetch('http://127.0.0.1:7155/api/action/swap-status', {
    signal: AbortSignal.timeout(20000)
  });
  return (await response.json()).active;
}

async function swapTo(email) {
  const token = fs.readFileSync(
    path.join(os.homedir(), '.gemini', 'agy-swap', 'swapd.token'),
    'utf8'
  ).trim();
  const response = await fetch('http://127.0.0.1:37919/v1/swap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Swap-Token': token },
    body: JSON.stringify({ provider: 'agy', account: email })
  });
  return response.json();
}

/**
 * A trial account from the pool.
 *
 * The daemon knows which accounts are paid and which are on trial, and it
 * knows the addresses. A script that writes an address down puts it in the
 * repository, and the repository is public.
 *
 * The tier name does not tell the two apart - the daemon reports "Google
 * AI Pro" for both. The quota pools do: a paid account carries the pool
 * that Claude and GPT share, and a trial account does not.
 */
async function findTrialAccount() {
  const snapshot = await daemonSnapshot();
  const providers = snapshot?.providers || [];
  const accounts = [];
  for (const provider of providers) {
    for (const account of provider.accounts || []) {
      if (account.email) accounts.push(account);
    }
  }

  for (const account of accounts) {
    const pools = (account.pools || []).map((pool) => pool.id);
    // The third-party pool is the Claude and GPT one. No pool, no paid.
    if (!pools.some((id) => id.startsWith('3p-'))) return account.email;
  }
  return null;
}

async function daemonSnapshot() {
  const token = fs.readFileSync(
    path.join(os.homedir(), '.gemini', 'agy-swap', 'swapd.token'),
    'utf8'
  ).trim();
  const response = await fetch('http://127.0.0.1:37919/v1/snapshot', {
    headers: { 'X-Swap-Token': token }
  });
  const body = await response.json();
  return body?.data || body;
}

async function ask(model, label) {
  say('');
  say('--- ' + label + ' ---');
  say('  active before: ' + (await daemonActive()));
  try {
    const response = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply with exactly: ROTATION_OK' }],
        stream: false
      }),
      signal: AbortSignal.timeout(180_000)
    });
    const text = await response.text();
    say('  HTTP ' + response.status);
    say('  ' + text.slice(0, 420).replace(/\n/g, ' '));
  } catch (error) {
    say('  FAILED: ' + String(error?.message || error).slice(0, 300));
  }
  say('  active after : ' + (await daemonActive()));
}

// Put a trial account in charge. It cannot serve the Claude models.
//
// The trial account is found rather than written down: a hardcoded address
// in a public repository is the account's address in everyone's clone.
const original = await daemonActive();
say('original active: ' + original);

const trial = await findTrialAccount();
if (!trial) {
  say('no trial account in the pool, so nothing can be forced');
  say('');
  say('DONE');
  process.exit(0);
}
say('trial account  : ' + trial);

await swapTo(trial);
say('forced active  : ' + (await daemonActive()));

// A Gemini model: the trial account serves it, so nothing moves.
await ask('grav/gemini-4-hydrogen-low', 'a Gemini model on the trial account');

// A Claude model: only the paid accounts can serve it, so the daemon has to
// move to one of them.
await ask('grav/claude-opus-5-5-high', 'a Claude model on the trial account');

// Put the original account back.
if (original) {
  await swapTo(original);
  say('');
  say('restored active: ' + (await daemonActive()));
}
