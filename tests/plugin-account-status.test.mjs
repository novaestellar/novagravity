import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { readPluginStatus } from '../src/data/plugin-status.mjs';

function writeVault(dir, accounts) {
  const file = path.join(dir, 'antigravity-accounts.json');
  fs.writeFileSync(file, JSON.stringify({ accounts }, 'utf8'));
  return file;
}

test('the_status_exposes_the_subscription_and_the_TOS_state_per_account', async () => {
  // The dashboard used to show only "enabled" and a block flag. That is how a
  // stale ban kept rendering as a live ban, and how a paid account looked
  // identical to a trial one.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novagravity-status-'));
  writeVault(dir, [
    {
      id: 'a1',
      email: 'paid@example.test',
      enabled: true,
      paidTier: 'Google AI Pro',
      paidTierId: 'g1-pro-tier',
      tierClass: 'full-pro',
      subscriptionStatus: 'paid',
      statusState: 'ok',
      statusCheckedAt: '2026-12-08T09:00:00.000Z'
    },
    {
      id: 'a2',
      email: 'trial@example.test',
      enabled: true,
      paidTier: 'Google AI Pro · Trial',
      tierClass: 'trial',
      subscriptionStatus: 'trial',
      statusState: 'ok',
      statusCheckedAt: '2026-12-08T09:00:00.000Z'
    },
    {
      id: 'a3',
      email: 'banned@example.test',
      enabled: false,
      blockedReason: 'TOS_VIOLATION',
      statusState: 'suspended',
      statusCheckedAt: '2026-12-08T09:00:00.000Z'
    },
    {
      id: 'a4',
      email: 'verify@example.test',
      enabled: true,
      blockedReason: 'VALIDATION_REQUIRED',
      verificationRequired: true,
      verificationUrl: 'https://accounts.google.com/verify',
      statusState: 'verify',
      statusCheckedAt: '2026-12-08T09:00:00.000Z'
    }
  ]);

  const status = await readPluginStatus({
    configDir: dir,
    modelsCache: path.join(dir, 'missing-models.json')
  });

  const byEmail = Object.fromEntries(status.accounts.map((a) => [a.email, a]));

  assert.equal(byEmail['paid@example.test'].subscriptionStatus, 'paid');
  assert.equal(byEmail['paid@example.test'].tierClass, 'full-pro');
  assert.equal(byEmail['paid@example.test'].statusState, 'ok');

  assert.equal(byEmail['trial@example.test'].subscriptionStatus, 'trial');
  assert.equal(byEmail['trial@example.test'].tierClass, 'trial');

  assert.equal(byEmail['banned@example.test'].statusState, 'suspended');
  assert.equal(byEmail['banned@example.test'].blockedReason, 'TOS_VIOLATION');

  assert.equal(byEmail['verify@example.test'].statusState, 'verify');
  assert.equal(byEmail['verify@example.test'].verificationRequired, true);
  // The verification URL carries a Google ticket, so it is served by
  // /api/action/verify-status rather than embedded in the status payload.
  assert.equal(byEmail['verify@example.test'].verificationUrl, undefined);
});

test('an_account_without_a_check_yet_reports_an_unknown_state', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novagravity-status-'));
  writeVault(dir, [{ id: 'a1', email: 'plain@example.test', enabled: true }]);

  const status = await readPluginStatus({
    configDir: dir,
    modelsCache: path.join(dir, 'missing-models.json')
  });

  assert.equal(status.accounts[0].statusState, 'unknown');
  assert.equal(status.accounts[0].subscriptionStatus, 'unknown');
  assert.equal(status.accounts[0].statusCheckedAt, null);
});

test('the_status_never_leaks_a_refresh_token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novagravity-status-'));
  writeVault(dir, [{ id: 'a1', email: 'a@example.test', refreshToken: 'super-secret-token' }]);

  const status = await readPluginStatus({
    configDir: dir,
    modelsCache: path.join(dir, 'missing-models.json')
  });

  assert.ok(!JSON.stringify(status).includes('super-secret-token'));
});
