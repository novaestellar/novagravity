// What the swap daemon offers, read without changing anything.
//
// The earlier version of this script probed POST /v1/auto-swap with
// { enabled: false } and turned the daemon's auto-swap off as a side effect.
// That was a mutation of the user's configuration made by a script that was
// supposed to only look.
//
// So: every request here is a GET, and the one endpoint that cannot be read
// with a GET is read from the snapshot instead. The state of the auto-swap
// lives in the snapshot, and the POST endpoint is only ever described, never
// called.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'daemon-api.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const token = fs.readFileSync(
  path.join(os.homedir(), '.gemini', 'agy-swap', 'swapd.token'),
  'utf8'
).trim();

const BASE = 'http://127.0.0.1:37919';

async function get(pathname) {
  const response = await fetch(BASE + pathname, { headers: { 'X-Swap-Token': token } });
  const text = await response.text();
  return { status: response.status, text };
}

say('THE SWAP DAEMON API, READ ONLY');
say('='.repeat(70));
say('');
say('  Every call below is a GET. The POST /v1/auto-swap endpoint is the');
say('  one that changes the state, so it is named here and never called.');
say('');

// 1. The endpoints that answer a GET.
say('--- the endpoints that answer a GET ---');
const reads = [
  '/v1/snapshot',
  '/v1/health',
  '/v1/doctor',
  '/v1/history',
  '/v1/accounts',
  '/v1/config'
];

for (const pathname of reads) {
  try {
    const { status, text } = await get(pathname);
    say('  GET ' + pathname + ' -> HTTP ' + status + '  ' + text.slice(0, 110).replace(/\n/g, ' '));
  } catch (error) {
    say('  GET ' + pathname + ' -> ERR ' + error.message);
  }
}

// 2. The auto-swap state, from the snapshot.
say('');
say('--- the auto-swap state (from the snapshot, not from a POST) ---');
try {
  const { text } = await get('/v1/snapshot');
  const parsed = JSON.parse(text);
  const data = parsed.data || parsed;
  say('  snapshot.auto_swap = ' + JSON.stringify(data.auto_swap));
  for (const provider of data.providers || []) {
    if (provider.auto_swap_enabled !== undefined) {
      say('  provider ' + provider.id + ': auto_swap_enabled=' + provider.auto_swap_enabled);
      say('      active = ' + provider.active_account);
      say('      recommended = ' + provider.recommended_id);
    }
  }
} catch (error) {
  say('  ERR ' + error.message);
}

// 3. The config on disk.
say('');
say('--- the config on disk ---');
const configPath = path.join(os.homedir(), '.gemini', 'agy-swap', 'config.json');
try {
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  say('  auto_swap.enabled = ' + config.auto_swap?.enabled);
  say('  max_swaps_per_hour = ' + config.auto_swap?.max_swaps_per_hour);
  say('  max_swaps_per_day = ' + config.auto_swap?.max_swaps_per_day);
  say('  switch_out_pct = ' + config.auto_swap?.switch_out_pct);
} catch (error) {
  say('  ERR ' + error.message);
}

const flag = path.join(os.homedir(), '.gemini', 'agy-swap', '.auto-swap-enabled');
say('  .auto-swap-enabled = ' + (fs.existsSync(flag) ? fs.readFileSync(flag, 'utf8').trim() : '(absent)'));

say('');
say('--- the endpoint that changes it (not called here) ---');
say('  POST /v1/auto-swap  body {"enabled": true|false}');
say('  GET on the same path answers 405, so the state is read from the snapshot.');

say('');
say('DONE');
