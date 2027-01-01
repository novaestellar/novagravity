/**
 * Detecting a pinned agy session that freezes account rotation.
 *
 * On Windows the Antigravity CLI keeps its active credential in the Credential
 * Manager. agy-swap rotates the `gemini:antigravity` entry, but an interactive
 * `agy login` (or the Antigravity IDE) also writes `gemini:antigravity-unified`
 * - a sticky "unified session" that agy prefers over the swapped one. While that
 * pin is present every request stays on whatever account it holds, whatever the
 * daemon swaps to, so the pool can sit on an exhausted account and never move.
 * Clearing it (`agy logout`) hands control back to the swap.
 *
 * The pin lives only in the Windows Credential Manager, so the check is a no-op
 * on every other platform, where the same name carries no such meaning and a
 * warning would be a false alarm.
 */

import { execFile } from 'node:child_process';

export const STUCK_PIN_TARGET = 'gemini:antigravity-unified';

/**
 * Whether the keyring targets include the sticky unified pin.
 *
 * Pure: it is given the target names and the platform, so the detection can be
 * proved without the Credential Manager.
 */
export function detectStuckAgyPin({ targets = [], platform = process.platform } = {}) {
  if (platform !== 'win32') {
    return { stuck: false, target: STUCK_PIN_TARGET, hint: null };
  }

  const list = Array.isArray(targets) ? targets.map((entry) => String(entry || '')) : [];
  const stuck = list.some((entry) => entry.includes(STUCK_PIN_TARGET));

  return {
    stuck,
    target: STUCK_PIN_TARGET,
    hint: stuck
      ? 'A pinned agy session (gemini:antigravity-unified) can shadow account swaps and freeze rotation on one account. '
        + 'If requests keep hitting one exhausted account, run `agy logout` to clear it, then let the swap pick an account.'
      : null
  };
}

/**
 * The target names in `cmdkey /list` output.
 *
 * Each stored credential prints a `Target: <name>` line; the rest of the block
 * is the type and user, which the detection does not need.
 */
export function parseKeyringTargets(text) {
  const targets = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/Target:\s*(.+?)\s*$/i);
    if (match) targets.push(match[1]);
  }
  return targets;
}

/**
 * Read the Credential Manager target names.
 *
 * The command is injected so the read path can be proved, and a read failure
 * reads as no entries: cmdkey can be absent or refuse, and that must not take
 * the panel down.
 */
export async function readAgyKeyringTargets({ platform = process.platform, run = runCmdkeyList } = {}) {
  if (platform !== 'win32') return [];
  try {
    return parseKeyringTargets(await run());
  } catch {
    return [];
  }
}

/**
 * Read the keyring and detect the pin in one call.
 */
export async function checkAgyKeyring({ platform = process.platform, run = runCmdkeyList } = {}) {
  const targets = await readAgyKeyringTargets({ platform, run });
  return detectStuckAgyPin({ targets, platform });
}

function runCmdkeyList() {
  return new Promise((resolve, reject) => {
    execFile('cmdkey', ['/list'], { windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout || ''));
    });
  });
}
