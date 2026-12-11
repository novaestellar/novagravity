/**
 * The client for the agy-swap daemon.
 *
 * agy-swap owns the multi-account decision: which account is active, how
 * much quota it has left, and when to move on. novagravity asks it to
 * switch rather than keeping its own rotation logic, so there is one place
 * that decides which account serves the next request.
 *
 * The daemon writes a fresh bearer token at every boot, so the token is
 * read from disk rather than configured. A missing token is reported as a
 * missing token, not as a broken daemon.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_BASE = 'http://127.0.0.1:37919';

/**
 * Where the daemon writes its per-boot token.
 */
export function swapTokenPath() {
  return path.join(os.homedir(), '.gemini', 'agy-swap', 'swapd.token');
}

/**
 * Read the daemon's token.
 *
 * Returns null when the daemon has never run, so the caller can say so
 * instead of making a request that would come back 401.
 */
export function readSwapToken() {
  try {
    const token = fs.readFileSync(swapTokenPath(), 'utf8').trim();
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Build a request for the swap daemon.
 *
 * The token travels in the X-Swap-Token header. Every endpoint except
 * /v1/health requires it.
 */
export function agySwapRequest({ path: requestPath, token, method = 'GET', body = null, base = DEFAULT_BASE } = {}) {
  if (!token) {
    throw new Error(`the agy-swap token is missing; start the daemon so it writes ${swapTokenPath()}`);
  }

  const headers = {
    'X-Swap-Token': String(token),
    'Content-Type': 'application/json'
  };

  return {
    url: `${String(base).replace(/\/+$/, '')}${requestPath}`,
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  };
}

/**
 * Is this failure an exhausted quota rather than a suspension or a dead
 * credential?
 *
 * The three need different handling: a quota is transient and the request
 * moves to another account, a ban disables the account for good, and a dead
 * credential needs a fresh sign-in. Treating a ban as a quota would keep
 * hammering a banned account.
 */
export function isQuotaFailure({ status, body = '' } = {}) {
  const text = String(body || '').toLowerCase();
  if (status !== 429) return false;
  if (/tos_violation|suspend|banned|disabled|policy_violation/.test(text)) return false;
  if (/resource_exhausted|quota|rate limit|rate_limit|too many requests/.test(text)) return true;
  // A bare 429 with no marker is still a rate limit.
  return !/tos_violation|suspend|banned/.test(text);
}

/**
 * Classify a failure from the Antigracity side.
 *
 * `kind` is one of: 'suspended', 'quota', 'verify', 'credential-dead',
 * 'error', or null for a success.
 *
 * `rotate` says whether the request should move to another account. A
 * suspension does not rotate: that account is out, and rotating would keep
 * the pool pointing at a banned credential.
 */
export function classifyAgyFailure({ status, body = '' } = {}) {
  const text = String(body || '');
  const lower = text.toLowerCase();

  if (Number.isFinite(status) && status >= 200 && status < 300) {
    return { kind: null, rotate: false, status, reason: null };
  }

  if (/tos_violation/.test(lower) || /suspend/.test(lower) || /banned/.test(lower)) {
    return { kind: 'suspended', rotate: false, status, reason: 'TOS_VIOLATION' };
  }

  if (/validation_required/.test(lower) || /verify/.test(lower)) {
    return { kind: 'verify', rotate: true, status, reason: 'VALIDATION_REQUIRED' };
  }

  if (/invalid_grant/.test(lower) || status === 401) {
    return { kind: 'credential-dead', rotate: true, status, reason: 'invalid_grant' };
  }

  if (isQuotaFailure({ status, body })) {
    return { kind: 'quota', rotate: true, status, reason: 'RESOURCE_EXHAUSTED' };
  }

  return { kind: 'error', rotate: true, status, reason: null };
}

/**
 * Call the swap daemon.
 *
 * Returns the parsed envelope, or throws with the daemon's own message.
 */
export async function callAgySwap({ path: requestPath, method = 'GET', body = null, base = DEFAULT_BASE, token = null, timeoutMs = 15_000 } = {}) {
  const resolvedToken = token || readSwapToken();
  const request = agySwapRequest({ path: requestPath, token: resolvedToken, method, body, base });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: controller.signal
    });
    const text = await response.text();
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {}

    if (!response.ok) {
      const message = payload?.error || text.slice(0, 300) || `HTTP ${response.status}`;
      const error = new Error(`agy-swap: ${message}`);
      error.status = response.status;
      error.body = text;
      throw error;
    }

    return payload?.data ?? payload;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The accounts the daemon knows about, with their quota and eligibility.
 */
export async function fetchAccountSnapshot(options = {}) {
  return callAgySwap({ path: '/v1/snapshot', ...options });
}

/**
 * Switch the active account.
 */
export async function switchAccount(email, options = {}) {
  return callAgySwap({
    path: '/v1/swap',
    method: 'POST',
    body: { provider: 'agy', account: email },
    ...options
  });
}

/**
 * Ask the daemon to rotate on its own policy.
 *
 * The daemon decides which account to move to: it knows the quota of each
 * account, and its policy prefers the same tier and the paid ones.
 */
export async function autoSwap(options = {}) {
  return callAgySwap({
    path: '/v1/auto-swap',
    method: 'POST',
    body: { provider: 'agy', family: 'gemini', enabled: true },
    ...options
  });
}

/**
 * The daemon's health, including the circuit breaker state.
 */
export async function fetchDoctor(options = {}) {
  return callAgySwap({ path: '/v1/doctor', ...options });
}

/**
 * Ask the daemon to refresh the quota of every account.
 *
 * The daemon polls the accounts itself, so this is normally not needed. It
 * matters when the panel shows numbers that have gone stale, or right after
 * an account was added.
 *
 * The daemon rate-limits this itself, so a second call right after the
 * first is refused with 429 and a message saying when to retry. That limit
 * is the daemon's protection against a loop of refreshes, so it is left
 * alone.
 */
export async function refreshAllQuota(options = {}) {
  return callAgySwap({ path: '/v1/refresh', method: 'POST', body: { provider: 'agy' }, ...options });
}
