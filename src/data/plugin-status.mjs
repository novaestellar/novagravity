import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { readJsonFile } from './json-io.mjs';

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
  'weeklyQuota',
  'notices',
  'maxTokens',
  'maxOutputTokens'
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

// Only used for the legacy snapshot path. Names must match what Google serves;
// an invented "5.5" alias showed a model that does not exist upstream.
const LEGACY_NAMES = {
  'claude-opus-4-6-thinking': 'Claude Opus 4.6 (Thinking)',
  'claude-sonnet-4-6': 'Claude Sonnet 4.6 (Thinking)',
  'gemini-2.5-flash': 'Gemini 3.5 Flash Lite',
  'gemini-2.5-flash-lite': 'Gemini 3.5 Flash Lite',
  'gemini-2.5-flash-thinking': 'Gemini 3.5 Flash Lite'
};

function legacyModels(parsed) {
  const models = [];
  for (const [id, info] of Object.entries(parsed)) {
    if (!info || typeof info !== 'object') continue;
    if (/^(chat_|tab_)/.test(id) || id.endsWith('-tiered')) continue;
    const quotaText = typeof info.quota === 'string' ? info.quota.replace('%', '') : '';
    const percent = quotaText === '' ? null : Number(quotaText);
    models.push({
      id,
      displayName: LEGACY_NAMES[id] || info.displayName || id,
      family: classifyFamily(id, info.displayName),
      maxTokens: Number(info.maxTokens) || null,
      maxOutputTokens: Number(info.maxOutputTokens) || null,
      remainingFraction: Number.isFinite(percent) ? percent / 100 : null,
      quotaPercent: Number.isFinite(percent) ? percent : null,
      resetTime: info.resetTime && info.resetTime !== 'N/A' ? info.resetTime : null,
      disabled: false,
      recommended: false,
      selectable: true,
      legacyModelId: /^gemini-(?:2\.5-flash(?:-lite|-thinking)?)/.test(id),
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
    const groupKey = model.family === 'claude' ? 'claude' : model.id;
    const current = groups[groupKey];
    if (!current) {
      groups[groupKey] = {
        family: model.family,
        modelId: model.family === 'claude' ? null : model.id,
        displayName: model.family === 'claude' ? 'claude · shared quota' : model.displayName,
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
  return Object.values(groups).sort((a, b) => {
    const familyOrder = a.family.localeCompare(b.family);
    return familyOrder || String(a.modelId || '').localeCompare(String(b.modelId || ''));
  });
}

async function readModels(cacheFile) {
  try {
    const parsed = await readJsonFile(cacheFile);

    if (Array.isArray(parsed?.models)) {
      return {
        models: parsed.models,
        quotaGroups: Array.isArray(parsed.quotaGroups) ? parsed.quotaGroups : aggregateQuota(parsed.models),
        weeklyQuota: parsed.weeklyQuota && typeof parsed.weeklyQuota === 'object' ? parsed.weeklyQuota : {},
        notices: Array.isArray(parsed.notices) ? parsed.notices : collectNotices(parsed.models),
        quotaSource: parsed.quotaSource || null,
        quotaWarnings: Array.isArray(parsed.quotaWarnings) ? parsed.quotaWarnings : [],
        generatedAt: parsed.generatedAt || null,
        // Whose quota the snapshot describes. buildQuotaSnapshot reads the
        // active account only, so the UI must say which account a chart is for.
        account: parsed.account || null,
        projectId: parsed.projectId || null,
        source: 'live'
      };
    }

    const models = legacyModels(parsed);
    return {
      models,
      quotaGroups: aggregateQuota(models),
      notices: collectNotices(models),
      quotaSource: null,
      quotaWarnings: [],
      generatedAt: null,
      account: null,
      projectId: null,
      source: 'snapshot'
    };
  } catch {
    return { models: [], quotaGroups: [], notices: [], quotaSource: null, quotaWarnings: [], generatedAt: null, account: null, projectId: null, source: 'none' };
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
    const parsed = await readJsonFile(accountsFile);

    const accounts = Array.isArray(parsed.accounts)
      ? parsed.accounts.map((acc) => {
          const safe = {
            id: acc.id || null,
            email: acc.email || null,
            enabled: acc.enabled !== false,
            projectId: acc.projectId || null,
            verificationRequired: Boolean(acc.verificationRequired),
            coolingDownUntil: typeof acc.coolingDownUntil === 'number' ? acc.coolingDownUntil : null,
            rateLimitResetTimes: acc.rateLimitResetTimes && typeof acc.rateLimitResetTimes === 'object' ? acc.rateLimitResetTimes : null,
            tier: acc.tier || (acc.managedProjectId ? 'Antigravity Starter' : 'Antigravity'),
            addedAt: acc.addedAt || null,
            lastUsed: acc.lastUsed || null,
            blockedReason: acc.blockedReason || null,
            blockedAt: typeof acc.blockedAt === 'number' ? acc.blockedAt : null,
            // Subscription and TOS state, derived from Google's own metadata
            // by the status scheduler. Without these the dashboard could only
            // show a block flag that was written once and never re-checked.
            subscriptionStatus: acc.subscriptionStatus || 'unknown',
            tierClass: acc.tierClass || 'unknown',
            paidTier: acc.paidTier || null,
            paidTierId: acc.paidTierId || null,
            currentTier: acc.currentTier || null,
            currentTierId: acc.currentTierId || null,
            statusState: acc.statusState || 'unknown',
            statusCheckedAt: acc.statusCheckedAt || null,
            // The verification URL carries a Google ticket (the `plt`
            // parameter), so it is served by /api/action/verify-status
            // instead of being embedded in the status payload.
            healthyAt: typeof acc.healthyAt === 'number' ? acc.healthyAt : null,
            latencyEwmaMs: typeof acc.latencyEwmaMs === 'number' ? acc.latencyEwmaMs : null,
            egressIp: typeof acc.egressIp === 'string' && acc.egressIp ? acc.egressIp : null,
            egressIpSource: typeof acc.egressIpSource === 'string' ? acc.egressIpSource : null,
            egressIpCheckedAt: typeof acc.egressIpCheckedAt === 'string' ? acc.egressIpCheckedAt : null,
            egressIpError: typeof acc.egressIpError === 'string' ? acc.egressIpError : null,
            lastProbe: acc.lastProbe && typeof acc.lastProbe === 'object'
              ? {
                at: acc.lastProbe.at || null,
                http: typeof acc.lastProbe.http === 'number' ? acc.lastProbe.http : null,
                reason: acc.lastProbe.reason || null,
                ok: Boolean(acc.lastProbe.ok)
              }
              : null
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
