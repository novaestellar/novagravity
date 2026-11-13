import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { removeAccountFromVault } from '../src/data/antigravity.mjs';

const vaultWith = (...emails) => ({
  version: 4,
  activeIndex: 0,
  activeIndexByFamily: { gemini: 0, claude: 0 },
  accounts: emails.map((email, i) => ({
    id: `acc-${i}`,
    email,
    enabled: true,
    refreshToken: `rt-${i}`,
    projectId: 'aicode-consumers'
  }))
});

test('removeAccountFromVault_removes_by_email_and_returns_the_account', () => {
  const vault = vaultWith('a@x.com', 'b@x.com', 'c@x.com');
  const removed = removeAccountFromVault(vault, { email: 'b@x.com' });

  assert.equal(removed.email, 'b@x.com');
  assert.deepEqual(vault.accounts.map((a) => a.email), ['a@x.com', 'c@x.com']);
});

test('removeAccountFromVault_removes_by_id', () => {
  const vault = vaultWith('a@x.com', 'b@x.com');
  const removed = removeAccountFromVault(vault, { id: 'acc-1' });

  assert.equal(removed.email, 'b@x.com');
  assert.deepEqual(vault.accounts.map((a) => a.email), ['a@x.com']);
});

test('removeAccountFromVault_keeps_activeIndex_on_a_valid_account', () => {
  const vault = vaultWith('a@x.com', 'b@x.com', 'c@x.com');
  vault.activeIndex = 2;
  removeAccountFromVault(vault, { email: 'a@x.com' });

  // activeIndex pointed at c@x.com (index 2); after removing a@x.com it must be 1.
  assert.equal(vault.activeIndex, 1);
  assert.equal(vault.accounts[vault.activeIndex].email, 'c@x.com');
});

test('removeAccountFromVault_clamps_activeIndex_when_the_last_account_goes', () => {
  const vault = vaultWith('a@x.com', 'b@x.com');
  vault.activeIndex = 1;
  removeAccountFromVault(vault, { email: 'b@x.com' });

  assert.equal(vault.activeIndex, 0);
  assert.equal(vault.accounts[vault.activeIndex].email, 'a@x.com');
});

test('removeAccountFromVault_repoints_activeIndex_when_the_active_account_is_removed', () => {
  const vault = vaultWith('a@x.com', 'b@x.com', 'c@x.com');
  vault.activeIndex = 1;
  removeAccountFromVault(vault, { email: 'b@x.com' });

  assert.equal(vault.activeIndex, 1);
  assert.equal(vault.accounts[vault.activeIndex].email, 'c@x.com');
});

test('removeAccountFromVault_shifts_activeIndexByFamily_entries', () => {
  const vault = vaultWith('a@x.com', 'b@x.com', 'c@x.com');
  vault.activeIndexByFamily = { gemini: 2, claude: 0 };
  removeAccountFromVault(vault, { email: 'a@x.com' });

  assert.equal(vault.activeIndexByFamily.gemini, 1);
  assert.equal(vault.activeIndexByFamily.claude, 0);
});

test('removeAccountFromVault_handles_removing_every_account_left_empty', () => {
  const vault = vaultWith('only@x.com');
  const removed = removeAccountFromVault(vault, { email: 'only@x.com' });

  assert.equal(removed.email, 'only@x.com');
  assert.equal(vault.accounts.length, 0);
  assert.equal(vault.activeIndex, 0);
});

test('removeAccountFromVault_returns_null_for_unknown_targets', () => {
  const vault = vaultWith('a@x.com');
  assert.equal(removeAccountFromVault(vault, { email: 'missing@x.com' }), null);
  assert.equal(removeAccountFromVault(vault, { id: 'missing-id' }), null);
  assert.equal(removeAccountFromVault(vault, {}), null);
  assert.equal(vault.accounts.length, 1);
});

test('dashboard_exposes_remove_account_action', async () => {
  const js = await fs.readFile('public/assets/app.js', 'utf-8');
  assert.ok(js.includes('/api/action/remove-account'));
  assert.ok(js.includes('removeAccount('));
  assert.ok(js.includes('remove_confirm'));

  const server = await fs.readFile('src/routes/actions.mjs', 'utf-8');
  assert.ok(server.includes("'/api/action/remove-account'"));
  assert.ok(server.includes('removeAccountFromVault'));
  // A removal must snapshot the vault before writing.
  assert.ok(server.includes('vault-backups'));
});
