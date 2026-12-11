import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// The two files that decide how a quota runs out.
//
// One of them belongs to the official CLI and one to the swap daemon.
// Neither is in this repository, so the tests work on a temporary home and
// never touch the real machine's settings.
//
// What matters here is that the code does the right thing to a file it does
// not own: it merges instead of replacing, it does not write when nothing
// changed, and it never writes a credential.

const modulePath = path.resolve(import.meta.dirname, '..', 'src', 'data', 'agy-cli-settings.mjs');

async function withHome(body) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'novagravity-settings-home-'));
  const previous = process.env.GEMINI_HOME;
  process.env.GEMINI_HOME = home;
  try {
    return await body(home);
  } finally {
    if (previous === undefined) delete process.env.GEMINI_HOME;
    else process.env.GEMINI_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

// The module reads the environment when its paths are asked for, so it is
// imported fresh for each case.
async function loadModule() {
  const url = new URL(`file://${modulePath.replace(/\\/g, '/')}?v=${Date.now()}-${Math.random()}`);
  return import(url.href);
}

test('the_credit_flag_lands_in_the_shared_config', async () => {
  await withHome(async (home) => {
    const mod = await loadModule();

    const before = await mod.describeQuotaPolicy();
    assert.equal(before.aiCredits.enabled, false, 'the credits start off');
    assert.equal(before.aiCredits.fileExists, false);

    const result = await mod.setAiCreditsEnabled(true);
    assert.equal(result.useAiCredits, true);
    assert.equal(result.changed, true);

    // The flag is in the shared configuration's userSettings, not in the
    // session settings file. The CLI reads it from there.
    const written = JSON.parse(fs.readFileSync(result.path, 'utf8'));
    assert.equal(written.userSettings.useAiCredits, true, 'the flag is what the CLI reads');
    assert.equal(result.path, path.join(home, 'config', 'config.json'));
  });
});

test('the_shared_config_is_merged_not_replaced', async () => {
  await withHome(async () => {
    const mod = await loadModule();
    const file = mod.sharedConfigPath();

    // The user has their own settings there. Overwriting them would lose
    // the theme, the telemetry choice, the permission grants and the
    // sidecar projects.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      sidecars: { 'swarm/board': { projectId: 'abc' } },
      userSettings: {
        themeMode: 'THEME_MODE_DARK',
        globalPermissionGrants: { allow: ['execute_url(localhost)'] }
      }
    }, null, 2), 'utf8');

    await mod.setAiCreditsEnabled(true);

    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.userSettings.themeMode, 'THEME_MODE_DARK', 'the user setting survives');
    assert.deepEqual(written.userSettings.globalPermissionGrants, { allow: ['execute_url(localhost)'] });
    assert.equal(written.sidecars['swarm/board'].projectId, 'abc', 'the sidecars survive');
    assert.equal(written.userSettings.useAiCredits, true);
  });
});

test('turning_the_credits_off_removes_the_flag_and_nothing_else', async () => {
  await withHome(async () => {
    const mod = await loadModule();
    const file = mod.sharedConfigPath();

    await mod.setAiCreditsEnabled(true);
    const current = JSON.parse(fs.readFileSync(file, 'utf8'));
    current.userSettings.themeMode = 'THEME_MODE_LIGHT';
    fs.writeFileSync(file, JSON.stringify(current, null, 2), 'utf8');

    await mod.setAiCreditsEnabled(false);

    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.userSettings.useAiCredits, false, 'the flag is off');
    assert.equal(written.userSettings.themeMode, 'THEME_MODE_LIGHT', 'the rest is still there');
  });
});

test('a_setting_that_is_already_right_is_not_written_again', async () => {
  await withHome(async () => {
    const mod = await loadModule();
    const file = mod.sharedConfigPath();

    await mod.setAiCreditsEnabled(true);
    const first = fs.readFileSync(file, 'utf8');

    const again = await mod.setAiCreditsEnabled(true);
    assert.equal(again.changed, false, 'nothing changed, so nothing was written');
    assert.equal(fs.readFileSync(file, 'utf8'), first, 'the file is byte-identical');
  });
});

