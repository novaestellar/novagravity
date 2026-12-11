import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

// A public repository must not carry a credential, and the check has to
// cover the history as well as the current tree.
//
// The audit script is the check. This test makes sure it keeps working: that
// it runs, that it reads the shapes real credentials have, and that the
// files that hold secrets stay out of the tracked set.

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const tracked = git(['ls-files']).split('\n').filter(Boolean);

test('the_files_that_hold_secrets_are_not_tracked', () => {
  // The vault holds the refresh tokens. The activity log and the model
  // cache hold account emails. The settings file can hold a proxy address
  // with a password in it.
  const forbidden = [
    'antigravity-accounts.json',
    'src/data/activity.json',
    'src/data/models-cache.json',
    'src/data/settings.json',
    '.env'
  ];

  for (const file of forbidden) {
    assert.equal(
      tracked.includes(file),
      false,
      `${file} must not be tracked - it holds data that does not belong in a public repository`
    );
  }
});

test('the_gitignore_covers_the_secret_files', async () => {
  const ignore = await fs.readFile('.gitignore', 'utf8');

  for (const pattern of ['antigravity-accounts.json', 'activity.json', 'models-cache.json', 'settings.json', '.env']) {
    assert.match(ignore, new RegExp(pattern.replace('.', '\\.')), `the .gitignore must cover ${pattern}`);
  }
});

test('the_env_example_carries_no_value', async () => {
  // An example file that ships a real value is a leak with a comment in
  // front of it. A commented-out line is how a variable is shown without
  // being set, so those are allowed - but only when they carry no value.
  const example = await fs.readFile('.env.example', 'utf8');

  const lines = example.split(/\r?\n/);
  let shown = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) continue;

    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;

    shown += 1;
    assert.equal(match[2], '', `the example must not carry a value: ${trimmed}`);
  }

  assert.ok(shown > 0 || lines.some((l) => /^\s*#\s*[A-Z_][A-Z0-9_]*\s*=/.test(l)),
    'the example must show the variables');
});

test('the_env_example_covers_every_variable_the_code_reads', async () => {
  // A variable the code reads but the example does not mention is a
  // variable nobody can discover.
  const example = await fs.readFile('.env.example', 'utf8');

  const files = [
    'server.mjs',
    'src/data/env-file.mjs',
    'src/data/agy-runner.mjs',
    'src/data/agy-swap-client.mjs',
    'src/data/agent-runtime.mjs',
    'src/data/session-pool.mjs',
    'src/data/transport.mjs',
    'src/data/nine-router.mjs',
    'src/data/egress-ip.mjs',
    'src/routes/openai.mjs',
    'src/routes/actions.mjs'
  ];

  const read = new Set();
  for (const file of files) {
    let text;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const match of text.matchAll(/process\.env\.([A-Z_][A-Z0-9_]*)/g)) {
      read.add(match[1]);
    }
  }

  // The ones the server reads are the ones that matter. APPDATA, HOME and
  // USERPROFILE are the operating system's, not the project's.
  const ours = [...read].filter((name) => !['APPDATA', 'HOME', 'USERPROFILE'].includes(name));

  for (const name of ours) {
    assert.match(example, new RegExp(`\\b${name}\\b`), `${name} is read by the code but missing from .env.example`);
  }
});

test('no_tracked_file_carries_a_personal_email_address', async () => {
  // A personal address is not a credential, but a repository should not
  // carry the accounts of the person who runs it.
  //
  // The files are read from disk, not from the index: the index holds the
  // last commit, and the point of the check is what the next commit would
  // carry.
  const pattern = /[a-zA-Z0-9._%+-]+@(gmail|outlook|hotmail|yahoo|proton|icloud)\.[a-zA-Z]{2,}/g;

  for (const file of tracked) {
    let text;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch {
      continue;
    }
    const matches = text.match(pattern);
    assert.equal(
      matches,
      null,
      `${file} carries a personal address: ${matches ? matches.join(', ') : ''}`
    );
  }
});

test('the_secret_audit_runs_and_finds_nothing', () => {
  // The audit is the check, so it has to keep passing on the tracked files.
  //
  // The history is reported but not failed: a file that was committed once
  // and removed later stays in the history, and taking it out means
  // rewriting every commit hash. That is the owner's call, not the test's.
  const output = execFileSync('node', ['scripts/secret-audit.mjs'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });

  assert.match(output, /PASS\s+no credential shape/, 'the tracked files must carry nothing');
  assert.match(output, /none in the tracked files/, 'the tracked files must carry nothing');
});

test('the_history_holds_no_credential', () => {
  // An email address in the history identifies a person. A credential in the
  // history lets somebody in. Only the second one is a breach, and the
  // difference is what decides whether the history needs a rewrite.
  //
  // So the sweep counts them apart, and this asserts on the half that
  // matters. The email side is reported by the sweep and left to the owner.
  const output = execFileSync('node', ['scripts/history-sweep.mjs'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });

  assert.match(output, /PASS\s+nothing in the history lets anybody in/,
    'no credential may exist anywhere in the history');
  assert.match(output, /credentials in the history : 0/,
    'the credential count in the history must be zero');
});
