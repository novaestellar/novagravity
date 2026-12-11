// The 9Router API key, read from the router itself.
//
// The router keeps its keys in its own store and hands them out to the
// local CLI with a machine-bound token. A hardcoded key would go stale the
// moment the owner regenerates it, and a wrong key produces a 401 that
// looks like the gateway is broken.
//
// So the key is read the way the CLI reads it.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const ROUTER_DIR = path.join(os.homedir(), 'AppData', 'Roaming', '9router');
const ROUTER = process.env.NOVAGRAVITY_9ROUTER_BASE || 'http://127.0.0.1:20128';

/**
 * The token the router's CLI uses. It is derived from the machine id and
 * the CLI secret, both of which live in the router's own directory.
 */
function cliToken() {
  const machineId = fs.readFileSync(path.join(ROUTER_DIR, 'machine-id'), 'utf8').trim();
  const secret = fs.readFileSync(path.join(ROUTER_DIR, 'auth', 'cli-secret'), 'utf8').trim();
  return crypto.createHash('sha256').update(machineId + '9r-cli-auth' + secret).digest('hex').slice(0, 16);
}

/**
 * The active API key for the router.
 *
 * An explicit environment variable wins, so a caller that knows the key
 * does not have to read the store. Otherwise the router is asked for it.
 */
export async function routerApiKey() {
  const explicit = process.env.NINE_ROUTER_API_KEY;
  if (explicit) return explicit;

  const response = await fetch(`${ROUTER}/api/keys`, {
    headers: { 'x-9r-cli-token': cliToken() },
    signal: AbortSignal.timeout(15_000)
  });

  if (!response.ok) {
    throw new Error(`the router refused the key request: HTTP ${response.status}`);
  }

  const body = await response.json();
  const keys = body.keys || body.apiKeys || [];
  const active = keys.find((key) => key.isActive) || keys[0];

  if (!active?.key) {
    throw new Error('the router has no API key');
  }

  return active.key;
}
