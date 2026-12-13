import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { accountIdentity as identityForEgress } from './egress-ip.mjs';
import { agentForAccount, isProxyRoutingEnabled } from './proxy-agents.mjs';
import { probeEgressIpWithCurl } from './egress-ip-probe.mjs';
import { HubUserAgent, isSupportedHubVersion } from './hub-version.mjs';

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
      const bridge = {
        dir,
        authorizeAntigravity: entry.authorizeAntigravity,
        exchangeAntigravity: entry.exchangeAntigravity,
        clientId: constants.ANTIGRAVITY_CLIENT_ID,
        clientSecret: constants.ANTIGRAVITY_CLIENT_SECRET,
        scopes: constants.ANTIGRAVITY_SCOPES,
        redirectUri: constants.ANTIGRAVITY_REDIRECT_URI,
        endpoint: constants.ANTIGRAVITY_ENDPOINT,
        prodEndpoint: constants.ANTIGRAVITY_ENDPOINT_PROD,
        userAgent: constants.getAntigravityUserAgent(),
        systemInstruction: constants.ANTIGRAVITY_SYSTEM_INSTRUCTION
      };

      // The plugin resolves its own User-Agent from a runtime version constant
      // that it refreshes from the Hub update manifest. novagravity reads the
      // plugin's User-Agent directly, so it would inherit the plugin's
      // hardcoded fallback forever. The holder keeps the agent current and
      // only ever swaps in a strictly newer, supported release.
      bridge.hubUserAgent = new HubUserAgent({
        currentUserAgent: bridge.userAgent,
        changelists: constants.ANTIGRAVITY_HUB_CHANGELISTS || {},
        isSupported: (version) => isSupportedHubVersion(version, constants.ANTIGRAVITY_MINIMUM_VERSION)
      });

      return bridge;
    })();
  }
  return bridgePromise;
}

/**
 * The User-Agent to send on the next request.
 *
 * It is resolved per request, not captured at startup, so a version upgrade
 * that lands after the server booted still takes effect. The first call also
 * performs the release lookup, so a process that starts later does not keep
 * reporting the plugin's fallback version for its whole lifetime.
 */
export async function currentUserAgent() {
  const bridge = await pluginBridge();
  if (!bridge.hubUserAgent) return bridge.userAgent;
  await bridge.hubUserAgent.ensure();
  return bridge.hubUserAgent.current();
}

/** A short description of the outbound client identity, for the dashboard. */
export async function userAgentStatus() {
  const bridge = await pluginBridge();
  if (!bridge.hubUserAgent) {
    return { userAgent: bridge.userAgent, version: null, source: 'plugin', lastCheckAt: null };
  }
  return bridge.hubUserAgent.describe();
}

/**
 * Look for a newer official Hub release.
 *
 * Safe to call at any time: a failed lookup keeps the current User-Agent and
 * never throws.
 */
export async function refreshUserAgent({ force = false } = {}) {
  const bridge = await pluginBridge();
  if (!bridge.hubUserAgent) return null;
  return bridge.hubUserAgent.refresh({ force });
}

let gatewayPostImpl = null;

/** Test seam: restore null after a test to use the official plugin gateway. */
export function setGatewayPostForTests(fetcher = null) {
  gatewayPostImpl = typeof fetcher === 'function' ? fetcher : null;
}

const tokenCache = new Map(); // refreshToken -> { access_token, expiresAt }

/** Coalesce concurrent work for the same private key; completed values are not cached. */
export async function coalesceByKey(inFlight, key, work) {
  if (inFlight.has(key)) return inFlight.get(key);
  const promise = Promise.resolve().then(work);
  inFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  }
}

const tokenRefreshInFlight = new Map();

export async function getAccessToken(refreshToken) {
  const cached = tokenCache.get(refreshToken);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return { access_token: cached.access_token, expires_in: Math.floor((cached.expiresAt - Date.now()) / 1000) };
  }
  return coalesceByKey(tokenRefreshInFlight, refreshToken, async () => {
    // A peer request may have refreshed and populated cache while this request
    // waited for the in-flight promise to be installed.
    const secondLook = tokenCache.get(refreshToken);
    if (secondLook && secondLook.expiresAt > Date.now() + 60_000) {
      return { access_token: secondLook.access_token, expires_in: Math.floor((secondLook.expiresAt - Date.now()) / 1000) };
    }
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
        `Google token refresh failed (${response.status}): ${
          payload.error_description || payload.error || 'no reason given'
        }`
      );
    }
    const ttlMs = (Number(payload.expires_in) || 3600) * 1000;
    tokenCache.set(refreshToken, { access_token: payload.access_token, expiresAt: Date.now() + ttlMs });
    return payload;
  });
}

/**
 * Send a request to the Cloud Code gateway.
 *
 * When the account has a proxy and routing is switched on, the request goes
 * through that proxy, so the account reaches Google from its own exit
 * address. The built-in fetch cannot do that: it resolves its proxy from the
 * process environment at startup and it rejects an external dispatcher, so a
 * proxied request has to use undici's fetch.
 */
