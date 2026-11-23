import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import { loadEnvFile } from '../src/data/env-file.mjs';

async function tempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-env-'));
  return dir;
}

test('a_missing_env_file_is_not_an_error', async () => {
  const dir = await tempDir();
  const result = loadEnvFile(dir);
  assert.equal(result.loaded, false);
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.skipped, []);
});

test('a_present_env_file_is_loaded_into_process_env', async () => {
  const dir = await tempDir();
  await fs.writeFile(
    path.join(dir, '.env'),
    ['NOVAGRAVITY_TEST_ONE=alpha', 'NOVAGRAVITY_TEST_TWO=beta'].join('\n'),
    'utf-8'
  );
  delete process.env.NOVAGRAVITY_TEST_ONE;
  delete process.env.NOVAGRAVITY_TEST_TWO;
  try {
    const result = loadEnvFile(dir);
    assert.equal(result.loaded, true);
    assert.deepEqual(result.applied.sort(), ['NOVAGRAVITY_TEST_ONE', 'NOVAGRAVITY_TEST_TWO']);
    assert.equal(process.env.NOVAGRAVITY_TEST_ONE, 'alpha');
    assert.equal(process.env.NOVAGRAVITY_TEST_TWO, 'beta');
  } finally {
    delete process.env.NOVAGRAVITY_TEST_ONE;
    delete process.env.NOVAGRAVITY_TEST_TWO;
  }
});

test('the_real_environment_wins_over_the_file', async () => {
  const dir = await tempDir();
  await fs.writeFile(path.join(dir, '.env'), 'NOVAGRAVITY_TEST_THREE=from-file\n', 'utf-8');
  process.env.NOVAGRAVITY_TEST_THREE = 'from-shell';
  try {
    const result = loadEnvFile(dir);
    assert.deepEqual(result.applied, []);
    assert.deepEqual(result.skipped, ['NOVAGRAVITY_TEST_THREE']);
    assert.equal(process.env.NOVAGRAVITY_TEST_THREE, 'from-shell');
  } finally {
    delete process.env.NOVAGRAVITY_TEST_THREE;
  }
});

test('comments_quotes_and_export_prefixes_are_handled', async () => {
  const dir = await tempDir();
  await fs.writeFile(
    path.join(dir, '.env'),
    [
      '# a comment',
      '',
      'NOVAGRAVITY_TEST_QUOTED="quoted value"',
      "NOVAGRAVITY_TEST_SINGLE='single value'",
      'export NOVAGRAVITY_TEST_EXPORTED=exported',
      'NOVAGRAVITY_TEST_INLINE=value # trailing comment',
      'not a valid line',
      'NOVAGRAVITY_TEST_EMPTY='
    ].join('\n'),
    'utf-8'
  );
  for (const key of [
    'NOVAGRAVITY_TEST_QUOTED',
    'NOVAGRAVITY_TEST_SINGLE',
    'NOVAGRAVITY_TEST_EXPORTED',
    'NOVAGRAVITY_TEST_INLINE',
    'NOVAGRAVITY_TEST_EMPTY'
  ]) {
    delete process.env[key];
  }
  try {
    loadEnvFile(dir);
    assert.equal(process.env.NOVAGRAVITY_TEST_QUOTED, 'quoted value');
    assert.equal(process.env.NOVAGRAVITY_TEST_SINGLE, 'single value');
    assert.equal(process.env.NOVAGRAVITY_TEST_EXPORTED, 'exported');
    assert.equal(process.env.NOVAGRAVITY_TEST_INLINE, 'value');
    assert.equal(process.env.NOVAGRAVITY_TEST_EMPTY, '');
  } finally {
    for (const key of [
      'NOVAGRAVITY_TEST_QUOTED',
      'NOVAGRAVITY_TEST_SINGLE',
      'NOVAGRAVITY_TEST_EXPORTED',
      'NOVAGRAVITY_TEST_INLINE',
      'NOVAGRAVITY_TEST_EMPTY'
    ]) {
      delete process.env[key];
    }
  }
});

test('the_server_loads_the_env_file_before_it_starts', async () => {
  const server = await fs.readFile('server.mjs', 'utf-8');
  assert.match(server, /loadEnvFile\(\)/, 'the server must load .env');
  // It has to happen before the modules that read process.env are imported,
  // so the call must come before createApp is used.
  const loadIndex = server.indexOf('loadEnvFile()');
  const appIndex = server.indexOf('createApp(');
  assert.ok(loadIndex !== -1 && appIndex !== -1);
  assert.ok(loadIndex < appIndex, '.env must be loaded before the app is created');
});
