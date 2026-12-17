import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

// The agent path is the TOS-clean one, and that claim is worth a test.
//
// The claim: in the agent path the credential stays inside the official
// CLI, and novagravity never uses the vault's refresh token. In the legacy
// path the vault's token is what makes the request.
//
// A unit test cannot prove which path uses the token. What it can do is
// keep the two facts that make the proof possible from being broken by a
// later change:
//
//   - the agent branch must not read the vault's token
//   - the legacy branch must, or the fallback stops working
//
// The live half of the proof is scripts/legacy-path-proof.mjs: it replaces
// the vault's tokens with junk and calls both paths. Legacy must fail,
// agent must not.

const route = await fs.readFile('src/routes/openai.mjs', 'utf8');

// The agent branch is the second "if (useAgentPath) {" - the first one only
// rotates the account.
const branches = [...route.matchAll(/if \(useAgentPath\) \{/g)];
assert.ok(branches.length >= 2, 'the agent branch must exist');

// The branch ends where the legacy path begins. Slicing to that marker keeps
// the window exact: a guessed length silently stops covering the branch when
// the branch grows.
const legacyStart = route.indexOf(
  '// The account that answers the request is the account whose proxy',
  branches[1].index
);
assert.ok(legacyStart > branches[1].index, 'the legacy path must follow the agent branch');
const agentBranch = route.slice(branches[1].index, legacyStart);

test('the_agent_branch_does_not_read_the_vault_token', () => {
  // The token is the thing that must not be on this path. If it comes back,
  // the path stops being TOS-clean.
  assert.doesNotMatch(
    agentBranch,
    /getAccessToken\(/,
    'the agent branch must not mint an access token'
  );
  assert.doesNotMatch(
    agentBranch,
    /refreshToken/,
    'the agent branch must not read a refresh token'
  );
});

test('the_agent_branch_sends_the_request_through_the_agent', () => {
  // The request has to go through the agent, or the branch is doing nothing
  // and the credentials are still novagravity's.
  assert.match(agentBranch, /runAgentRequest\(/, 'the agent branch must call the agent');
});

test('the_legacy_path_still_uses_the_vault_token', () => {
  // The legacy path is the fallback. It has to keep working, or turning the
  // agent path off is not a rollback but an outage.
  assert.match(route, /getAccessToken\(/, 'the legacy path must still mint a token');
});

test('the_rollback_switch_is_off_by_default_and_can_be_set', () => {
  // The agent path is the default. The switch turns it back.
  assert.match(
    route,
    /NOVAGRAVITY_AGENT_PATH/,
    'the switch must exist'
  );
  assert.match(
    route,
    /flag === '0'[\s\S]{0,120}return false/,
    'the switch must turn the agent path off'
  );
  assert.match(
    route,
    /if \(useAgentPath\)/,
    'the switch must gate the agent branch'
  );
});

test('the_account_rotation_runs_before_the_agent_request', () => {
  // The agent refuses a model the active account cannot serve, and the
  // refusal reads as a broken model. So the account has to move first.
  const rotateAt = route.indexOf('alignAgentAccount(model)');
  const requestAt = route.indexOf('runAgentRequest(');

  assert.ok(rotateAt > 0, 'the account must be aligned');
  assert.ok(requestAt > 0, 'the agent must be called');
  assert.ok(rotateAt < requestAt, 'the account must move before the request goes out');
});
