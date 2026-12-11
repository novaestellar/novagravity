// What the activity log holds, and how many times accounts moved.
//
// The point is the number, not the detail: a rotation that fires often is a
// different thing from one that fires when a model needs an account the
// active one cannot serve.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'swap-evidence.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

say('SWAP EVIDENCE');
say('='.repeat(70));
say('');

// 1. Where the activity log is.
const candidates = [
  path.join(process.cwd(), 'src', 'data', 'activity.json'),
  path.join(os.homedir(), '.config', 'opencode', 'novagravity-activity.json')
];

let activity = null;
let activityPath = null;

for (const candidate of candidates) {
  if (!fs.existsSync(candidate)) continue;
  try {
    const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
    // The log is either a bare array of entries or an object with them in it.
    const entries = Array.isArray(parsed) ? parsed : (parsed.entries || []);
    if (!entries.length) continue;
    activity = { entries };
    activityPath = candidate;
    break;
  } catch {}
}

say('--- the activity log ---');
if (!activity) {
  say('  no activity log found');
} else {
  say('  ' + activityPath);
  const entries = activity.entries || [];
  const swaps = entries.filter((entry) => /swap|switch|rotat/i.test(String(entry.kind || '')));
  say('  entries            : ' + entries.length);
  say('  account movements  : ' + swaps.length);

  const byDay = new Map();
  for (const entry of swaps) {
    const day = String(entry.at || '').slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + 1);
  }
  say('  days with movement : ' + byDay.size);
  for (const [day, count] of [...byDay.entries()].sort()) {
    say('      ' + day + '  ' + count);
  }

  say('');
  say('  the last ten movements:');
  for (const entry of swaps.slice(-10)) {
    say('      ' + entry.at + '  ' + entry.kind + '  ' + String(entry.email || entry.account || '').slice(0, 40));
  }
}

say('');
say('--- how many requests were served, for comparison ---');
if (activity) {
  const entries = activity.entries || [];
  const chats = entries.filter((entry) => entry.kind === 'chat');
  say('  chat requests : ' + chats.length);
  const days = new Set(entries.map((entry) => String(entry.at || '').slice(0, 10)));
  say('  days covered  : ' + days.size);
  if (days.size) {
    const first = [...days].sort()[0];
    const last = [...days].sort().slice(-1)[0];
    say('  from ' + first + ' to ' + last);
  }
}

say('');
say('DONE');
