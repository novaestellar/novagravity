// Real test of the agy-swap client against the running daemon.
//
// It proves the client can read the per-boot token, reach the daemon, read
// the account snapshot, and switch the active account. It does not change
// which account is active at the end: it switches back to where it started.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  fetchAccountSnapshot,
  switchAccount,
  autoSwap,
  fetchDoctor,
  readSwapToken
} from '../src/data/agy-swap-client.mjs';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-swap-client-e2e.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

say('AGY-SWAP CLIENT END-TO-END - ' + new Date().toISOString());
say('='.repeat(70));

const token = readSwapToken();
say('');
say('--- 0. the token ---');
say('  token file readable: ' + Boolean(token));
say('  token length       : ' + (token ? token.length : 0));

let snapshot = null;
say('');
say('--- 1. snapshot ---');
try {
  snapshot = await fetchAccountSnapshot();
  const agy = snapshot?.providers?.find((p) => p.id === 'agy');
  say('  providers : ' + (snapshot?.providers || []).map((p) => p.id).join(', '));
  say('  active    : ' + agy?.active_account);
  say('  health    : ' + agy?.health);
  for (const account of agy?.accounts || []) {
    say('    ' + account.email.padEnd(38) + ' tier=' + (account.tier || '-').padEnd(20) + ' eligible=' + account.eligible + ' remaining=' + account.remaining_pct);
  }
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 300));
}

say('');
say('--- 2. doctor ---');
try {
  const doctor = await fetchDoctor();
  say('  breaker open : ' + doctor?.breaker?.host_open);
  say('  checks       : ' + (doctor?.checks || []).length);
  for (const check of (doctor?.checks || []).slice(0, 6)) {
    say('    ' + String(check.name).padEnd(18) + check.status + '  ' + String(check.message || '').slice(0, 70));
  }
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 300));
}

say('');
say('--- 3. switch account ---');
const agy = snapshot?.providers?.find((p) => p.id === 'agy');
const original = agy?.active_account;
const target = (agy?.accounts || []).find((a) => a.email !== original && a.eligible);
try {
  const result = await switchAccount(target.email);
  say('  switched    : ' + result?.switched);
  say('  from        : ' + result?.from);
  say('  to          : ' + result?.to);
  say('  reason      : ' + result?.reason);
  say('  boundary    : ' + String(result?.boundary_note || '').slice(0, 120));
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 300));
}

say('');
say('--- 4. the switch reached the credential ---');
try {
  const after = await fetchAccountSnapshot();
  const agyAfter = after?.providers?.find((p) => p.id === 'agy');
  say('  active now  : ' + agyAfter?.active_account);
  say('  expected    : ' + target?.email);
  say('  MATCH       : ' + (agyAfter?.active_account === target?.email));
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 300));
}

say('');
say('--- 5. auto-swap ---');
try {
  const result = await autoSwap();
  say('  enabled     : ' + result?.enabled);
  say('  scope       : ' + result?.scope);
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 300));
}

say('');
say('--- 6. put the original account back ---');
try {
  const result = await switchAccount(original);
  say('  restored to : ' + result?.to);
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 300));
}

say('');
say('='.repeat(70));
say('DONE');