export function gatewayPost({ accessToken, pathName, body, signal, proxyTarget = null }, fetchImpl = fetch) {
  if (gatewayPostImpl) return gatewayPostImpl({ accessToken, pathName, body, signal });
  return (async () => {
    const bridge = await pluginBridge();
    const isStream = String(pathName || '').includes('streamGenerateContent');
    const url = `${bridge.endpoint}${pathName}`;
    const requestInit = {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(isStream ? { Accept: 'text/event-stream' } : {}),
        'User-Agent': await currentUserAgent()
      },
      body: JSON.stringify(body)
    };

    const agent = proxyTarget && isProxyRoutingEnabled()
      ? agentForAccount(proxyTarget)
      : null;

    if (!agent) {
      return fetchImpl(url, requestInit);
    }

    const { fetch: undiciFetch } = await import('undici');
    return undiciFetch(url, { ...requestInit, dispatcher: agent });
  })();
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

/**
 * Parse the quota-summary API's weekly buckets into a small, stable shape.
 * We keep Google's remaining fraction and reset timestamp verbatim; do not
 * derive an invented token total from the fraction.
 */
export function parseWeeklyQuotaSummary(data) {
  const groups = Array.isArray(data?.groups)
    ? data.groups
    : Array.isArray(data?.quotaSummary?.groups)
      ? data.quotaSummary.groups
      : Array.isArray(data?.response?.groups)
        ? data.response.groups
        : null;
  if (!groups) return {};

  const weekly = {};
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue;
    const name = String(group.displayName || '').toLowerCase();
    const key = name.includes('gemini')
      ? 'gemini_weekly'
      : name.includes('claude') || name.includes('gpt')
        ? 'third_party_weekly'
        : null;
    if (!key || weekly[key]) continue;

    const buckets = Array.isArray(group.buckets) ? group.buckets : [];
    for (const bucket of buckets) {
      if (!bucket || typeof bucket !== 'object' || bucket.disabled === true) continue;
      const windowType = String(bucket.window || '').toLowerCase();
      const bucketText = `${bucket.bucketId || ''} ${bucket.displayName || ''}`.toLowerCase();
      if (windowType !== 'weekly' && !bucketText.includes('weekly')) continue;
      const remainingFraction = Number(bucket.remainingFraction);
      if (!Number.isFinite(remainingFraction) || remainingFraction < 0 || remainingFraction > 1) continue;
      const resetTime = typeof bucket.resetTime === 'number'
        ? new Date(bucket.resetTime < 1e12 ? bucket.resetTime * 1000 : bucket.resetTime).toISOString()
        : (typeof bucket.resetTime === 'string' && Number.isFinite(Date.parse(bucket.resetTime)) ? new Date(bucket.resetTime).toISOString() : null);
      weekly[key] = {
        remainingFraction,
        resetTime,
        displayName: String(group.displayName || (key === 'gemini_weekly' ? 'Gemini Models' : 'Claude and GPT models'))
      };
      break;
    }
  }
  return weekly;
}

/** Fetch the live weekly summary. This is optional and never breaks quota refresh. */
const WEEKLY_QUOTA_TTL_MS = 3 * 60_000;
const weeklyQuotaCache = new Map();
export async function fetchWeeklyQuotaSummary(accessToken, projectId, { now = Date.now(), signal, request = gatewayPost } = {}) {
  const key = `${accessToken}:${projectId || ''}`;
  const hit = weeklyQuotaCache.get(key);
  if (hit?.promise) return hit.promise;
  if (hit && hit.expiresAt > now) return hit.value;
  const promise = (async () => {
    try {
      const response = await request({
        accessToken,
        pathName: '/v1internal:retrieveUserQuotaSummary',
        body: projectId ? { project: projectId } : {},
        signal
      });
      if (!response.ok) return {};
      const payload = await response.json().catch(() => null);
      return parseWeeklyQuotaSummary(payload);
    } catch {
      return {};
    }
  })();
  weeklyQuotaCache.set(key, { promise });
  const value = await promise;
  if (Object.keys(value).length) weeklyQuotaCache.set(key, { value, expiresAt: now + WEEKLY_QUOTA_TTL_MS });
  else weeklyQuotaCache.delete(key);
  return value;
}

