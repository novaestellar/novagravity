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

const SAFE_KEYS = new Set([
  'addedAt',
  'lastUsed',
  'activeIndex',
  'activeIndexByFamily',
  'projectId',
  'quotaGroups',
  'notices'
]);

function isSecretKey(key) {
  if (SAFE_KEYS.has(key)) return false;
  return SECRET_PATTERNS.some((pattern) => pattern.test(key));
}

function sanitizeObject(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeObject);

  const clean = {};
  for (const [key, value] of Object.entries(obj)) {
    if (isSecretKey(key)) continue;
    if (key === 'verificationUrl' || key === 'validationUrl') continue;
    clean[key] = typeof value === 'object' && value !== null ? sanitizeObject(value) : value;
  }
  return clean;
}

function classifyFamily(modelId, displayName = '') {
  const haystack = `${modelId} ${displayName}`.toLowerCase();
  if (haystack.includes('claude')) return 'claude';
  if (!haystack.includes('gemini')) return 'other';
  if (haystack.includes('pro')) return 'gemini-pro';
  return 'gemini-flash';
}

function legacyModels(parsed) {
  const models = [];
  for (const [id, info] of Object.entries(parsed)) {
    if (!info || typeof info !== 'object') continue;
    if (/^(chat_|tab_)/.test(id) || id.endsWith('-tiered')) continue;
    const quotaText = typeof info.quota === 'string' ? info.quota.replace('%', '') : '';
    const percent = quotaText === '' ? null : Number(quotaText);
    models.push({
      id,
      displayName: info.displayName || id,
      family: classifyFamily(id, info.displayName),
      maxTokens: Number(info.maxTokens) || null,
      maxOutputTokens: Number(info.maxOutputTokens) || null,
      remainingFraction: Number.isFinite(percent) ? percent / 100 : null,
      quotaPercent: Number.isFinite(percent) ? percent : null,
      resetTime: info.resetTime && info.resetTime !== 'N/A' ? info.resetTime : null,
      disabled: false,
      recommended: false,
      selectable: true,
      notice: null,
      noticeTitle: null
    });
  }
  return models;
}

function aggregateQuota(models) {
  const groups = {};
  for (const model of models) {
    if (model.disabled || model.remainingFraction === null || model.remainingFraction === undefined) continue;
    const current = groups[model.family];
    if (!current) {
      groups[model.family] = {
        family: model.family,
        remainingFraction: model.remainingFraction,
        resetTime: model.resetTime,
        modelCount: 1
      };
      continue;
    }
    current.modelCount += 1;
    if (model.remainingFraction < current.remainingFraction) {
      current.remainingFraction = model.remainingFraction;
      current.resetTime = model.resetTime;
    }
  }
  return Object.values(groups).sort((a, b) => a.family.localeCompare(b.family));
}

async function readModels(cacheFile) {
  try {
    const raw = await fs.readFile(cacheFile, 'utf-8');
    const parsed = JSON.parse(raw);

    if (Array.isArray(parsed?.models)) {
      return {
        models: parsed.models,
        quotaGroups: Array.isArray(parsed.quotaGroups) ? parsed.quotaGroups : aggregateQuota(parsed.models),
        notices: Array.isArray(parsed.notices) ? parsed.notices : collectNotices(parsed.models),
        generatedAt: parsed.generatedAt || null,
        source: 'live'
      };
    }

    const models = legacyModels(parsed);
    return {
      models,
      quotaGroups: aggregateQuota(models),
      notices: collectNotices(models),
      generatedAt: null,
      source: 'snapshot'
    };
  } catch {
    return { models: [], quotaGroups: [], notices: [], generatedAt: null, source: 'none' };
  }
}

function collectNotices(models) {
  const seen = new Map();
  for (const model of models) {
    if (!model.notice) continue;
    if (!seen.has(model.notice)) {
      seen.set(model.notice, { text: model.notice, title: model.noticeTitle || 'Notice', models: [] });
    }
    seen.get(model.notice).models.push(model.id);
  }
  return [...seen.values()];
}

export async function readPluginStatus({ configDir, modelsCache } = {}) {
  const dir = configDir || path.join(os.homedir(), '.config', 'opencode');
  const accountsFile = path.join(dir, 'antigravity-accounts.json');
  const cacheFile = modelsCache || path.resolve('src/data/models-cache.json');

  const modelInfo = await readModels(cacheFile);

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
          if (acc.nested) safe.nested = sanitizeObject(acc.nested);
          return safe;
        })
      : [];

    return {
      available: true,
      source: accountsFile,
      checkedAt: new Date().toISOString(),
      activeIndex: typeof parsed.activeIndex === 'number' ? parsed.activeIndex : 0,
      accounts,
      ...modelInfo
    };
  } catch (err) {
    return {
      available: false,
      source: accountsFile,
      checkedAt: new Date().toISOString(),
      accounts: [],
      ...modelInfo,
      warning: `Gagal membaca vault akun OpenCode: ${err.message}`
    };
  }
}
