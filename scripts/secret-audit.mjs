// The secret audit.
//
// The repository is public-facing, so the question is not "are there
// secrets on disk" but "are there secrets in the committed history".
//
// This reads the tracked files and the whole history, and looks for the
// shapes that real credentials have: a Google API key, an OAuth refresh
// token, a bearer key, a private key, a machine id, a daemon token.
//
// The patterns come from the formats the tools in use actually issue, not
// from a generic list.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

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
  // A personal address is not a credential, but a public repository should
  // not carry the accounts of the person who runs it.
  { name: 'personal email address', re: /\b[a-zA-Z0-9._%+-]+@(gmail|outlook|hotmail|yahoo|proton|icloud)\.[a-zA-Z]{2,}\b/g }
];

// A placeholder is not a secret. The test suite carries one on purpose: a
// token that must never escape into a response, and the test asserts that.
function isPlaceholder(match) {
  return /example|placeholder|your-|xxx|YOUR_|<.*>|SECRET-TOKEN|should-not|fake|dummy|redacted|@example\.|@test\.|@invalid/i.test(match);
}
function git(args) {
  // A file that a commit deleted has no content in it. Asking for it is an
  // error, not a finding, so the error is swallowed.
  try {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

const findings = [];

console.log('THE SECRET AUDIT');
console.log('='.repeat(70));
console.log('');

// 1. The tracked files, as they are now.
//
// They are read from disk, not from the index: the index holds the last
// commit, and the point of the check is what the next commit would carry.
console.log('--- the tracked files, as they are now ---');
const tracked = git(['ls-files']).split('\n').filter(Boolean);
console.log('  ' + tracked.length + ' tracked files');

for (const file of tracked) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const { name, re } of PATTERNS) {
    const matches = text.match(re);
    if (!matches) continue;
    for (const match of matches) {
      // A placeholder is not a secret.
      if (isPlaceholder(match)) continue;
      findings.push({ where: 'HEAD:' + file, name, match: match.slice(0, 24) + '...' });
    }
  }
}
console.log('  ' + (findings.length ? findings.length + ' findings' : 'no findings'));

// 2. The whole history.
console.log('');
console.log('--- the whole history ---');
const history = git(['log', '--all', '--format=%H']);
const commits = history.split('\n').filter(Boolean);
console.log('  ' + commits.length + ' commits');

const historyFindings = [];
for (const commit of commits) {
  const files = git(['show', '--name-only', '--format=', commit]).split('\n').filter(Boolean);
  for (const file of files) {
    let text;
    try {
      text = git(['show', commit + ':' + file]);
    } catch {
      continue;
    }
    for (const { name, re } of PATTERNS) {
      const matches = text.match(re);
      if (!matches) continue;
      for (const match of matches) {
        if (isPlaceholder(match)) continue;
        historyFindings.push({ commit: commit.slice(0, 8), file, name, match: match.slice(0, 24) + '...' });
      }
    }
  }
}
console.log('  ' + (historyFindings.length ? historyFindings.length + ' findings' : 'no findings'));

// 3. What is ignored but present on disk.
console.log('');
console.log('--- what is on disk but ignored ---');
const ignored = git(['status', '--ignored', '--porcelain'])
  .split('\n')
  .filter((line) => line.startsWith('!!'))
  .map((line) => line.slice(3).trim())
  .filter((line) => line && !line.includes('node_modules'));
for (const entry of ignored.slice(0, 30)) {
  console.log('  ' + entry);
}
console.log('  ' + ignored.length + ' ignored entries');

// The report.
//
// The tracked files are what the next commit carries, so a finding there is
// a problem to fix. The history is a different thing: a file that was
// committed once and removed later stays in the history, and only a rewrite
// takes it out. A finding there is reported, not failed, because rewriting
// the history changes every commit hash and needs the owner to decide.
console.log('');
console.log('--- the findings ---');
const current = findings;
const historic = historyFindings;

if (!current.length) {
  console.log('  none in the tracked files');
} else {
  for (const finding of current) {
    console.log('  ' + finding.where + '  ' + finding.name + '  ' + finding.match);
  }
}

console.log('');
if (historic.length) {
  console.log('  ' + historic.length + ' in the history (a rewrite would be needed to remove them):');
  const seen = new Set();
  for (const finding of historic) {
    const key = finding.match + finding.name;
    if (seen.has(key)) continue;
    seen.add(key);
    console.log('    ' + finding.commit + ' ' + finding.file + '  ' + finding.name + '  ' + finding.match);
  }
}

console.log('');
console.log('  ' + (current.length
  ? 'FAIL  the tracked files carry something that does not belong in them'
  : 'PASS  no credential shape appears in the tracked files'));
if (historic.length) {
  console.log('  NOTE  the history still holds ' + historic.length + ' of them; they need a rewrite to go');
}
console.log('');
console.log('DONE');

