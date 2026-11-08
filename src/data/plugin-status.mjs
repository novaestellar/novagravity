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

  let models = [];
  try {
    const cacheFile = path.resolve('src/data/models-cache.json');
    const rawCache = await fs.readFile(cacheFile, 'utf-8');
    const parsedCache = JSON.parse(rawCache);
    
    // Filter out internal preview artifacts (chat_*, tab_*, tiered) and clean up display
    models = Object.entries(parsedCache)
      .filter(([id]) => !id.startsWith('chat_') && !id.startsWith('tab_') && !id.includes('-tiered'))
      .map(([id, info]) => {
        let cleanName = info.displayName || id;
        if (id === 'gemini-4-argon-disabled') cleanName = 'Gemini 4 Argon (Ultra/Paid Pro)';
        if (id === 'gemini-2.5-flash-thinking') cleanName = 'Gemini 3.5 Flash Thinking';
        if (id === 'gemini-2.5-flash-lite') cleanName = 'Gemini 3.5 Flash Lite';
        if (id === 'gemini-2.5-flash') cleanName = 'Gemini 3.5 Flash';

        return {
          id,
          displayName: cleanName,
          maxTokens: Number(info.maxTokens) || (id.includes('claude') ? 250000 : 1048576),
          maxOutputTokens: Number(info.maxOutputTokens) || 64000,
          quota: info.quota || 'N/A',
          resetTime: (info.resetTime && info.resetTime !== 'N/A') ? info.resetTime : null
        };
      });
  } catch {
    // Model cache optional
  }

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
      models
    };
  } catch (err) {
    return {
      available: false,
      source: accountsFile,
      checkedAt: new Date().toISOString(),
      accounts: [],
      models,
      warning: `Gagal membaca vault akun OpenCode: ${err.message}`
    };
  }
}
