import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

/**
 * Bridge to the official opencode-antigravity-auth package.
 * All credentials, endpoints and OAuth helpers are imported from the plugin
 * that OpenCode already installed. novagravity never stores its own client id,
 * client secret, or OAuth implementation.
 */

const PACKAGE_NAME = 'opencode-antigravity-auth';
let bridgePromise = null;

async function findPackageDir() {
  const override = process.env.NOVAGRAVITY_PLUGIN_DIR;
  if (override) {
    const resolved = path.resolve(override);
    const marker = path.join(resolved, 'dist', 'index.js');
    await fs.access(marker);
    return resolved;
  }

  const candidates = [path.resolve('node_modules', PACKAGE_NAME)];

  const cacheRoot = path.join(os.homedir(), '.cache', 'opencode', 'npm');

  for (const root of [cacheRoot]) {
    let versions = [];
    try {
      versions = await fs.readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of versions) {
      if (!entry.isDirectory() || !entry.name.startsWith(`${PACKAGE_NAME}@`)) continue;
      const versionDir = path.join(root, entry.name);
      let builds = [];
      try {
        builds = await fs.readdir(versionDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const build of builds) {
        if (!build.isDirectory()) continue;
        candidates.push(path.join(versionDir, build.name, 'node_modules', PACKAGE_NAME));
      }
    }
  }

  for (const candidate of candidates) {
    try {
      await fs.access(path.join(candidate, 'dist', 'index.js'));
      return candidate;
    } catch {
      // keep looking
    }
  }

  throw new Error(
    `Paket ${PACKAGE_NAME} tidak ditemukan. Pasang plugin di OpenCode atau set NOVAGRAVITY_PLUGIN_DIR.`
  );
}

export async function pluginBridge() {
  if (!bridgePromise) {
    bridgePromise = (async () => {
      const dir = await findPackageDir();
      const entry = await import(pathToFileURL(path.join(dir, 'dist', 'index.js')).href);
      const constants = await import(
        pathToFileURL(path.join(dir, 'dist', 'src', 'constants.js')).href
      );
      return {
        dir,
        authorizeAntigravity: entry.authorizeAntigravity,
        exchangeAntigravity: entry.exchangeAntigravity,
        clientId: constants.ANTIGRAVITY_CLIENT_ID,
        clientSecret: constants.ANTIGRAVITY_CLIENT_SECRET,
        scopes: constants.ANTIGRAVITY_SCOPES,
        redirectUri: constants.ANTIGRAVITY_REDIRECT_URI,
        endpoint: constants.ANTIGRAVITY_ENDPOINT,
        prodEndpoint: constants.ANTIGRAVITY_ENDPOINT_PROD,
        userAgent: constants.getAntigravityUserAgent()
      };
    })();
  }
  return bridgePromise;
}

export async function getAccessToken(refreshToken) {
  const bridge = await pluginBridge();
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: bridge.clientId,
      client_secret: bridge.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new Error(
      `Google token refresh gagal (${response.status}): ${
        payload.error_description || payload.error || 'tanpa keterangan'
      }`
    );
  }
  return payload;
}

async function gatewayPost({ accessToken, pathName, body, signal }) {
  const bridge = await pluginBridge();
  return fetch(`${bridge.endpoint}${pathName}`, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'User-Agent': bridge.userAgent
    },
    body: JSON.stringify(body)
  });
}

