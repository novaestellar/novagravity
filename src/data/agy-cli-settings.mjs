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
 * Where the official CLI keeps its session settings.
 *
 * The documentation names this file and the key: `useG1Credits`. The CLI
 * reads it at start up, and when the file is there the flag comes from it.
 */
export function cliSettingsPath() {
  const home = process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini');
  return path.join(home, 'antigravity-cli', 'settings.json');
}

/**
 * The shared configuration file.
 *
 * The desktop app writes `useAiCredits` into its `userSettings`, and the
 * CLI inherits it: the log says "applyUserSettings: inherited
 * useG1Credits=true from ...config\config.json". So the shared file
 * reaches the same setting under a different name.
 *
 * Both are written. The session file is what the documentation names, and
 * it wins when it is there. The shared file is what the desktop app
 * keeps, so leaving it alone would make the two disagree the next time
 * the app is opened.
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
 * The flag is `useG1Credits`. The CLI reads it from its session settings
 * file, and inherits `useAiCredits` from the shared configuration the
 * desktop app keeps. Both are written, so the setting is the same
 * whichever file the CLI happens to read.
 *
 * Both files are merged, not replaced. The session file holds the colour
 * scheme, the tool permission preset, the trusted folders and the model
 * choice; the shared file holds the theme, the telemetry choice, the
 * permission grants and the sidecar projects. None of that belongs to
 * this gateway to throw away.
 *
 * The credits have to exist on the account for the flag to do anything.
 * It only tells the CLI to spend them once the plan quota is used up.
 */
export async function setAiCreditsEnabled(enabled) {
  const on = enabled === true;

  // The session settings, under the name the documentation uses.
  const sessionFile = cliSettingsPath();
  const sessionBefore = await readJsonFile(sessionFile);
  const sessionBase = sessionBefore && typeof sessionBefore === 'object' ? sessionBefore : {};

  // The shared configuration, under the name the desktop app uses.
  const sharedFile = sharedConfigPath();
  const sharedBefore = await readJsonFile(sharedFile);
  const sharedBase = sharedBefore && typeof sharedBefore === 'object' ? sharedBefore : {};
  const sharedSettings =
    sharedBase.userSettings && typeof sharedBase.userSettings === 'object'
      ? sharedBase.userSettings
      : {};

  // Nothing to write when the setting is already what was asked for. The
  // files belong to the CLI, and rewriting them for no change would touch
  // files the CLI owns for no reason.
  const sessionWanted = Boolean(sessionBase.useG1Credits);
  const sharedWanted = Boolean(sharedSettings.useAiCredits);
  const sessionHas = sessionBefore !== null;
  const sharedHas = sharedBefore !== null;

  const sessionSatisfied = sessionHas && sessionWanted === on;
  const sharedSatisfied = sharedHas && sharedWanted === on;
  if (sessionSatisfied && sharedSatisfied) {
    return {
      path: sharedFile,
      sessionPath: sessionFile,
      useAiCredits: on,
      changed: false,
      config: sharedBase
    };
  }

  const nextSession = { ...sessionBase };
  if (on) nextSession.useG1Credits = true;
  else delete nextSession.useG1Credits;

  const nextShared = {
    ...sharedBase,
    userSettings: {
      ...sharedSettings,
      useAiCredits: on
    }
  };

  await fs.mkdir(path.dirname(sessionFile), { recursive: true });
  await fs.writeFile(sessionFile, JSON.stringify(nextSession, null, 2), 'utf8');

  await fs.mkdir(path.dirname(sharedFile), { recursive: true });
  await fs.writeFile(sharedFile, JSON.stringify(nextShared, null, 2), 'utf8');

  return {
    path: sharedFile,
    sessionPath: sessionFile,
    useAiCredits: on,
    changed: true,
    config: nextShared
  };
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
  const session = await readJsonFile(cliSettingsPath());
  const swap = await readSwapConfig();
  const autoSwap = swap.auto_swap && typeof swap.auto_swap === 'object' ? swap.auto_swap : {};

  // The session file is what the documentation names, so it is the one that
  // counts. The shared file is the fallback the CLI inherits from, and it
  // is reported too so a disagreement between the two is visible.
  const sessionFlag = session && typeof session === 'object' ? session.useG1Credits : undefined;
  const sharedFlag = shared.userSettings.useAiCredits;

  return {
    aiCredits: {
      enabled: sessionFlag === true || (sessionFlag === undefined && sharedFlag === true),
      sessionEnabled: sessionFlag === true,
      sharedEnabled: sharedFlag === true,
      supported: true,
      path: cliSettingsPath(),
      sharedPath: shared.__path,
      fileExists: session !== null,
      sharedFileExists: shared.__exists,
      // The setting is per account. The credits themselves are bought on
      // the account, so the flag only does something on an account that
      // has them.
      where: 'Antigravity CLI settings (useG1Credits)'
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
