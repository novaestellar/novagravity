/**
 * The AI credit balance.
 *
 * The credits are what cover a plan's quota once it runs out, and they are
 * a balance on the account rather than part of the quota the daemon
 * reports. The daemon knows the quota of every account; it does not know
 * the credit balance of any of them, and there is no endpoint on it for
 * that.
 *
 * The official CLI knows. Its `/credits` command reports the balance of the
 * account it is signed in to, and it reads it as metadata: no model call,
 * no quota spent, and the answer comes back in a couple of seconds.
 *
 * So the balance is read through the CLI, for the account that is active at
 * the time. Reading another account's balance means signing in as that
 * account, which is a change to the machine's state and is not something
 * a dashboard button should do on its own.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Where the official CLI lives.
 */
function agyPath() {
  const override = process.env.NOVAGRAVITY_AGY_PATH;
  if (override) return override;

  const candidates = [
    path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe'),
    path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy'),
    '/usr/local/bin/agy',
    '/usr/bin/agy',
    '/opt/homebrew/bin/agy'
  ];

  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }

  return null;
}

/**
 * The credit balance of the account the CLI is signed in to.
 *
 * Returns the balance, the link to buy more, and which account it is the
 * balance of. A failure is reported, not thrown: the panel shows the
 * balance, and a missing balance is a state to show.
 */
export function readCreditBalance({ timeoutMs = 60_000 } = {}) {
  const agy = agyPath();
  if (!agy) {
    return { ok: false, available: false, error: 'the Antigravity CLI (agy) was not found on this machine' };
  }

  return new Promise((resolve) => {
    const child = spawn(agy, ['--print', '/credits', '--output-format', 'json'], {
      windowsHide: true,
      env: { ...process.env, NO_COLOR: '1' }
    });

    let out = '';
    let err = '';

    const timer = setTimeout(() => {
      child.kill();
      resolve({ ok: false, available: false, error: `the credit balance did not arrive within ${timeoutMs}ms` });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });

    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ ok: false, available: false, error: String(error?.message || error).slice(0, 200) });
    });

    child.on('close', (code) => {
      clearTimeout(timer);

      if (code !== 0) {
        resolve({
          ok: false,
          available: false,
          error: `the CLI answered with code ${code}: ${err.slice(0, 160).trim()}`
        });
        return;
      }

      let payload = null;
      try {
        payload = JSON.parse(out);
      } catch {
        resolve({ ok: false, available: false, error: `the CLI answered with something that is not JSON: ${out.slice(0, 120)}` });
        return;
      }

      const data = payload?.command?.data || {};
      const remaining = typeof data.remaining_credits === 'number' ? data.remaining_credits : null;

      resolve({
        ok: true,
        available: true,
        remainingCredits: remaining,
        upgradeUri: data.upgrade_uri || null,
        // The CLI does not name the account in this answer, so the caller
        // fills that in from the daemon's snapshot.
        account: null
      });
    });
  });
}