export async function loadCodeAssist(accessToken, signal) {
  const response = await gatewayPost({
    accessToken,
    pathName: '/v1internal:loadCodeAssist',
    body: { metadata: { ideType: 'ANTIGRAVITY' } },
    signal
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  return { status: response.status, ok: response.ok, payload, text };
}

export async function fetchAvailableModels(accessToken, projectId, signal) {
  const response = await gatewayPost({
    accessToken,
    pathName: '/v1internal:fetchAvailableModels',
    body: projectId ? { project: projectId } : {},
    signal
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  return { status: response.status, ok: response.ok, payload, text };
}

/** Which quota window a model draws from. Mirrors the plugin classification. */
export function classifyFamily(modelId, displayName = '') {
  const haystack = `${modelId} ${displayName}`.toLowerCase();
  if (haystack.includes('claude')) return 'claude';
  if (!haystack.includes('gemini')) return 'other';
  if (haystack.includes('pro')) return 'gemini-pro';
  return 'gemini-flash';
}

const INTERNAL_ID = /^(chat_|tab_)|-tiered$/;

export function buildCatalog(payload) {
  const models = payload?.models || {};
  const visible = new Set();
  for (const sort of payload?.agentModelSorts || []) {
    for (const group of sort.groups || []) {
      for (const id of group.modelIds || []) visible.add(id);
    }
  }
  for (const ids of Object.values(payload?.tieredModelIds || {})) {
    for (const id of ids) visible.add(id);
  }

  const catalog = [];
  for (const [id, entry] of Object.entries(models)) {
    if (!entry || typeof entry !== 'object') continue;
    if (INTERNAL_ID.test(id)) continue;

    const fraction =
      typeof entry.quotaInfo?.remainingFraction === 'number'
        ? Math.max(0, Math.min(1, entry.quotaInfo.remainingFraction))
        : null;

    catalog.push({
      id,
      displayName: entry.displayName || id,
      family: classifyFamily(id, entry.displayName),
      maxTokens: Number(entry.maxTokens) || null,
      maxOutputTokens: Number(entry.maxOutputTokens) || null,
      remainingFraction: fraction,
      quotaPercent: fraction === null ? null : Math.round(fraction * 100),
      resetTime: entry.quotaInfo?.resetTime || null,
      disabled: Boolean(entry.disabled),
      recommended: Boolean(entry.recommended),
      selectable: visible.size ? visible.has(id) : true,
      notice: entry.tagDescription || null,
      noticeTitle: entry.tagTitle || null
    });
  }

  catalog.sort((a, b) => {
    if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
    if (a.family !== b.family) return a.family.localeCompare(b.family);
    return a.displayName.localeCompare(b.displayName);
  });
  return catalog;
}

/** Aggregate real rate-limit windows per family (min remaining wins). */
export function buildQuotaGroups(catalog) {
  const groups = {};
  for (const model of catalog) {
    if (model.disabled || model.remainingFraction === null) continue;
    const current = groups[model.family];
    const resetAt = model.resetTime ? Date.parse(model.resetTime) : null;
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
    } else if (model.remainingFraction === current.remainingFraction) {
      const currentReset = current.resetTime ? Date.parse(current.resetTime) : null;
      if (resetAt && (!currentReset || resetAt < currentReset)) current.resetTime = model.resetTime;
    }
  }
  return Object.values(groups).sort((a, b) => a.family.localeCompare(b.family));
}

/** Unique policy notices Google attaches to the model catalog. */
export function collectNotices(catalog) {
  const seen = new Map();
  for (const model of catalog) {
    if (!model.notice) continue;
    if (!seen.has(model.notice)) {
      seen.set(model.notice, { text: model.notice, title: model.noticeTitle, models: [] });
    }
    seen.get(model.notice).models.push(model.id);
  }
  return [...seen.values()];
}

/** Extract an account-verification URL out of a gateway error body. */
export function extractVerificationUrl(payload) {
  const details = payload?.error?.details || [];
  for (const detail of details) {
    const url = detail?.metadata?.validation_url;
    if (typeof url === 'string' && url.startsWith('https://')) return url;
  }
  for (const detail of details) {
    for (const link of detail?.links || []) {
      if (typeof link?.url === 'string' && link.url.includes('accounts.google.com')) return link.url;
    }
  }
  return null;
}

function extractSseText(raw) {
  const texts = [];
  const thoughts = [];
  const usage = {};
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const chunk = line.slice(5).trim();
    if (!chunk || chunk === '[DONE]') continue;
    let parsed;
    try {
      parsed = JSON.parse(chunk);
    } catch {
      continue;
    }
    const response = parsed.response || parsed;
    for (const part of response.candidates?.[0]?.content?.parts || []) {
      if (typeof part.text !== 'string') continue;
      if (part.thought) thoughts.push(part.text);
      else texts.push(part.text);
    }
    if (response.usageMetadata) Object.assign(usage, response.usageMetadata);
  }
  return { text: texts.join('').trim(), thought: thoughts.join('').trim(), usage };
}

export function extractJsonText(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { text: '', thought: '', usage: {} };
  }
  if (parsed.error) return { text: '', thought: '', usage: {}, error: parsed.error };
  const response = parsed.response || parsed;
  const parts = response.candidates?.[0]?.content?.parts || [];
  return {
    text: parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim(),
    thought: parts.filter((p) => p.thought).map((p) => p.text || '').join('').trim(),
    usage: response.usageMetadata || {}
  };
}

/** One live generation attempt against the official Cloud Code gateway. */
export async function requestChat({ accessToken, projectId, model, prompt, signal }) {
  const startedAt = Date.now();
  const response = await gatewayPost({
    accessToken,
    pathName: '/v1internal:streamGenerateContent?alt=sse',
    body: {
      project: projectId,
      model,
      userAgent: 'antigravity',
      request: {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 2048 }
      }
    },
    signal
  });

  const raw = await response.text();
  const ms = Date.now() - startedAt;
  const contentType = response.headers.get('content-type') || '';

  if (!response.ok) {
    let payload = null;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = null;
    }
    return {
      ok: false,
      status: response.status,
      ms,
      error: payload?.error?.message || raw.slice(0, 500) || `HTTP ${response.status}`,
      verificationUrl: extractVerificationUrl(payload),
      raw: raw.slice(0, 4000)
    };
  }

  const parsed = contentType.includes('text/event-stream')
    ? extractSseText(raw)
    : extractJsonText(raw);

  return {
    ok: Boolean(parsed.text),
    status: response.status,
    ms,
    text: parsed.text || '',
    thought: parsed.thought || '',
    usage: parsed.usage || {},
    error: parsed.text ? null : parsed.error?.message || 'Respons kosong dari gateway',
    raw: raw.slice(0, 4000)
  };
}

export function activeAccount(vault) {
  const index = typeof vault?.activeIndex === 'number' ? vault.activeIndex : 0;
  return vault?.accounts?.[index] || vault?.accounts?.[0] || null;
}
