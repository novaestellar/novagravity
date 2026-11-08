import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const SECRET_PATTERNS = [
  /token/i,
  /secret/i,
  /auth/i,
  /verifier/i,
  /ticket/i,
  /fingerprint/i,
  /password/i,
  /key/i,
  /session/i
];

function isSecretKey(key) {
  if (key === 'addedAt' || key === 'lastUsed' || key === 'activeIndex' || key === 'activeIndexByFamily' || key === 'projectId') {
    return false;
  }
  return SECRET_PATTERNS.some((pattern) => pattern.test(key));
}

function sanitizeObject(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(sanitizeObject);
  }

  const clean = {};
  for (const [key, value] of Object.entries(obj)) {
    if (isSecretKey(key)) {
      continue;
    }
    if (key === 'verificationUrl') {
      continue;
    }
    if (typeof value === 'object' && value !== null) {
      clean[key] = sanitizeObject(value);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export async function readPluginStatus({ configDir } = {}) {
  const dir = configDir || path.join(os.homedir(), '.config', 'opencode');
  const accountsFile = path.join(dir, 'antigravity-accounts.json');

  try {
    const raw = await fs.readFile(accountsFile, 'utf-8');
    const parsed = JSON.parse(raw);

    const accounts = Array.isArray(parsed.accounts)
      ? parsed.accounts.map((acc) => {
          const safe = {
            id: acc.id || null,
            email: acc.email || null,
            enabled: acc.enabled !== false,
            projectId: acc.projectId || null,
            verificationRequired: Boolean(acc.verificationRequired),
            addedAt: acc.addedAt || null,
            lastUsed: acc.lastUsed || null
          };
          if (acc.nested) {
            safe.nested = sanitizeObject(acc.nested);
          }
          return safe;
        })
      : [];

    return {
      available: true,
      source: accountsFile,
      checkedAt: new Date().toISOString(),
      activeIndex: typeof parsed.activeIndex === 'number' ? parsed.activeIndex : 0,
      accounts,
      models: []
    };
  } catch (err) {
    return {
      available: false,
      source: accountsFile,
      checkedAt: new Date().toISOString(),
      accounts: [],
      models: [],
      warning: `Unable to read or parse plugin accounts vault: ${err.message}`
    };
  }
}
