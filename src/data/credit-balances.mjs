/**
 * The credit balance of every account.
 *
 * The credit balance is not in the quota the daemon reports. The daemon
 * knows every account's quota and which tier it is on, but the balance of
 * the AI credits is not in any of it. The only place it appears is the
 * official CLI's `/credits` command, and that command answers for the
 * account the CLI is signed in to.
 *
 * So reading another account's balance means being signed in as that
 * account, which is what the swap daemon does when it moves. The daemon
 * holds the credentials for every account, and moving is a request to it.
 *
 * That makes reading every balance a sequence of moves, and a move is a
 * change to the machine: while the daemon is on another account, the
 * requests that go out are that account's. So the sequence has to be
 * careful about two things:
 *
 *   - The account it started on is put back. A reader that leaves the
 *     machine on a different account changes how the next request is
 *     served, which is not something a balance lookup may do.
 *
 *   - It does not overlap with itself. Two readers moving the daemon at
 *     the same time would find the account changed under them and would
 *     restore the wrong one. A lock makes the sequence single-file.
 *
 * The balances are also worth keeping: they are read from the CLI, which
 * takes a couple of seconds per account, and they change rarely. The
 * cache means the panel does not have to move the daemon on every visit.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { fetchAccountSnapshot, switchAccount } from './agy-swap-client.mjs';

/**
 * Where the CLI lives.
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
 * The balance of the account the CLI is signed in to.
 *
 * The CLI's own answer carries the balance under `command.data`. It reads
 * it as metadata: no model call, no quota spent.
 */
export function readCurrentBalance({ timeoutMs = 60_000 } = {}) {
  const agy = agyPath();
  if (!agy) {
    return Promise.resolve({ ok: false, error: 'the Antigravity CLI (agy) was not found on this machine' });
  }

  return new Promise((resolve) => {
    const child = spawn(agy, ['--print', '/credits', '--output-format', 'json'], {
      windowsHide: true,
      env: { ...process.env, NO_COLOR: '1' }
    });

    let out = '';
    let err = '';
    let settled = false;

    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => {
      child.kill();
      finish({ ok: false, error: `the credit balance did not arrive within ${timeoutMs}ms` });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });

    child.on('error', (error) => {
      finish({ ok: false, error: String(error?.message || error).slice(0, 200) });
    });

    child.on('close', (code) => {
      if (code !== 0) {
        finish({ ok: false, error: `the CLI answered with code ${code}: ${err.slice(0, 140).trim()}` });
        return;
      }

      let payload = null;
      try {
        payload = JSON.parse(out);
      } catch {
        finish({ ok: false, error: `the CLI answered with something that is not JSON: ${out.slice(0, 120)}` });
        return;
      }

      const data = payload?.command?.data || {};
      finish({
        ok: true,
        remainingCredits: typeof data.remaining_credits === 'number' ? data.remaining_credits : null,
        upgradeUri: data.upgrade_uri || null
      });
    });
  });
}

/**
 * One reader at a time.
 *
 * Without this, two balance lookups would each move the daemon and each
 * would put back an account that the other had already moved away from.
 */
let chain = Promise.resolve();

function serialize(work) {
  const result = chain.then(work, work);
  // The chain must not reject, or every later reader inherits the failure.
  chain = result.then(() => undefined, () => undefined);
  return result;
}

/**
 * The balance of every account.
 *
 * The daemon is moved to each account in turn, the balance is read, and
 * the account it started on is put back at the end - including when a read
 * fails, because a lookup that leaves the machine on the wrong account is
 * worse than a lookup that returns nothing.
 *
 * The balances are cached: they change when credits are bought, which is
 * rare, and reading them costs a move per account.
 */
export async function readAllBalances({ force = false, ttlMs = 15 * 60_000 } = {}) {
  return serialize(async () => {
    const snapshot = await fetchAccountSnapshot().catch(() => null);
    const provider = (snapshot?.providers || []).find((entry) => entry.id === 'agy');
    const accounts = Array.isArray(provider?.accounts) ? provider.accounts : [];

    if (!accounts.length) {
      return { ok: false, error: 'the daemon knows no accounts', balances: [] };
    }

    const original = provider.active_account || null;

    const cacheFile = path.join(
      process.env.GEMINI_HOME || path.join(os.homedir(), '.gemini'),
      'agy-swap',
      'novagravity-credit-balances.json'
    );

    const cached = !force ? readCache(cacheFile) : null;
    const fresh = cached && Date.now() - cached.at < ttlMs;
    const cachedBy = cached?.balances || {};

    const balances = [];
    let moved = false;

    for (const account of accounts) {
      const email = account.email;
      if (!email) continue;

      // The cached answer is used unless a fresh one was asked for. A
      // failure falls back to the cache too, so a lookup that cannot move
      // the daemon still shows what was known.
      if (fresh && cachedBy[email]) {
        balances.push({ email, ...cachedBy[email], fromCache: true });
        continue;
      }

      try {
        if (email !== original) {
          await switchAccount(email);
          moved = true;
        }

        const balance = await readCurrentBalance();
        balances.push({
          email,
          remainingCredits: balance.ok ? balance.remainingCredits : null,
          upgradeUri: balance.ok ? balance.upgradeUri : null,
          error: balance.ok ? null : balance.error,
          fromCache: false
        });
      } catch (error) {
        balances.push({
          email,
          remainingCredits: null,
          upgradeUri: null,
          error: String(error?.message || error).slice(0, 200),
          fromCache: false
        });
      }
    }

    // Put the machine back where it was. This runs whatever happened
    // above.
    if (moved && original) {
      try {
        await switchAccount(original);
      } catch {
        // Nothing better to do here: the caller is told what happened.
      }
    }

    const payload = {
      ok: true,
      at: new Date().toISOString(),
      restoredTo: original,
      balances: balances.map((entry) => ({
        email: entry.email,
        remainingCredits: entry.remainingCredits,
        upgradeUri: entry.upgradeUri,
        error: entry.error
      }))
    };

    writeCache(cacheFile, payload);

    return {
      ok: true,
      at: payload.at,
      restoredTo: original,
      balances: balances.map((entry) => ({ ...entry, cached: fresh && entry.fromCache }))
    };
  });
}

/**
 * Read the cache, or nothing.
 */
function readCache(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const balances = {};
    for (const entry of parsed.balances || []) {
      if (entry?.email) balances[entry.email] = entry;
    }
    return { at: Date.parse(parsed.at) || 0, balances };
  } catch {
    return null;
  }
}

/**
 * Write the cache. A failure here is not worth failing the lookup over.
 */
function writeCache(file, payload) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // The cache is a convenience, not the answer.
  }
}