/** Fetch the live Gemini CLI rate-limit buckets (the 5-hour window). */
export async function fetchRateLimitBuckets(accessToken, projectId, signal) {
  const bridge = await pluginBridge();
  const response = await fetch(`${bridge.prodEndpoint}/v1internal:retrieveUserQuota`, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'User-Agent': await currentUserAgent()
    },
    body: JSON.stringify(projectId ? { project: projectId } : {})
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

/** Match each Gemini bucket to its model, without changing Google data. */
export function mergeRateLimitBuckets(catalog, buckets) {
  const result = catalog.map((model) => ({ ...model }));
  for (const bucket of buckets || []) {
    if (!bucket?.modelId || !bucket.modelId.startsWith('gemini-')) continue;
    const model = result.find((item) => item.id === bucket.modelId);
    if (!model || typeof bucket.remainingFraction !== 'number') continue;
    model.remainingFraction = Math.max(0, Math.min(1, bucket.remainingFraction));
    model.quotaPercent = Math.round(model.remainingFraction * 100);
    model.resetTime = bucket.resetTime || model.resetTime || null;
  }
  return result;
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
const LEGACY_MODEL_IDS = new Set(['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-flash-thinking']);

/** Google sometimes omits displayName; derive a readable one from the real ID. */
function displayNameFromId(id) {
  const words = String(id || '').split('-').filter(Boolean);
  if (!words.length) return String(id || '');
  return words
    .map((word) => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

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

    const match = id.match(/^(gemini|claude)-(\d+)(?:\.(\d+))?(?:-(.*))?$/i);
    const legacyModelId = LEGACY_MODEL_IDS.has(id) || Boolean(match && Number(match[2]) < 3);
    // Google's own displayName is the source of truth. Never rewrite it into a
    // name that does not exist upstream (e.g. an announced "5.5" that the API
    // never returns); only fall back to the ID when Google sends no name.
    const selectedName = entry.displayName || displayNameFromId(id);
    const displayName = selectedName;
    const notice = entry.tagDescription || null;
    const noticeTitle = entry.tagTitle || null;

    catalog.push({
      id,
      displayName,
      legacyModelId,
      family: classifyFamily(id, selectedName),
      maxTokens: Number(entry.maxTokens) || null,
      maxOutputTokens: Number(entry.maxOutputTokens) || null,
      remainingFraction: fraction,
      quotaPercent: fraction === null ? null : Math.round(fraction * 100),
      resetTime: entry.quotaInfo?.resetTime || null,
      disabled: Boolean(entry.disabled),
      recommended: Boolean(entry.recommended),
      selectable: visible.size ? visible.has(id) : true,
      notice,
      noticeTitle
    });
  }

  // Google exposes several routes under one display name (three entries are
  // all "Gemini 3.5 Flash Lite"). Keep Google's wording and append the
  // canonical ID only where the name alone is ambiguous, so the dashboard never
  // shows two identical rows that look like duplicates of a single model.
  const nameCounts = new Map();
  for (const model of catalog) {
    const key = model.displayName.toLowerCase();
    nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
  }
  for (const model of catalog) {
    if (nameCounts.get(model.displayName.toLowerCase()) > 1) {
      model.displayName = `${model.displayName} · ${model.id}`;
    }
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
    // Gemini CLI has per-model buckets; Claude models share one bucket.
    const groupKey = model.family === 'claude' ? 'claude' : model.id;
    const groupFamily = model.family === 'gemini-pro' ? 'gemini-pro' : model.family === 'gemini-flash' ? 'gemini-flash' : model.family;
    const current = groups[groupKey];
    const resetAt = model.resetTime ? Date.parse(model.resetTime) : null;
    if (!current) {
      groups[groupKey] = {
        family: groupFamily,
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
    } else if (model.remainingFraction === current.remainingFraction) {
      const currentReset = current.resetTime ? Date.parse(current.resetTime) : null;
      if (resetAt && (!currentReset || resetAt < currentReset)) current.resetTime = model.resetTime;
    }
  }
  return Object.values(groups).sort((a, b) => {
    const familyOrder = a.family.localeCompare(b.family);
    return familyOrder || String(a.modelId || '').localeCompare(String(b.modelId || ''));
  });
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

/**
 * The machine-readable reason Google attached to an error, e.g.
 * `TOS_VIOLATION` or `VALIDATION_REQUIRED`. The gateway used to special-case
 * only VALIDATION_REQUIRED by substring, which silently swallowed every other
 * account-level block (most notably a ToS ban) into a generic 403.
 */
export function extractErrorReason(payload) {
  const details = payload?.error?.details || [];
  for (const detail of details) {
    if (typeof detail?.reason === 'string' && detail.reason) return detail.reason;
  }
  return null;
}

export function extractSseText(raw) {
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

export const CHAT_GENERATION_DEFAULTS = Object.freeze({ temperature: 0.4, maxOutputTokens: 2048 });

/** Keep generation values inside the range the gateway accepts. */
export function normalizeGeneration({ temperature, maxOutputTokens } = {}) {
  const temp = Number.isFinite(temperature)
    ? Math.min(Math.max(temperature, 0), 2)
    : CHAT_GENERATION_DEFAULTS.temperature;
  const max = Number.isFinite(maxOutputTokens)
    ? Math.min(Math.max(Math.floor(maxOutputTokens), 1), 65536)
    : CHAT_GENERATION_DEFAULTS.maxOutputTokens;
  return { temperature: temp, maxOutputTokens: max };
}

/** One live generation attempt against the official Cloud Code gateway. */
export async function requestChat({ accessToken, projectId, model, prompt, signal, temperature, maxOutputTokens, proxyTarget = null, onSent = null }) {
  const startedAt = Date.now();
  const generationConfig = normalizeGeneration({ temperature, maxOutputTokens });
  const response = await gatewayPost({
    accessToken,
    pathName: '/v1internal:streamGenerateContent?alt=sse',
    body: {
      project: projectId,
      model,
      requestType: 'agent',
      userAgent: 'antigravity',
      requestId: `agent-${crypto.randomUUID()}`,
      request: {
        sessionId: `ng-chat-${crypto.randomUUID().slice(0, 12)}`,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig
      }
    },
    signal,
    proxyTarget
  });
  // The request is on its way. The rate guard measures its gap from here, so
  // a random pre-request delay cannot shorten the limit.
  if (typeof onSent === 'function') {
    try { onSent(); } catch { /* the send already happened; never fail the request over it */ }
  }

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

export function accountIdentity(account) {
  return identityForEgress(account);
}

function quotaFamilyKey(model = '') {
  return String(model).toLowerCase().includes('claude') ? 'claude' : 'gemini';
}

// Latency-aware rotation. Every HTTP 200 records time-to-first-byte from Google
// in a per-account EWMA, which selectActiveAccount() uses to prefer accounts
// that actually answer quickly. A vault with no samples keeps the historical
// sticky/round-robin order untouched, so an unmeasured pool cannot regress.
const LATENCY_RECENT_WINDOW_MS = 60_000;
const LATENCY_TRUST_WINDOW_MS = 24 * 60 * 60 * 1000;
// Once per pool turn, try the least-recently measured eligible account. This is
// the exploration lane that lets stale measurements be refreshed instead of
// making them a permanent routing verdict. Cooldown/blocked/excluded accounts
// are removed before this lane is considered.

function measuredLatency(account, now = Date.now()) {
  const value = account?.latencyEwmaMs;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const servedAt = account?.lastServedAt;
  // No timestamp means the sample predates this field; keep trusting it rather
  // than discarding every historical measurement already in the vault.
  if (typeof servedAt !== 'number' || !Number.isFinite(servedAt)) return value;
  return now - servedAt > LATENCY_TRUST_WINDOW_MS ? null : value;
}

function latencyScore(account, fallbackMs, now) {
  const base = measuredLatency(account, now) ?? fallbackMs;
  const servedAt = account?.lastServedAt;
  const fresh = typeof servedAt === 'number' && servedAt <= now && now - servedAt < LATENCY_RECENT_WINDOW_MS
    ? 1 - (now - servedAt) / LATENCY_RECENT_WINDOW_MS
    : 0;
  return base * (1 + 0.6 * fresh);
}

/** Fold one observed time-to-first-byte into the account's latency EWMA. */
export function recordAccountLatency(vault, account, ms, now = Date.now()) {
  if (!account) return null;
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  // Match on any stable handle so a caller holding only the email (activity
  // records, external probes) still lands on the right account.
  const target = accounts.find((a) => {
    if (!a) return false;
    if (account.id && a.id === account.id) return true;
    if (account.email && a.email === account.email) return true;
    if (account.refreshToken && a.refreshToken === account.refreshToken) return true;
    return false;
  });
  if (!target) return null;
  if (!Number.isFinite(ms) || ms <= 0) return measuredLatency(target, now);
  const sample = Math.min(Math.max(Math.round(ms), 1), 600_000);
  const previous = measuredLatency(target, now);
  target.latencyEwmaMs = previous === null ? sample : Math.round(previous * 0.7 + sample * 0.3);
  target.latencySamples = (Number.isFinite(target.latencySamples) ? target.latencySamples : 0) + 1;
  target.lastServedAt = now;
  return target.latencyEwmaMs;
}

function parseDurationMs(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  let total = 0;
  let matched = false;
  for (const [, num, unit] of text.matchAll(/(\d+(?:\.\d+)?)\s*(h|m|s)/gi)) {
    matched = true;
    const val = Number(num);
    if (unit.toLowerCase() === 'h') total += val * 3_600_000;
    else if (unit.toLowerCase() === 'm') total += val * 60_000;
    else total += val * 1_000;
  }
  return matched && total > 0 ? Math.ceil(total) : null;
}

/**
 * Cooldown policy per 429 kind.
 *
 * - `fallbackMs` applies when Google sent no reset marker at all.
 * - `ceilingMs` caps a marker that is implausibly long for that kind.
 *
 * Quota markers are trusted: Google is naming when the window reopens, and the
 * alternative is hammering an account that cannot answer. A capacity or
 * rate-limit marker must NOT be trusted the same way - we have no evidence the
 * marker's unit describes the throttle, so a mislabelled hour would silently
 * delete a working account from the pool. Those get a ceiling instead.
 */
export const COOLDOWN_429_POLICY = Object.freeze({
  quota_exhausted: { fallbackMs: 15 * 60_000, ceilingMs: 7 * 24 * 3_600_000 },
  capacity: { fallbackMs: 30_000, ceilingMs: 2 * 60_000 },
  rate_limit: { fallbackMs: 60_000, ceilingMs: 15 * 60_000 },
  unknown: { fallbackMs: 60_000, ceilingMs: 5 * 60_000 }
});

// Deliberately narrow. "Resource has been exhausted (e.g. check quota)" is the
// generic Google throttle and must NOT read as an account quota verdict, so no
// pattern here matches a bare "quota" mention.
const QUOTA_429_PATTERNS = [
  /\bQUOTA_EXHAUSTED\b/i,
  /\bquota\s+(?:has\s+been\s+)?(?:reached|exceeded|exhausted|depleted|used\s+up)\b/i,
  /\bexceeded\s+your\s+(?:current\s+)?quota\b/i,
  /\bindividual\s+quota\b/i,
  /\b(?:daily|monthly|weekly)\s+(?:quota|limit|usage)\b/i,
  /\b(?:insufficient|not\s+enough)\s+credits?\b/i,
  /\bcredits?\s+balance\s+is\s+too\s+low\b/i,
  /\bquota\s+will\s+reset\b/i,
  /\bupgrade\s+your\s+subscription\b/i
];

const CAPACITY_429_PATTERNS = [
  /\bMODEL_CAPACITY_EXHAUSTED\b/i,
  /\bhigh\s+(?:traffic|demand)\b/i,
  /\boverloaded\b/i,
  /\bcapacity\b/i
];

const RATE_LIMIT_429_PATTERNS = [
  /\bRESOURCE_EXHAUSTED\b/i,
  /\bresource\s+has\s+been\s+exhausted\b/i,
  /\btoo\s+many\s+requests\b/i,
  /\brate[\s_-]?limit/i
];

/**
 * A `quotaResetTimeStamp` / `quotaResetDelay` field is itself the quota verdict:
 * Google only emits those inside a quota payload. The message text is unreliable
 * in that case - the real 160h payload says only "Resource has been exhausted"
 * and still carries an explicit reset - so the marker outranks the wording.
 *
 * `RetryInfo.retryDelay` and a bare `retry-after` header are NOT included: both
 * are generic backoff signals that also appear on capacity throttles.
 */
const QUOTA_MARKER_PATTERNS = [
  /"quotaResetTimeStamp"\s*:/,
  /"quotaResetDelay"\s*:/
];

export function hasQuotaResetMarker(errText) {
  const raw = String(errText || '');
  return QUOTA_MARKER_PATTERNS.some((re) => re.test(raw));
}

/** Classify a 429 body into quota_exhausted | capacity | rate_limit | unknown. */
export function classify429Kind(errText) {
  const text = String(errText || '');
  if (!text.trim()) return 'unknown';
  if (QUOTA_429_PATTERNS.some((re) => re.test(text))) return 'quota_exhausted';
  if (CAPACITY_429_PATTERNS.some((re) => re.test(text))) return 'capacity';
  if (RATE_LIMIT_429_PATTERNS.some((re) => re.test(text))) return 'rate_limit';
  return 'unknown';
}

/**
 * Reset time Google actually stated, or null when it stated nothing.
 * Unlike parseQuotaResetMs this never invents a default, so callers can tell
 * "the upstream named a time" from "we guessed".
 */
export function parseExplicitQuotaResetMs(errText, retryAfterHeader = null, now = Date.now()) {
  const raw = String(errText || '');
  const tsMatch = raw.match(/"quotaResetTimeStamp"\s*:\s*"([^"]+)"/);
  if (tsMatch) {
    const parsed = Date.parse(tsMatch[1]);
    if (Number.isFinite(parsed) && parsed > now) return parsed;
  }
  // google.rpc.RetryInfo carries `retryDelay: "120s"`; the quota payload carries
  // `quotaResetDelay`; older text bodies say "reset after 1h2m" or "Resets in".
  const delayMatch = raw.match(/"quotaResetDelay"\s*:\s*"([^"]+)"/)
    || raw.match(/"retryDelay"\s*:\s*"([^"]+)"/)
    || raw.match(/\breset\s+after\s+([0-9hms.\s]+)/i)
    || raw.match(/Resets in\s+([0-9hms.\s]+)/i);
  if (delayMatch) {
    const ms = parseDurationMs(delayMatch[1]);
    if (ms) return now + ms;
  }
  if (retryAfterHeader) {
    const sec = Number(retryAfterHeader);
    if (Number.isFinite(sec) && sec > 0) return now + sec * 1000;
    const dateMs = Date.parse(retryAfterHeader);
    if (Number.isFinite(dateMs) && dateMs > now) return dateMs;
  }
  return null;
}

export function parseQuotaResetMs(errText, retryAfterHeader = null, now = Date.now()) {
  const explicit = parseExplicitQuotaResetMs(errText, retryAfterHeader, now);
  return explicit === null ? now + COOLDOWN_429_POLICY.unknown.fallbackMs : explicit;
}

/**
 * One 429 -> one verdict. Separating "what kind is this" from "how long do we
 * bench the account" is the whole point: the old path only knew the status code,
 * so a capacity throttle carrying a long marker benched an account for as long
 * as the marker claimed.
 */
export function classify429(errText, retryAfterHeader = null, now = Date.now()) {
  // A quota reset field is the verdict, not a hint: Google only ships those
  // inside a quota payload, and the surrounding message can still read like the
  // generic throttle. Without this, a real 1h quota reset was clamped to the
  // 15-minute rate-limit ceiling and the account came back too early.
  const kind = hasQuotaResetMarker(errText) ? 'quota_exhausted' : classify429Kind(errText);
  const policy = COOLDOWN_429_POLICY[kind] || COOLDOWN_429_POLICY.unknown;
  const explicitResetMs = parseExplicitQuotaResetMs(errText, retryAfterHeader, now);
  if (explicitResetMs === null) {
    return {
      kind,
      cooldownMs: policy.fallbackMs,
      resetAtMs: now + policy.fallbackMs,
      explicitResetMs: null,
      clamped: false
    };
  }
  const requestedMs = Math.max(1, explicitResetMs - now);
  const cooldownMs = Math.min(requestedMs, policy.ceilingMs);
  return {
    kind,
    cooldownMs,
    resetAtMs: now + cooldownMs,
    explicitResetMs,
    clamped: cooldownMs < requestedMs
  };
}

export function clearExpiredCooldowns(vault, now = Date.now()) {
  let changed = false;
  for (const acc of vault?.accounts || []) {
    if (!acc || typeof acc !== 'object') continue;
    if (typeof acc.coolingDownUntil === 'number' && acc.coolingDownUntil <= now) {
      delete acc.coolingDownUntil;
      delete acc.cooldownReason;
      changed = true;
    }
    if (acc.rateLimitResetTimes && typeof acc.rateLimitResetTimes === 'object') {
      for (const [key, until] of Object.entries(acc.rateLimitResetTimes)) {
        if (typeof until !== 'number' || until <= now) {
          delete acc.rateLimitResetTimes[key];
          changed = true;
        }
      }
    }
  }
  return changed;
}

export function isAccountEligible(account, model = '', now = Date.now()) {
  if (!account || account.enabled === false || !account.refreshToken) return false;
  if (account.blockedReason) return false;
  if (account.verificationRequired) return false;
  if (typeof account.coolingDownUntil === 'number' && account.coolingDownUntil > now) return false;
  const resets = account.rateLimitResetTimes;
  if (resets && typeof resets === 'object') {
    const family = quotaFamilyKey(model);
    const modelLower = String(model || '').toLowerCase();
    for (const [key, until] of Object.entries(resets)) {
      if (typeof until !== 'number' || until <= now) continue;
      const k = key.toLowerCase();
      if (!modelLower || k === modelLower || k.endsWith(`:${modelLower}`) || k.endsWith(`-${modelLower}`) || k === family) {
        return false;
      }
    }
  }
  return true;
}

// Affinity is a comfort feature, not a hostage situation. If the pinned account is
// more than this many times slower than the fastest eligible peer, the pin is dropped
// for that turn. 3x is deliberately loose: live samples on this pool swing roughly 2x
// from ordinary upstream variance, so a tighter ratio would thrash the pin on noise.
const AFFINITY_LATENCY_TOLERANCE = 3;

function isPinnedLatencyAcceptable(pinned, eligible, now = Date.now()) {
  const pinnedMs = measuredLatency(pinned, now);
  if (pinnedMs === null) return true;
  const pinnedId = accountIdentity(pinned);
  let bestMs = null;
  for (const entry of eligible) {
    if (accountIdentity(entry.account) === pinnedId) continue;
    const ms = measuredLatency(entry.account, now);
    if (ms === null) continue;
    if (bestMs === null || ms < bestMs) bestMs = ms;
  }
  if (bestMs === null) return true;
  if (pinnedMs <= bestMs * AFFINITY_LATENCY_TOLERANCE) return true;
  console.warn(
    `[novagravity] affinity pin released: ${pinnedId} ${Math.round(pinnedMs)}ms vs best peer ${Math.round(bestMs)}ms`
  );
  return false;
}

export function selectActiveAccount(vault, model = '', { now = Date.now(), excludeIds = new Set(), preferId = null } = {}) {
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  if (!accounts.length) return null;
  const family = quotaFamilyKey(model);
  const familyIdx = vault?.activeIndexByFamily?.[family];
  const start = typeof familyIdx === 'number'
    ? familyIdx
    : (typeof vault?.activeIndex === 'number' ? vault.activeIndex : 0);
  const safeStart = ((start % accounts.length) + accounts.length) % accounts.length;

  const eligible = [];
  for (let offset = 0; offset < accounts.length; offset++) {
    const index = (safeStart + offset) % accounts.length;
    const account = accounts[index];
    if (excludeIds.has(accountIdentity(account))) continue;
    if (!isAccountEligible(account, model, now)) continue;
    eligible.push({ account, index });
  }
  if (!eligible.length) return null;

  // Conversation affinity: hold one conversation on one Google account instead of
  // letting the latency pick move it on the next turn. The preference only wins while
  // the account is still eligible, so one that got blocked (blockedReason /
  // verificationRequired) or is already in excludeIds falls back to normal selection.
  //
  // The pin is not a hostage situation. Before this hatch a conversation that landed on
  // a slow account stayed there forever: 16s EWMA against a 1.3s idle peer, measured
  // live. A badly degraded pin is dropped for this turn only, and the caller re-pins to
  // whatever actually served it, so a conversation can move at most once per degradation.
  if (typeof preferId === 'string' && preferId) {
    const preferred = eligible.find((entry) => accountIdentity(entry.account) === preferId);
    if (preferred && isPinnedLatencyAcceptable(preferred.account, eligible, now)) {
      return { account: preferred.account, index: preferred.index };
    }
  }

  if (eligible.length === 1) return { account: eligible[0].account, index: eligible[0].index };

  // A fairness lane, independent of the latency score: when an account's own
  // measurement has aged out, give it one turn so it can be measured again. This
  // is what stops a stale number from becoming a permanent routing verdict — the
  // account is never picked, so it is never re-measured, so the number never moves.
  // Accounts with no measurement at all are deliberately NOT here: they already
  // get the median fallback below, which keeps historical behaviour for a pool
  // that has never served a request.
  const staleEntries = eligible.filter((entry) => {
    const servedAt = entry.account?.lastServedAt;
    if (typeof servedAt !== 'number' || !Number.isFinite(servedAt)) return false;
    if (measuredLatency(entry.account, now) !== null) return false;
    return now - servedAt > LATENCY_TRUST_WINDOW_MS;
  });
  if (staleEntries.length) {
    const rotationDistance = (entry) => (entry.index - safeStart + accounts.length) % accounts.length;
    staleEntries.sort((a, b) => (a.account.lastServedAt - b.account.lastServedAt) || (rotationDistance(a) - rotationDistance(b)));
    return { account: staleEntries[0].account, index: staleEntries[0].index };
  }

  // No measurement anywhere means the pool has never served a 200: keep the
  // exact historical pick so behaviour is unchanged until real data exists.
  // Measurements older than the trust window are excluded here too, so a stale
  // account rejoins the pool instead of being locked out by an outdated number.
  const known = eligible.map((entry) => measuredLatency(entry.account, now)).filter((value) => value !== null);
  if (!known.length) return { account: eligible[0].account, index: eligible[0].index };

  // Unmeasured accounts inherit the median so they are explored instead of
  // being starved forever by accounts that already have samples.
  const sorted = [...known].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const fallback = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;

  let best = eligible[0];
  let bestScore = Infinity;
  for (const entry of eligible) {
    const score = latencyScore(entry.account, fallback, now);
    if (score < bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  return { account: best.account, index: best.index };
}

export function markAccountRateLimited(vault, account, model, resetAtMs, now = Date.now()) {
  clearExpiredCooldowns(vault, now);
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  const targetId = accountIdentity(account);
  const target = accounts.find((a) => accountIdentity(a) === targetId);
  if (target) {
    target.rateLimitResetTimes = target.rateLimitResetTimes && typeof target.rateLimitResetTimes === 'object'
      ? { ...target.rateLimitResetTimes }
      : {};
    const key = model || quotaFamilyKey(model);
    target.rateLimitResetTimes[key] = resetAtMs;
  }
  const family = quotaFamilyKey(model);
  const next = selectActiveAccount(vault, model, { now, excludeIds: new Set([targetId]) });
  if (next) {
    vault.activeIndex = next.index;
    vault.activeIndexByFamily = { ...(vault.activeIndexByFamily || {}), [family]: next.index };
  }
  return next;
}

/**
 * Fold one observed upstream outcome into the account's persisted health.
 *
 * This is the only place that CLEARS `verificationRequired`: a live 2xx proves
 * the human gate is gone, which is exactly what the dashboard could never see
 * before (the flag was write-once). A 403 ToS ban is recorded as a distinct
 * `blockedReason` so a dead account stops being rendered as healthy.
 */
export function markAccountProbeResult(vault, account, { http = 0, reason = null, model = '', now = Date.now(), rotate = false } = {}) {
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  const targetId = accountIdentity(account);
  const target = accounts.find((a) => accountIdentity(a) === targetId);
  if (!target) return null;

  const ok = Number.isFinite(http) && http >= 200 && http < 300;
  target.lastProbe = {
    at: new Date(now).toISOString(),
    http: Number.isFinite(http) ? http : null,
    reason: reason || null,
    ok
  };

  if (ok) {
    delete target.verificationRequired;
    delete target.verificationRequiredAt;
    delete target.verificationRequiredReason;
    delete target.verificationUrl;
    delete target.blockedReason;
    delete target.blockedAt;
    target.healthyAt = now;
  } else if (reason === 'TOS_VIOLATION') {
    target.blockedReason = 'TOS_VIOLATION';
    target.blockedAt = now;
    // Google has disabled this account. Do not let the normal account
    // rotation select it again until the user resolves the appeal outside the
    // dashboard. This is not a cooldown and must survive process restarts.
    target.enabled = false;
    // A ToS ban is not a verification gate; showing both would be misleading.
    delete target.verificationRequired;
    delete target.verificationRequiredAt;
    delete target.verificationRequiredReason;
    delete target.verificationUrl;
  } else if (reason === 'VALIDATION_REQUIRED') {
    target.blockedReason = 'VALIDATION_REQUIRED';
    target.blockedAt = now;
    target.verificationRequired = true;
    target.verificationRequiredAt = new Date(now).toISOString();
    target.verificationRequiredReason = 'VALIDATION_REQUIRED';
  }

  if (rotate && !ok) {
    const family = quotaFamilyKey(model);
    const next = selectActiveAccount(vault, model, { now, excludeIds: new Set([targetId]) });
    if (next) {
      vault.activeIndex = next.index;
      vault.activeIndexByFamily = { ...(vault.activeIndexByFamily || {}), [family]: next.index };
    }
    return next;
  }
  return null;
}

/**
 * Store the egress IP that was measured for an account.
 *
 * A failed measurement clears the stored IP instead of leaving a stale one
 * behind, because a wrong IP is worse than a missing one: it would keep the
 * duplicate report listing accounts that no longer share an address.
 */
export function markAccountEgressIp(vault, account, { ip = null, source = 'host', error = null, at = new Date().toISOString() } = {}) {
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  const targetId = accountIdentity(account);
  const target = accounts.find((a) => accountIdentity(a) === targetId);
  if (!target) return null;

  const measured = typeof ip === 'string' && ip.trim() ? ip.trim() : null;
  target.egressIp = measured;
  target.egressIpSource = measured ? source : null;
  target.egressIpCheckedAt = at;

  if (error) {
    target.egressIpError = String(error).slice(0, 200);
  } else {
    delete target.egressIpError;
  }

  return {
    egressIp: measured,
    egressIpSource: measured ? source : null,
    egressIpCheckedAt: at
  };
}

/**
 * Measure the egress IP of every account, each over its own proxy when it has
 * one and over the host connection otherwise.
 *
 * The probes run one after another: a burst of simultaneous requests across
 * every account is itself a usage pattern no real client produces.
 */
export async function collectEgressIpMeasurements(accounts = [], measure = probeEgressIpWithCurl, target = {}) {
  const results = [];

  for (const account of accounts) {
    if (!account || typeof account !== 'object') continue;
    const email = account.email || account.id || null;
    const proxyUrl = target.proxyUrl ?? null;
    const sessionKey = target.sessionKey ?? null;

    try {
      const measured = await measure({ proxyUrl, sessionKey });
      results.push({
        email,
        ok: true,
        ip: measured.ip,
        source: measured.source || (proxyUrl ? 'proxy' : 'host'),
        error: null
      });
    } catch (err) {
      results.push({
        email,
        ok: false,
        ip: null,
        source: proxyUrl ? 'proxy' : 'host',
        error: String(err?.message || err).slice(0, 200)
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  return results;
}

/**
 * Google answered 403 + VALIDATION_REQUIRED. No retry on the same account can
 * succeed until a human clears the check, so persist the flag (and the
 * verification link) and move the active pointer to a healthy account.
 */
export function markAccountVerificationRequired(vault, account, { model = '', verificationUrl = null, reason = 'VALIDATION_REQUIRED', now = Date.now() } = {}) {
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  const targetId = accountIdentity(account);
  const target = accounts.find((a) => accountIdentity(a) === targetId);
  if (target) {
    target.verificationRequired = true;
    target.verificationRequiredAt = new Date(now).toISOString();
    target.verificationRequiredReason = reason;
    if (typeof verificationUrl === 'string' && verificationUrl.startsWith('https://')) {
      target.verificationUrl = verificationUrl;
    }
  }
  const family = quotaFamilyKey(model);
  const next = selectActiveAccount(vault, model, { now, excludeIds: new Set([targetId]) });
  if (next) {
    vault.activeIndex = next.index;
    vault.activeIndexByFamily = { ...(vault.activeIndexByFamily || {}), [family]: next.index };
  }
  return next;
}

/**
 * Drop one account from the vault and keep every active pointer coherent.
 * Returns the removed account, or null when nothing matched.
 */
export function removeAccountFromVault(vault, { email = null, id = null } = {}) {
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  const index = accounts.findIndex((a) => (email && a?.email === email) || (id && a?.id === id));
  if (index < 0) return null;

  const [removed] = accounts.splice(index, 1);
  const lastIndex = Math.max(0, accounts.length - 1);

  if (typeof vault.activeIndex === 'number') {
    if (vault.activeIndex > index) vault.activeIndex -= 1;
    else if (vault.activeIndex > lastIndex) vault.activeIndex = lastIndex;
  } else {
    vault.activeIndex = 0;
  }

  if (vault.activeIndexByFamily && typeof vault.activeIndexByFamily === 'object') {
    for (const [family, value] of Object.entries(vault.activeIndexByFamily)) {
      if (typeof value !== 'number') continue;
      if (value > index) vault.activeIndexByFamily[family] = value - 1;
      else if (value === index) vault.activeIndexByFamily[family] = Math.min(value, lastIndex);
    }
  }

  return removed;
}

/**
 * The account to use when the caller does not pick one itself.
 *
 * The fallback must stay inside the eligibility rules. It used to return
 * `accounts[activeIndex]` without any check, so a pool where every account
 * was ineligible - all benched by a 429 cooldown, or all waiting on a
 * verification gate - could hand back an account Google has already
 * suspended for a TOS violation. One vault edit away from sending a request
 * to a banned account is not an acceptable failure mode, so the fallback
 * returns nothing instead.
 */
export function activeAccount(vault, model = '') {
  const selected = selectActiveAccount(vault, model);
  if (selected) return selected.account;

  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  const index = typeof vault?.activeIndex === 'number' ? vault.activeIndex : 0;
  const candidates = [accounts[index], accounts[0]].filter(Boolean);
  for (const account of candidates) {
    if (isAccountEligible(account, model)) return account;
  }
  return null;
}

/**
 * The account record for the agent path when no account is eligible for the
 * model.
 *
 * The agent path does not use the vault's credential - the official CLI
 * holds it - so the record is only needed for the request budget and the
 * audit log. A per-model rate-limit reset in the vault is a guess made by
 * this process, and the daemon is the one that knows whether the model can
 * be served, so it does not block the request.
 *
 * The safety gates still apply. A TOS-blocked or verification-gated account
 * is never used, whatever the path.
 */
export function fallbackAgentAccount(vault) {
  const accounts = Array.isArray(vault?.accounts) ? vault.accounts : [];
  return accounts.find((account) =>
    account &&
    account.enabled !== false &&
    account.refreshToken &&
    !account.blockedReason &&
    !account.verificationRequired
  ) || null;
}
