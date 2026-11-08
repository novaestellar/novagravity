import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { readPluginStatus } from '../src/data/plugin-status.mjs';

test('readPluginStatus_masks_secret_fields_recursively', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-test-'));
  const accountsFile = path.join(tmpDir, 'antigravity-accounts.json');
  const mockVault = {
    version: 4,
    accounts: [
      {
        id: 'acc-1',
        email: 'user@example.com',
        refreshToken: 'secret-refresh-token',
        accessToken: 'secret-access-token',
        clientSecret: 'secret-client-secret',
        projectId: 'project-safe',
        enabled: true,
        verificationRequired: false,
        addedAt: 12345678,
        lastUsed: 12345679,
        nested: {
          sessionToken: 'nested-secret-session-token',
          authHeader: 'Bearer secret-auth-header',
          publicInfo: 'safe-public-info'
        }
      }
    ]
  };
  await fs.writeFile(accountsFile, JSON.stringify(mockVault, null, 2), 'utf-8');

  try {
    const status = await readPluginStatus({ configDir: tmpDir });
    assert.equal(status.available, true);
    assert.equal(status.accounts.length, 1);
    const acc = status.accounts[0];

    assert.equal(acc.email, 'user@example.com');
    assert.equal(acc.projectId, 'project-safe');
    assert.equal(acc.enabled, true);

    const serialized = JSON.stringify(status);
    assert.equal(serialized.includes('secret-refresh-token'), false);
    assert.equal(serialized.includes('secret-access-token'), false);
    assert.equal(serialized.includes('secret-client-secret'), false);
    assert.equal(serialized.includes('nested-secret-session-token'), false);
    assert.equal(serialized.includes('secret-auth-header'), false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('readPluginStatus_omits_verification_ticket_urls', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-test-'));
  const accountsFile = path.join(tmpDir, 'antigravity-accounts.json');
  const mockVault = {
    version: 4,
    accounts: [
      {
        id: 'acc-verify',
        email: 'verify@example.com',
        refreshToken: 'secret-refresh',
        verificationRequired: true,
        verificationUrl: 'https://accounts.google.com/v3/signin/continue?plt=SENSITIVE_TICKET_DATA_12345'
      }
    ]
  };
  await fs.writeFile(accountsFile, JSON.stringify(mockVault, null, 2), 'utf-8');

  try {
    const status = await readPluginStatus({ configDir: tmpDir });
    assert.equal(status.available, true);
    assert.equal(status.accounts[0].verificationRequired, true);

    const serialized = JSON.stringify(status);
    assert.equal(serialized.includes('SENSITIVE_TICKET_DATA'), false);
    assert.equal(serialized.includes('verificationUrl'), false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('readPluginStatus_returns_unknown_on_invalid_json', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-test-'));
  const accountsFile = path.join(tmpDir, 'antigravity-accounts.json');
  await fs.writeFile(accountsFile, '{ broken_invalid_json', 'utf-8');

  try {
    const status = await readPluginStatus({ configDir: tmpDir });
    assert.equal(status.available, false);
    assert.deepEqual(status.accounts, []);
    assert.equal(typeof status.warning, 'string');
    assert.ok(status.warning.length > 0);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('readPluginStatus_never_mutates_source_file', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-test-'));
  const accountsFile = path.join(tmpDir, 'antigravity-accounts.json');
  const original = JSON.stringify({ version: 4, accounts: [{ email: 'raw@example.com', refreshToken: 'dont-touch-me' }] });
  await fs.writeFile(accountsFile, original, 'utf-8');

  try {
    await readPluginStatus({ configDir: tmpDir });
    const after = await fs.readFile(accountsFile, 'utf-8');
    assert.equal(after, original);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
