// The history sweep, on its own.
//
// The question is narrow: does the whole history - every commit, every file -
// hold a credential? An email address is a different thing: it identifies a
// person, but it does not let anyone in.
//
// So this counts them separately. A credential in the history is a rewrite.
// An email in the history is a note.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PATTERNS = [
  { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{35}/g },
  { name: 'Google OAuth refresh token', re: /"refresh_token"\s*:\s*"[0-9A-Za-z._-]{20,}"/g },
  { name: 'Google OAuth access token', re: /ya29\.[0-9A-Za-z_-]{20,}/g },
  { name: 'OpenAI-style key', re: /\bsk-[A-Za-z0-9]{24,}/g },
  { name: '9Router live key', re: /wzr_live_[A-Za-z0-9]{16,}/g },
  { name: '9Router machine id', re: /\b[0-9a-f]{64}\b/g },
  { name: 'private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Slack token', re: /\bxox[baprs]-[0-9A-Za-z-]{10,}/g },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { name: 'personal email address', re: /\b[a-zA-Z0-9._%+-]+@(gmail|outlook|hotmail|yahoo|proton|icloud)\.[a-zA-Z]{2,}\b/g }
];

function isPlaceholder(match) {
  return /example|placeholder|your-|xxx|YOUR_|<.*>|SECRET-TOKEN|should-not|fake|dummy|redacted|@example\.|@test\.|@invalid/i.test(match);
}

function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

const lines = [];
const say = (line) => lines.push(String(line));

say('THE WHOLE HISTORY, EVERY COMMIT, EVERY FILE');
say('='.repeat(70));
say('');

const commits = git(['log', '--all', '--format=%H']).split('\n').filter(Boolean);
say('  ' + commits.length + ' commits');
say('');

const counts = {};
const where = {};
const every = [];

for (const commit of commits) {
  const files = git(['show', '--name-only', '--format=', commit]).split('\n').filter(Boolean);
  for (const file of files) {
    const text = git(['show', commit + ':' + file]);
    if (!text) continue;
    for (const { name, re } of PATTERNS) {
      const matches = text.match(re);
      if (!matches) continue;
      for (const match of matches) {
        if (isPlaceholder(match)) continue;
        counts[name] = (counts[name] || 0) + 1;
        every.push({ commit: commit.slice(0, 8), file, name, value: match });
        const key = name + '::' + match;
        if (!where[key]) where[key] = commit.slice(0, 8) + '  ' + file;
      }
    }
  }
}

say('--- what the history holds ---');
const credentialNames = PATTERNS.map((p) => p.name).filter((n) => n !== 'personal email address');

let credentialTotal = 0;
for (const name of credentialNames) {
  const n = counts[name] || 0;
  credentialTotal += n;
  say('  ' + name + ': ' + n);
}

const emailTotal = counts['personal email address'] || 0;

say('');
say('--- where they are, every occurrence ---');
for (const hit of every) {
  say('  ' + hit.commit + '  ' + hit.file);
  say('      ' + hit.name + '  ' + hit.value.slice(0, 40));
}

say('');
say('--- the verdict ---');
say('  credentials in the history : ' + credentialTotal);
say('  email addresses in history  : ' + emailTotal);
say('');
if (credentialTotal === 0) {
  say('  PASS  nothing in the history lets anybody in');
} else {
  say('  FAIL  the history holds a credential');
}
say('  ' + (emailTotal
  ? 'NOTE  ' + emailTotal + ' email address(es) are in the history; they identify, they do not authenticate'
  : 'the history holds no email address either'));

const out = path.join(process.env.TEMP, 'opencode', 'history-sweep.txt');
fs.writeFileSync(out, lines.join('\n'), 'utf8');

// The report goes to the console as well as the file, so a caller can read
// the verdict without knowing where the file is.
console.log(lines.join('\n'));
