/**
 * The two settings that decide how a quota runs out.
 *
 * There are two ways an exhausted quota can be handled, and only one of them
 * is supported:
 *
 *   - Move to another account. That is "cycling" multiple accounts to
 *     expand a usage limit, which the Antigravity terms do not allow. The
 *     swap daemon can do it, so the daemon's switch policy is managed here
 *     and kept off.
 *
 *   - Spend AI credits. That is the supported way for one person to get
 *     more capacity out of a single account, and it is a setting on the
 *     official CLI: `useG1Credits` in the CLI's own settings.json.
 *
 * Both files belong to the official tooling, not to this repository:
 *
 *   ~/.gemini/antigravity-cli/settings.json   the CLI's settings
 *   ~/.gemini/agy-swap/config.json            the swap daemon's policy
 *
 * Nothing here holds a credential. The CLI's settings file carries the
 * credit flag and the user's own preferences; the token stays in the CLI's
 * own keychain. The daemon's policy file carries thresholds and counters.
 *
 * Writing to them is a deliberate act: the CLI reads its settings at start
 * up, so a change lands on the next session.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Where the official CLI keeps its settings.
 *
 * The CLI reads two files. The shared one is
 * `<gemini home>/config/config.json`, and its `userSettings` block is where
 * the account-level switches live - the AI credit flag among them. The
 * other is `<gemini home>/antigravity-cli/settings.json`, which holds the
 * session preferences.
 *
 * The credit flag lives in the shared file. Writing it to the other one
 * does nothing: the CLI read that file, found no credit flag, and kept
 * the default. A permission test caught it - a tool call started coming
 * back as denied once the settings file existed.
 */
export function cliSettingsPath() {
  const home = process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
  return path.join(home, 'antigravity-cli', 'settings.json');
}

/**
 * The shared configuration file. The AI credit switch is one of its
 * `userSettings`.
 */
export function sharedConfigPath() {
  const home = process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
  return path.join(home, 'config', 'config.json');
}

/**
 * Where the swap daemon keeps its policy.
 */
export function swapConfigPath() {
  const home = process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
  return path.join(home, 'agy-swap', 'config.json');
}

async function readJsonFile(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The shared configuration as it is now.
 */
export async function readSharedConfig() {
  const config = await readJsonFile(sharedConfigPath());
  const userSettings =
    config && typeof config === 'object' && config.userSettings && typeof config.userSettings === 'object'
      ? config.userSettings
      : {};

  return {
    ...(config && typeof config === 'object' ? config : {}),
    userSettings,
    __path: sharedConfigPath(),
    __exists: config !== null
  };
}

/**
 * Turn the AI credit overage on or off.
 *
 * The flag is `useAiCredits` in the shared configuration's `userSettings`.
 * It is the CLI's name for the "AI Credit Overages: Always" setting in the
 * Antigravity app.
 *
 * The file is merged, not replaced: it holds the theme, the telemetry
 * choice, the permission grants and the sidecar projects, and none of that
 * is this gateway's to throw away.
 *
 * The credits have to exist on the account for the flag to do anything.
 * It only tells the CLI to spend them once the plan quota is used up.
 */
export async function setAiCreditsEnabled(enabled) {
  const file = sharedConfigPath();
  const current = await readJsonFile(file);
  const base = current && typeof current === 'object' ? current : {};

  const userSettings =
    base.userSettings && typeof base.userSettings === 'object' ? base.userSettings : {};

  // Nothing to write when the setting is already what was asked for. The
  // file belongs to the CLI, and rewriting it for no change would touch a
  // file the CLI owns for no reason.
  //
  // A file that does not exist yet is not "already right": the CLI would
  // use its defaults, and the flag would not be set in them.
  if (current !== null && Boolean(userSettings.useAiCredits) === Boolean(enabled)) {
    return { path: file, useAiCredits: Boolean(enabled), changed: false, config: base };
  }

  const next = {
    ...base,
    userSettings: {
      ...userSettings,
      useAiCredits: enabled === true
    }
  };

  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(next, null, 2), 'utf8');

  return { path: file, useAiCredits: enabled === true, changed: true, config: next };
}

/**
 * The swap daemon's policy as it is now.
 */
export async function readSwapConfig() {
  const config = await readJsonFile(swapConfigPath());
  return {
    ...(config && typeof config === 'object' ? config : {}),
    __path: swapConfigPath(),
    __exists: config !== null
  };
}

/**
 * Turn the daemon's automatic account switching off.
 *
 * This is the policy that decides whether the daemon moves to another
 * account when the active one runs out of quota. Left on, it cycles
 * accounts to expand a usage limit, which is the one behaviour the
 * Antigravity terms single out. Off, the daemon stays on the account it
 * has and the CLI's AI credits cover the gap.
 *
 * The model's own routing still works: the request path moves to an account
 * that is entitled to serve the model. That is entitlement routing, not
 * quota cycling, and it is what makes a Claude request land on an account
 * that can serve Claude.
 *
 * The rest of the policy is left alone, so the daemon's thresholds, its
 * history and its notifications keep their settings.
 */
export async function setAutoSwapEnabled(enabled) {
  const file = swapConfigPath();
  const current = await readJsonFile(file);
  const base = current && typeof current === 'object' ? current : {};

  const autoSwap = base.auto_swap && typeof base.auto_swap === 'object' ? base.auto_swap : {};

  // Same as the credit flag: no write when the policy is already what was
  // asked for. The daemon's file holds thresholds and counters, and a
  // needless rewrite would churn it.
  //
  // A file that does not exist yet is not "already right": the daemon
  // would fall back to its defaults, and the switch would not be off in
  // them. So a missing file is always written.
  if (current !== null && Boolean(autoSwap.enabled) === Boolean(enabled)) {
    return { path: file, autoSwapEnabled: Boolean(enabled), changed: false, config: base };
  }

  const next = {
    ...base,
    auto_swap: {
      ...autoSwap,
      enabled: enabled === true
    }
  };

  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(next, null, 2), 'utf8');

  return { path: file, autoSwapEnabled: enabled === true, changed: true, config: next };
}

/**
 * The state of both files, for the dashboard.
 *
 * The daemon's live state is reported by the daemon itself, so the
 * snapshot is the authority on whether switching is actually on. The file
 * is what the daemon will use next time it reads its policy.
 */
export async function describeQuotaPolicy() {
  const shared = await readSharedConfig();
  const swap = await readSwapConfig();
  const autoSwap = swap.auto_swap && typeof swap.auto_swap === 'object' ? swap.auto_swap : {};

  return {
    aiCredits: {
      enabled: shared.userSettings.useAiCredits === true,
      supported: true,
      path: shared.__path,
      fileExists: shared.__exists,
      // The setting is per account. The credits themselves are bought on
      // the account, so the flag only does something on an account that
      // has them.
      where: 'Antigravity CLI shared config (userSettings.useAiCredits)'
    },
    autoSwap: {
      enabled: autoSwap.enabled === true,
      path: swap.__path,
      fileExists: swap.__exists,
      switchOutPct: typeof autoSwap.switch_out_pct === 'number' ? autoSwap.switch_out_pct : null,
      maxSwapsPerHour: typeof autoSwap.max_swaps_per_hour === 'number' ? autoSwap.max_swaps_per_hour : null,
      maxSwapsPerDay: typeof autoSwap.max_swaps_per_day === 'number' ? autoSwap.max_swaps_per_day : null,
      preferPaidTiers: autoSwap.prefer_paid_tiers === true,
      haltOnTosViolation: autoSwap.halt_on_tos_violation === true
    }
  };
}