test('the_auto_swap_switch_only_touches_its_own_flag', async () => {
  await withHome(async () => {
    const mod = await loadModule();
    const file = mod.swapConfigPath();

    // The daemon's policy holds thresholds, counters and history settings.
    // Turning the switch off must not disturb any of them.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      schema: 1,
      policy: { name: 'sticky', min_remaining_pct: 10 },
      auto_swap: {
        enabled: true,
        switch_out_pct: 5,
        switch_in_pct: 25,
        max_swaps_per_hour: 2,
        max_swaps_per_day: 6,
        halt_on_tos_violation: true
      }
    }, null, 2), 'utf8');

    await mod.setAutoSwapEnabled(false);

    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.auto_swap.enabled, false, 'the switch is off');
    assert.equal(written.auto_swap.switch_out_pct, 5, 'the threshold is untouched');
    assert.equal(written.auto_swap.max_swaps_per_hour, 2);
    assert.equal(written.auto_swap.halt_on_tos_violation, true);
    assert.equal(written.policy.min_remaining_pct, 10);
    assert.equal(written.schema, 1);
  });
});

test('neither_file_carries_a_credential', async () => {
  await withHome(async () => {
    const mod = await loadModule();

    await mod.setAiCreditsEnabled(true);
    await mod.setAutoSwapEnabled(false);

    for (const file of [mod.sharedConfigPath(), mod.swapConfigPath()]) {
      const text = fs.readFileSync(file, 'utf8');
      assert.equal(/ya29\.|refresh_token|"access_token"|-----BEGIN/.test(text), false,
        `${file} must not carry a credential`);
    }
  });
});

test('the_dashboard_reads_the_two_switches', async () => {
  const app = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'public', 'assets', 'app.js'),
    'utf8'
  );

  assert.match(app, /quotaPolicyCredits/, 'the credit switch is on the panel');
  assert.match(app, /quotaPolicyAutoSwap/, 'the switch switch is on the panel');
  assert.match(app, /\/api\/action\/quota-policy/, 'the panel reads the policy');
  assert.match(app, /\/api\/action\/refresh-all-quota/, 'the panel can refresh every account');
});

test('the_route_answers_the_policy_endpoint', async () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'actions.mjs'),
    'utf8'
  );

  assert.match(source, /\/api\/action\/quota-policy/, 'the policy endpoint exists');
  assert.match(source, /\/api\/action\/refresh-all-quota/, 'the refresh endpoint exists');
  assert.match(source, /refreshAllQuota/, 'the refresh goes through the daemon client');
});

test('the_credit_balance_is_read_through_the_cli', () => {
  // The daemon knows every account's quota but not the credit balance, and
  // it has no endpoint for that. The official CLI knows the balance of the
  // account it is signed in to, and reads it as metadata.
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'data', 'credit-balance.mjs'),
    'utf8'
  );

  assert.match(source, /\/credits/, 'the CLI is asked for the balance');
  assert.match(source, /remaining_credits/, 'the balance is read from the answer');
  assert.match(source, /'--output-format', 'json'/, 'the answer is read as JSON');
});

test('the_dashboard_shows_the_credit_balance', () => {
  const app = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'public', 'assets', 'app.js'),
    'utf8'
  );

  assert.match(app, /\/api\/action\/credit-balance/, 'the panel reads the balance');
  assert.match(app, /quota_policy_balance/, 'the panel labels it');
  // A balance of zero has to be said in words, not shown as a number: the
  // switch is on and there is nothing behind it.
  assert.match(app, /no credits on this account/, 'a zero balance is stated');
});

test('the_route_answers_the_balance_endpoint', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'actions.mjs'),
    'utf8'
  );

  assert.match(source, /\/api\/action\/credit-balance/, 'the balance endpoint exists');
  assert.match(source, /readCreditBalance/, 'the balance goes through the CLI');
});
