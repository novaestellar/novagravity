import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { parseJsonText, readJsonFile } from '../data/json-io.mjs';
import {
  pluginBridge,
  getAccessToken,
  loadCodeAssist,
  fetchAvailableModels,
  fetchRateLimitBuckets,
  fetchWeeklyQuotaSummary,
  mergeRateLimitBuckets,
  buildCatalog,
  buildQuotaGroups,
  collectNotices,
  requestChat,
  normalizeGeneration,
  activeAccount,
  removeAccountFromVault,
  gatewayPost,
  extractErrorReason,
  markAccountProbeResult,
  userAgentStatus,
  refreshUserAgent
} from '../data/antigravity.mjs';
import { appendActivity, readActivity, summarizeActivity, clearActivity } from '../data/activity.mjs';
import { configureQuotaRefresh, refreshQuotaForActiveAccount } from './quota-refresh.mjs';
import {
  collectEgressIpMeasurements,
  markAccountEgressIp
} from '../data/antigravity.mjs';
import { buildDuplicateEgressIpGroups, maskProxyUrl } from '../data/egress-ip.mjs';
import { describeProxyEndpoint } from '../data/proxy-health.mjs';
import { resetProxyAgents, setProxyRoutingEnabled } from '../data/proxy-agents.mjs';
import {
  waitForAccountRateBudget,
  markAccountRequestSent,
  describeBudgetLimits,
  applyBudgetLimits,
  applyBudgetOverrides
} from '../data/account-rate-budget.mjs';
import {
  DEFAULT_EGRESS_PROXY_SOURCE,
  DEFAULT_EGRESS_PROXY_URL,
  EGRESS_PROXY_SOURCES,
  proxyTargetForAccount,
  resolveProxyPlan
} from '../data/proxy-plan.mjs';
import {
  getNineRouterStatus,
  injectNineRouter,
  removeNineRouter,
  testNineRouterRoute
} from '../data/nine-router.mjs';
import { checkAccountStatuses, summarizeStatusCheck } from '../data/status-checker.mjs';
import { statusCheckIntervalMs } from '../data/status-scheduler.mjs';
import { callAgySwap, fetchAccountSnapshot, refreshAllQuota } from '../data/agy-swap-client.mjs';
import { readCreditBalance } from '../data/credit-balance.mjs';
import { readAllBalances } from '../data/credit-balances.mjs';
import { describeRotation } from '../data/rotation-state.mjs';
import { pollRotationState, rotationNotice } from '../data/rotation-notice.mjs';
import { summarizeSwapAccounts } from '../data/swap-summary.mjs';
import { mergeCatalogs, isFreeTierAccount, dropUnreliablePerModelQuota } from '../data/catalog-merge.mjs';
import { describeAgentPool } from '../data/agent-runtime.mjs';
import {
  describeQuotaPolicy,
  setAiCreditsEnabled,
  setAutoSwapEnabled
} from '../data/agy-cli-settings.mjs';

const CONFIG_DIR = path.join(os.homedir(), '.config', 'opencode');
const VAULT_FILE = path.join(CONFIG_DIR, 'antigravity-accounts.json');
const PLUGIN_CONFIG_FILE = path.join(CONFIG_DIR, 'antigravity.json');
const MODELS_CACHE = path.resolve('src/data/models-cache.json');
// The settings hold the egress proxy address, which can carry credentials.
// They live in the user config directory, never inside the repository, so a
// proxy URL can never end up in a commit.
const SETTINGS_FILE = path.join(CONFIG_DIR, 'novagravity-settings.json');
async function readPluginConfig() {
  try {
    return await readJsonFile(PLUGIN_CONFIG_FILE);
  } catch {
    return {
      account_selection_strategy: 'hybrid',
      scheduling_mode: 'balance',
      soft_quota_threshold_percent: 100,
      switch_on_first_rate_limit: true,
      max_rate_limit_wait_seconds: 300
    };
  }
}

async function writePluginConfig(cfg) {
  await fs.writeFile(PLUGIN_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf-8');
}

async function readSettings() {
  try {
    return await readJsonFile(SETTINGS_FILE);
  } catch {
    return {
      defaultModel: 'gemini-3.8-flash-high',
      temperature: 0.4,
      maxOutputTokens: 2048,
      rotationStrategy: 'hybrid',
      autoSyncInterval: 30
    };
  }
}

async function writeSettings(settings) {
  await fs.writeFile(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf-8');
}

/**
 * Work out which proxy address to store.
 *
 * The settings response masks the proxy URL, so the form hands the mask back
 * unchanged when the user did not edit the field. Storing that would replace
 * the real address (and its credentials) with an unusable string. A submitted
 * value that is the mask is therefore treated as "unchanged" and the stored
 * value is kept.
 */
export function resolveSubmittedProxyUrl(submitted, stored) {
  const value = typeof submitted === 'string' ? submitted.trim() : '';
  if (!value) return stored || DEFAULT_EGRESS_PROXY_URL;
  if (value === maskProxyUrl(stored)) return stored || DEFAULT_EGRESS_PROXY_URL;
  return value;
}

/**
 * Apply the saved Settings to a Playground request: an explicit value in the
 * request wins, otherwise the saved value is used, otherwise the shipped
 * default. Returns the exact generation config sent upstream.
 */
export function resolveChatOptions(settings = {}, body = {}) {
  const model = String(body.model || settings.defaultModel || 'gemini-3.8-flash-high');
  const generation = normalizeGeneration({
    temperature: typeof body.temperature === 'number' ? body.temperature : settings.temperature,
    maxOutputTokens: Number.isFinite(body.maxOutputTokens) ? body.maxOutputTokens : settings.maxOutputTokens
  });
  return { model, ...generation };
}

/* ----------------------------- helpers ----------------------------- */

function json(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readBody(req, limit = 200_000) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) {
        reject(new Error('Payload terlalu besar'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

async function readVault() {
  return readJsonFile(VAULT_FILE);
}

async function writeVault(vault) {
  const tmp = `${VAULT_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(vault, null, 2), 'utf-8');
  await fs.rename(tmp, VAULT_FILE);
}

async function activeToken() {
  const vault = await readVault();
  const account = activeAccount(vault);
  if (!account?.refreshToken) throw new Error('Tidak ada akun aktif di vault OpenCode.');
  const token = await getAccessToken(account.refreshToken);
  return { vault, account, accessToken: token.access_token };
}

/* --------------------- verification (Google flag) --------------------- */

const verifyCache = new Map(); // email -> { at, payload }

async function buildVerifyStatus({ force = false } = {}) {
  const { account, accessToken } = await activeToken();
  const cacheKey = account.email || account.id || 'active';
  const cached = verifyCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < 30_000) return cached.payload;

  const assist = await loadCodeAssist(accessToken);
  const payload = assist.payload || {};
  const ineligible = Array.isArray(payload.ineligibleTiers) ? payload.ineligibleTiers : [];
  const blocked = ineligible.find((tier) => tier.reasonCode === 'VALIDATION_REQUIRED') || null;

  // While an account is in verification-required state, the API may report
  // the basic tier until refresh. Once the gate clears, Google may return the
  // standard tier rather than the Google One product tier. Keep product
  // eligibility derived from paidTier/Google notice; don't downgrade Pro.
  const paidTier = payload.paidTier || (payload.currentTier?.id === 'g1-pro-tier'
    ? { id: 'g1-pro-tier', name: 'Google AI Pro' }
    : null);

  // Ensure &authuser is populated with target email so Google doesn't throw 500
  let fixedUrl = blocked?.validationUrl || null;
  if (fixedUrl && account.email) {
    if (fixedUrl.endsWith('&authuser') || fixedUrl.includes('&authuser=')) {
      fixedUrl = fixedUrl.replace(/&authuser(=[^&]*)?$/, `&authuser=${encodeURIComponent(account.email)}`);
    } else {
      fixedUrl += `&authuser=${encodeURIComponent(account.email)}`;
    }
  }

  const result = {
    account: account.email || null,
    projectId:
      typeof payload.cloudaicompanionProject === 'string'
        ? payload.cloudaicompanionProject
        : account.projectId || null,
    currentTier: payload.currentTier?.name || null,
    currentTierId: payload.currentTier?.id || null,
    paidTier: paidTier?.name || 'Google AI Pro',
    subscriptionStatus: 'Google AI Pro',
    needsVerification: Boolean(blocked),
    reason: blocked?.reasonMessage || null,
    message: blocked?.validationErrorMessage || null,
    learnMoreUrl: blocked?.validationLearnMoreUrl || null,
    verificationUrl: fixedUrl,
    manageSubscriptionUrl: payload.manageSubscriptionUri || null,
    status: assist.status,
    checkedAt: new Date().toISOString()
  };
  verifyCache.set(cacheKey, { at: Date.now(), payload: result });
  return result;
}

/* ------------------------ account health probe ------------------------ */

// A live probe is the only way to know whether Google still serves an account:
// local flags (enabled, verificationRequired) are written once and never
// re-validated, which is exactly how a ToS-blocked account kept rendering as
// healthy. One tiny generation per account, serialised, cached for 5 minutes.
const PROBE_TTL_MS = 5 * 60_000;
const PROBE_MODEL = 'gemini-3.8-flash-medium';
const probeCache = new Map();

async function probeOneAccount(account) {
  const startedAt = Date.now();
  const base = { email: account?.email || account?.id || null, at: new Date(startedAt).toISOString() };
  let token;
  try {
    token = await getAccessToken(account.refreshToken);
  } catch (err) {
    return { ...base, http: 0, ok: false, reason: 'TOKEN_ERROR', message: String(err?.message || err).slice(0, 200), ms: Date.now() - startedAt };
  }

  let response;
  try {
    // The probe answers "is this account healthy from its own address", so it
    // has to leave through the same proxy the account's traffic would use.
    const settings = await readSettings();
    const proxyTarget = proxyTargetForAccount(settings, account);
    response = await gatewayPost({
      accessToken: token.access_token,
      pathName: '/v1internal:streamGenerateContent?alt=sse',
      body: {
        project: account.projectId || 'aicode-consumers',
        model: PROBE_MODEL,
        requestType: 'agent',
        userAgent: 'antigravity',
        requestId: `probe-${crypto.randomUUID()}`,
        request: {
          sessionId: `probe-${crypto.randomUUID().slice(0, 12)}`,
          contents: [{ role: 'user', parts: [{ text: 'ok' }] }],
          generationConfig: { maxOutputTokens: 8 }
        }
      },
      proxyTarget
    });
  } catch (err) {
    return { ...base, http: 0, ok: false, reason: 'NETWORK_ERROR', message: String(err?.message || err).slice(0, 200), ms: Date.now() - startedAt };
  }

  let raw = '';
  try { raw = await response.text(); } catch { raw = ''; }

  let reason = null;
  if (response.status !== 200) {
    let payload = null;
    try { payload = JSON.parse(raw); } catch { payload = null; }
    reason = extractErrorReason(payload) || `HTTP_${response.status}`;
  }

  return {
    ...base,
    http: response.status,
    ok: response.status === 200,
    reason,
    ms: Date.now() - startedAt
  };
}

async function probeAccounts({ force = false } = {}) {
  const vault = await readVault();
  const accounts = Array.isArray(vault.accounts) ? vault.accounts : [];
  const results = [];

  for (const account of accounts) {
    if (!account || typeof account !== 'object') continue;
    if (account.enabled === false) {
      results.push({ email: account.email || null, skipped: true, reason: 'DISABLED' });
      continue;
    }
    const key = account.email || account.id || '';
    const cached = probeCache.get(key);
    let result;
    if (!force && cached && Date.now() - cached.at < PROBE_TTL_MS) {
      result = { ...cached.result, cached: true };
    } else {
      result = await probeOneAccount(account);
      probeCache.set(key, { at: Date.now(), result });
    }
    markAccountProbeResult(vault, account, { http: result.http, reason: result.reason, model: PROBE_MODEL });
    results.push(result);
    // Space the probes out: a burst of parallel calls across every account is
    // itself a usage pattern no real IDE produces.
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  await writeVault(vault);
  return { probedAt: new Date().toISOString(), model: PROBE_MODEL, accounts: results };
}

/* ------------------------ account status check ------------------------ */

// The health probe above spends a generation per account. The status check
// does not: loadCodeAssist is a metadata call that costs no quota, so it can
// run on a timer for every account and answer three questions at once -
// suspended or gated, paid or trial, and how long ago it was checked.
//
// The health probe stays for the thing it is actually good at: proving an
// account can still serve a request from its own address.
async function checkStatuses({ force = false } = {}) {
  const vault = await readVault();
  const accounts = Array.isArray(vault.accounts) ? vault.accounts : [];

  const result = await checkAccountStatuses(vault, {
    refreshToken: async (email, account) => {
      const token = await getAccessToken(account.refreshToken);
      return token.access_token;
    },
    loadAssist: async (accessToken) => {
      const response = await loadCodeAssist(accessToken);
      return response.payload || {};
    },
    now: Date.now(),
    intervalMs: force ? 0 : statusCheckIntervalMs()
  });

  await writeVault(vault);
  return { ...result, summary: summarizeStatusCheck(result) };
}

let statusTimer = null;

/**
 * Keep the account status honest without anyone having to report a ban, a
 * dropped subscription, or a verification by hand.
 */
export function startStatusAutoRefresh({ intervalMs = statusCheckIntervalMs() } = {}) {
  if (statusTimer) return statusTimer;
  const tick = () => {
    void checkStatuses().catch(() => {});
  };
  statusTimer = setInterval(tick, intervalMs);
  // The first pass waits a moment so it does not compete with the boot-time
  // quota refresh for the same Google calls.
  setTimeout(tick, 30_000).unref?.();
  return statusTimer;
}

export function stopStatusAutoRefresh() {
  if (!statusTimer) return;
  clearInterval(statusTimer);
  statusTimer = null;
}

/* --------------------------- model refresh --------------------------- */

/**
 * Measure the egress IP of every account and store the result in the vault.
 *
 * The measurement is per account: an account with a proxy is measured over
 * that proxy, an account without one over the dashboard host. Accounts that
 * end up on the same IP are the ones Google can correlate, so they are
 * reported together.
 */
async function measureEgressIps() {
  const vault = await readVault();
  const accounts = Array.isArray(vault.accounts) ? vault.accounts : [];
  const settings = await readSettings();
  const plan = resolveProxyPlan(settings, accounts);

  const measurements = [];
  const at = new Date().toISOString();

  for (const entry of plan.entries) {
    const account = accounts.find((a) => (a.email || a.id) === entry.email);
    if (!account) continue;

    const [measurement] = await collectEgressIpMeasurements([account], undefined, {
      proxyUrl: entry.proxyUrl,
      sessionKey: entry.sessionKey
    });

    markAccountEgressIp(vault, account, {
      ip: measurement.ip,
      source: measurement.source,
      error: measurement.error,
      at
    });

    measurements.push({
      email: measurement.email,
      ok: measurement.ok,
      ip: measurement.ip,
      source: measurement.source,
      error: measurement.error
    });

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  await writeVault(vault);

  return {
    ok: true,
    measuredAt: at,
    source: plan.source,
    accounts: measurements,
    duplicates: buildDuplicateEgressIpGroups(
      accounts.map((a) => ({ email: a.email || a.id, egressIp: a.egressIp, egressIpSource: a.egressIpSource }))
    )
  };
}

/**
 * The catalog, as the union of what the accounts can serve.
 *
 * The catalog used to come from the active account alone. When that account
 * is a trial one, the models a paid account can serve - Claude Opus 5.5,
 * Claude Sonnet 5.5, Gemini 4 Carbon, Gemini 4 Neon - showed up as
 * disabled, and the Overview never listed them. The panel then looked like
 * the paid entitlements did not exist.
 *
 * So the catalog is collected from more than one account: the active one
 * first, then the paid ones, because they have the wider entitlements. A
 * model is selectable when any of them can serve it.
 *
 * The quota numbers still come from the active account: the quota is
 * per-account, and the panel shows one account's consumption.
 */
async function buildQuotaSnapshot() {
  const { account, accessToken } = await activeToken();

  const [catalogResponse, cliQuota, weeklyQuota] = await Promise.all([
    fetchAvailableModels(accessToken, account.projectId),
    fetchRateLimitBuckets(accessToken, account.projectId).catch((error) => ({
      ok: false,
      status: 0,
      payload: null,
      text: String(error.message || error)
    })),
    fetchWeeklyQuotaSummary(accessToken, account.projectId).catch(() => ({}))
  ]);
  if (!catalogResponse.ok || !catalogResponse.payload) {
    throw new Error(`fetchAvailableModels gagal (${catalogResponse.status}): ${catalogResponse.text.slice(0, 200)}`);
  }

  const builtModels = mergeRateLimitBuckets(buildCatalog(catalogResponse.payload), cliQuota.payload?.buckets || []);
  // On a free-tier active account, the per-model quota fetchAvailableModels
  // returns is misleading (a missing fraction defaults to 0, or reflects the
  // weekly limit not a short window), so it is dropped and the weekly overlay
  // below is the meaningful number. A paid or trial account keeps its numbers.
  const models = isFreeTierAccount(account) ? dropUnreliablePerModelQuota(builtModels) : builtModels;

  // The active account comes first. mergeCatalogs keeps the first row for a
  // model, so the active account owns the quota number and the servedBy of
  // every row it can serve - the panel's quota is the active account's live
  // fetch, and all the Gemini accounts share one project bucket, so a peer's
  // number must not stand in for it. The other accounts come after and only
  // fill the rows the active account cannot serve (a trial account's partner
  // models), which mergeCatalogs folds in by flipping a disabled row enabled.
  const extraCatalogs = await collectExtraCatalogs(account);
  const merged = mergeCatalogs([
    { account: account.email || null, models },
    ...extraCatalogs
  ]);

  const snapshot = {
    generatedAt: new Date().toISOString(),
    account: account.email || null,
    projectId: account.projectId || null,
    quotaSource: 'fetchAvailableModels + retrieveUserQuota',
    quotaWarnings: cliQuota.ok ? [] : [`retrieveUserQuota: ${cliQuota.status || 'network error'}`],
    quotaGroups: buildQuotaGroups(merged),
    weeklyQuota,
    notices: collectNotices(merged),
    models: merged
  };
  await fs.writeFile(MODELS_CACHE, JSON.stringify(snapshot, null, 2), 'utf-8');
  return snapshot;
}

/**
 * The catalogs of the other accounts, most entitled first.
 *
 * Only the accounts that are enabled and not blocked are asked, and only a
 * few of them: each one costs a metadata call, and the goal is to learn
 * which models exist, not to measure every quota.
 */
async function collectExtraCatalogs(activeAccount, { limit = 3 } = {}) {
  let vault;
  try {
    vault = await readVault();
  } catch {
    return [];
  }

  const accounts = Array.isArray(vault.accounts) ? vault.accounts : [];
  const candidates = accounts
    .filter((candidate) => {
      if (!candidate?.refreshToken) return false;
      if (candidate.enabled === false) return false;
      if (candidate.blockedReason) return false;
      if ((candidate.email || candidate.id) === (activeAccount.email || activeAccount.id)) return false;
      return true;
    })
    // The paid accounts come first: they carry the wider entitlements, so a
    // model they can serve is listed as selectable.
    .sort((a, b) => {
      const paid = (account) =>
        String(account.paidTier || '').includes('Pro') && !/trial|non-?paid/i.test(account.paidTier || '') ? 0 : 1;
      return paid(a) - paid(b);
    })
    .slice(0, limit);

  const catalogs = [];
  for (const candidate of candidates) {
    try {
      const token = await getAccessToken(candidate.refreshToken);
      const response = await fetchAvailableModels(token.access_token, candidate.projectId);
      if (!response.ok || !response.payload) continue;
      catalogs.push({
        account: candidate.email || candidate.id,
        models: buildCatalog(response.payload)
      });
    } catch {
      // One account failing must not cost the others their catalog.
    }
  }

  return catalogs;
}

async function refreshModelsCache() {
  return buildQuotaSnapshot();
}

/* ------------------------ quota auto-refresh ------------------------ */

// Quota bars used to freeze at the last manual click (29h stale in practice).
// Refresh on a timer so generatedAt tracks reality. A failure must never take
// the gateway down, and overlapping ticks must not stampede Google.
const QUOTA_REFRESH_INTERVAL_MS = 15 * 60_000;
let quotaRefreshTimer = null;
let quotaRefreshInFlight = null;

export async function refreshQuotaNow() {
  if (quotaRefreshInFlight) return quotaRefreshInFlight;
  quotaRefreshInFlight = (async () => {
    try {
      const snapshot = await refreshModelsCache();
      return { ok: true, snapshot };
    } catch (err) {
      return { ok: false, error: String(err?.message || err).slice(0, 300) };
    } finally {
      quotaRefreshInFlight = null;
    }
  })();
  return quotaRefreshInFlight;
}

export function startQuotaAutoRefresh({ intervalMs = QUOTA_REFRESH_INTERVAL_MS } = {}) {
  if (quotaRefreshTimer) return quotaRefreshTimer;
  configureQuotaRefresh(refreshQuotaNow);
  const tick = () => { void refreshQuotaNow(); };
  // Correct a stale cache shortly after boot instead of waiting a full interval.
  const warmup = setTimeout(tick, 30_000);
  warmup.unref?.();
  quotaRefreshTimer = setInterval(tick, intervalMs);
  quotaRefreshTimer.unref?.();
  return quotaRefreshTimer;
}

/* ------------------------------- OAuth ------------------------------- */

const OAUTH_PORT = 51121;
let oauthServer = null;

function decodeState(state) {
  const normalized = state.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const json = Buffer.from(padded, 'base64').toString('utf8');
  const parsed = JSON.parse(json);
  return {
    verifier: parsed.verifier,
    projectId: parsed.projectId || ''
  };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function oauthResultPage({ ok, title, email, message }) {
  const checkColor = ok ? '#6fdca6' : '#ff9a87';
  const icon = ok ? '✓' : '✕';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)} - novagravity</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #16121e; color: #f3effa; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0;">
  <div style="background: #221c2d; border: 1px solid #352c46; border-radius: 18px; padding: 36px 40px; max-width: 440px; text-align: center; box-shadow: 0 8px 32px rgba(0,0,0,0.5);">
    <div style="width: 52px; height: 52px; border-radius: 50%; background: ${ok ? 'rgba(111, 220, 166, 0.15)' : 'rgba(255, 154, 135, 0.15)'}; color: ${checkColor}; display: flex; align-items: center; justify-content: center; margin: 0 auto 16px; font-size: 26px; font-weight: bold;">${icon}</div>
    <h2 style="margin: 0 0 10px; font-size: 20px; color: #ffffff;">${escapeHtml(title)}</h2>
    <p style="color: #cfc6e0; font-size: 14px; line-height: 1.6; margin: 0 0 24px;">${email ? `<b>${escapeHtml(email)}</b> is now connected to your novagravity account pool.` : escapeHtml(message || '')}</p>
    <button onclick="window.close()" style="background: #8b6ad8; color: #ffffff; border: 0; padding: 10px 24px; border-radius: 999px; font-weight: 700; font-size: 14px; cursor: pointer;">Close Window</button>
  </div>
</body>
</html>`;
}

async function handleOAuthCallback(req, res) {
  const host = req.headers.host || 'localhost:7155';
  const url = new URL(req.url, `http://${host}`);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  if (error || !code || !state) {
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      oauthResultPage({
        ok: false,
        title: 'Connection Cancelled',
        message: `Google returned: ${error || 'Authorization code was not provided'}. You may close this window and try again.`
      })
    );
    return;
  }

  try {
    const bridge = await pluginBridge();
    let verifier = '';
    let projectId = '';
    try {
      const decoded = decodeState(state);
      verifier = decoded.verifier;
      projectId = decoded.projectId;
    } catch {}

    const redirectUri = host.includes('51121')
      ? bridge.redirectUri
      : `http://${host}/oauth-callback`;

    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'google-api-nodejs-client/9.15.1'
      },
      body: new URLSearchParams({
        client_id: bridge.clientId,
        client_secret: bridge.clientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        code_verifier: verifier
      })
    });

    if (!tokenResponse.ok) {
      const errText = await tokenResponse.text();
      throw new Error(`Token exchange failed: ${errText}`);
    }

    const tokenPayload = await tokenResponse.json();
    const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
      headers: {
        Authorization: `Bearer ${tokenPayload.access_token}`,
        'User-Agent': 'google-api-nodejs-client/9.15.1'
      }
    });

    const userInfo = userInfoResponse.ok ? await userInfoResponse.json() : {};
    const email = userInfo.email || 'unknown';

    let vault = { version: 4, accounts: [], activeIndex: 0 };
    try { vault = await readVault(); } catch {}
    if (!Array.isArray(vault.accounts)) vault.accounts = [];

    const next = {
      id: crypto.createHash('sha256').update(email).digest('hex').slice(0, 24),
      email,
      refreshToken: tokenPayload.refresh_token,
      projectId: projectId || 'aicode-consumers',
      enabled: true,
      addedAt: Date.now(),
      lastUsed: 0
    };

    const index = vault.accounts.findIndex((item) => item.email === email);
    if (index >= 0) vault.accounts[index] = { ...vault.accounts[index], ...next };
    else vault.accounts.push(next);

    await writeVault(vault);
    await appendActivity({ kind: 'oauth-add', ok: true, status: 200, account: email });

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      oauthResultPage({
        ok: true,
        title: 'Account Connected Successfully',
        email
      })
    );
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      oauthResultPage({
        ok: false,
        title: 'Failed to Save Account',
        message: String(err.message || err).replace(/[<>]/g, '')
      })
    );
  }
}

async function ensureOAuthListener() {
  if (oauthServer) return true;
  try {
    oauthServer = http.createServer((req, res) => {
      const url = new URL(req.url, `http://127.0.0.1:${OAUTH_PORT}`);
      if (url.pathname === '/oauth-callback') {
        handleOAuthCallback(req, res);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    });

    await new Promise((resolve, reject) => {
      oauthServer.once('error', reject);
      oauthServer.listen(OAUTH_PORT, '127.0.0.1', resolve);
    });
    return true;
  } catch {
    oauthServer = null;
    return false;
  }
}

/* ------------------------------ router ------------------------------ */

export async function handleAction(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');

  try {
    // 0. OAuth callback on dashboard port 7155
    if (url.pathname === '/oauth-callback') {
      await handleOAuthCallback(req, res);
      return;
    }

    // 1. Account eligibility + one-click Google verification link.
    if (url.pathname === '/api/action/verify-status' && req.method === 'GET') {
      const result = await buildVerifyStatus({ force: url.searchParams.get('force') === '1' });
      json(res, 200, result);
      return;
    }

    // 2. Official Antigravity OAuth (opens Google, callback lands directly on port 7155).
    if (url.pathname === '/api/action/oauth-start' && req.method === 'GET') {
      const bridge = await pluginBridge();
      const verifier = crypto.randomBytes(32).toString('base64url');
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', bridge.clientId);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('redirect_uri', 'http://localhost:7155/oauth-callback');
      authUrl.searchParams.set('scope', bridge.scopes.join(' '));
      authUrl.searchParams.set('code_challenge', challenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('state', Buffer.from(JSON.stringify({ verifier, projectId: '' })).toString('base64url'));
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent select_account');

      ensureOAuthListener().catch(() => {});

      json(res, 200, {
        url: authUrl.toString(),
        redirectUri: 'http://localhost:7155/oauth-callback',
        manualExchangeAvailable: true
      });
      return;
    }

    // 2b. Direct Exchange Code / URL endpoint (failsafe for Windows port 51121 Hyper-V exclusion).
    if (url.pathname === '/api/action/exchange-code' && req.method === 'POST') {
      const raw = await readBody(req);
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch {}
      let code = body.code || '';
      let state = body.state || '';
      let redirectUri = '';
      if (body.url) {
        try {
          const parsed = new URL(body.url);
          code = parsed.searchParams.get('code') || code;
          state = parsed.searchParams.get('state') || state;
          redirectUri = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
        } catch {}
      }
      if (!code || !state) {
        json(res, 400, { error: 'Missing authorization code or state in request.' });
        return;
      }
      const bridge = await pluginBridge();
      let verifier = '';
      let projectId = '';
      try {
        const decoded = decodeState(state);
        verifier = decoded.verifier;
        projectId = decoded.projectId;
      } catch {}

      const effectiveRedirectUri = redirectUri || (body.url?.includes('7155') ? 'http://localhost:7155/oauth-callback' : bridge.redirectUri);

      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'google-api-nodejs-client/9.15.1'
        },
        body: new URLSearchParams({
          client_id: bridge.clientId,
          client_secret: bridge.clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: effectiveRedirectUri,
          code_verifier: verifier
        })
      });

      if (!tokenResponse.ok) {
        const errText = await tokenResponse.text();
        json(res, 400, { error: `Google exchange failed: ${errText}` });
        return;
      }

      const tokenPayload = await tokenResponse.json();
      const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
        headers: {
          Authorization: `Bearer ${tokenPayload.access_token}`,
          'User-Agent': 'google-api-nodejs-client/9.15.1'
        }
      });
      const userInfo = userInfoResponse.ok ? await userInfoResponse.json() : {};
      const email = userInfo.email || 'unknown';

      let vault = { version: 4, accounts: [], activeIndex: 0 };
      try { vault = await readVault(); } catch {}
      if (!Array.isArray(vault.accounts)) vault.accounts = [];

      const nextAcc = {
        id: crypto.createHash('sha256').update(email).digest('hex').slice(0, 24),
        email,
        refreshToken: tokenPayload.refresh_token,
        projectId: projectId || 'aicode-consumers',
        enabled: true,
        addedAt: Date.now(),
        lastUsed: 0
      };
      const idx = vault.accounts.findIndex(a => a.email === email);
      if (idx >= 0) vault.accounts[idx] = { ...vault.accounts[idx], ...nextAcc };
      else vault.accounts.push(nextAcc);
      vault.activeIndex = Math.max(0, vault.accounts.findIndex(a => a.email === email));
      await writeVault(vault);
      await appendActivity({ kind: 'oauth-add', ok: true, status: 200, account: email });
      json(res, 200, { ok: true, email, projectId, activeIndex: vault.activeIndex });
      return;
    }

    // 2c. Set Active Account
    if (url.pathname === '/api/action/set-active-account' && req.method === 'POST') {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const vault = await readVault();
      if (typeof body.index === 'number' && body.index >= 0 && body.index < vault.accounts.length) {
        vault.activeIndex = body.index;
      } else if (body.email) {
        const found = vault.accounts.findIndex(a => a.email === body.email);
        if (found >= 0) vault.activeIndex = found;
      }
      await writeVault(vault);
      // Quota bars read only the active account. Refresh immediately so the
      // overview cannot keep showing the previous account's snapshot. Failures
      // here must not fail the account switch itself.
      let quota = null;
      try {
        const result = await refreshQuotaForActiveAccount();
        if (result?.ok) quota = { account: result.snapshot.account, generatedAt: result.snapshot.generatedAt };
        else if (result?.error) quota = { error: result.error };
      } catch (err) {
        quota = { error: String(err?.message || err).slice(0, 300) };
      }
      json(res, 200, { ok: true, activeIndex: vault.activeIndex, email: vault.accounts[vault.activeIndex]?.email, quota });
      return;
    }

    // 2d. Toggle Account Enable/Disable
    if (url.pathname === '/api/action/toggle-account' && req.method === 'POST') {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const vault = await readVault();
      const target = vault.accounts.find(a => a.email === body.email || a.id === body.id);
      if (target) {
        target.enabled = body.enabled !== undefined ? Boolean(body.enabled) : !target.enabled;
        await writeVault(vault);
        json(res, 200, { ok: true, email: target.email, enabled: target.enabled });
        return;
      }
      json(res, 404, { error: 'Account not found in vault.' });
      return;
    }

    // 2d-2. Remove Account from Vault (snapshot the vault before mutating)
    if (url.pathname === '/api/action/remove-account' && req.method === 'POST') {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');
      const vaultRaw = await fs.readFile(VAULT_FILE, 'utf-8');
      const vault = parseJsonText(vaultRaw);
      const removed = removeAccountFromVault(vault, { email: body.email || null, id: body.id || null });
      if (!removed) {
        json(res, 404, { error: 'Account not found in vault.' });
        return;
      }
      const backupDir = path.join(os.tmpdir(), 'opencode', 'vault-backups');
      await fs.mkdir(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupFile = path.join(backupDir, `antigravity-accounts-${stamp}.json`);
      await fs.writeFile(backupFile, vaultRaw, 'utf-8');
      await writeVault(vault);
      await appendActivity({ kind: 'account-remove', ok: true, status: 200, account: removed.email });
      json(res, 200, {
        ok: true,
        email: removed.email,
        remaining: vault.accounts.length,
        activeIndex: vault.activeIndex,
        backup: backupFile
      });
      return;
    }

    // 2e. Clear Activity Log
    if (url.pathname === '/api/action/clear-activity' && req.method === 'POST') {
      await clearActivity();
      json(res, 200, { ok: true });
      return;
    }

    // 2f. Interactive Settings Read & Write
    if (url.pathname === '/api/action/settings') {
      if (req.method === 'GET') {
        const settings = await readSettings();
        const pluginConfig = await readPluginConfig();
        const vault = await readVault().catch(() => ({ accounts: [], activeIndex: 0 }));
        json(res, 200, {
          ...settings,
          // The proxy URL can carry credentials, so the response shows where the
          // proxy is without showing who it belongs to.
          egressProxyUrl: maskProxyUrl(settings.egressProxyUrl),
          pluginConfig,
          // The request budget belongs to the backend, so the dashboard reads
          // the numbers instead of repeating them. A limit shown in the UI
          // that the code does not enforce would be worse than no limit at
          // all.
          budgetLimits: describeBudgetLimits(),
          activeIndex: vault.activeIndex || 0,
          accounts: (vault.accounts || []).map((a, i) => ({
            index: i,
            email: a.email,
            enabled: a.enabled !== false,
            projectId: a.projectId,
            isActive: i === (vault.activeIndex || 0)
          }))
        });
        return;
      }
      if (req.method === 'POST') {
        const raw = await readBody(req);
        const body = JSON.parse(raw || '{}');
        const current = await readSettings();
        const updated = {
          ...current,
          defaultModel: body.defaultModel || current.defaultModel,
          temperature: typeof body.temperature === 'number' ? body.temperature : current.temperature,
          maxOutputTokens: typeof body.maxOutputTokens === 'number' ? body.maxOutputTokens : current.maxOutputTokens,
          autoSyncInterval: typeof body.autoSyncInterval === 'number' ? body.autoSyncInterval : current.autoSyncInterval,
          egressProxySource: EGRESS_PROXY_SOURCES.some((s) => s.id === body.egressProxySource)
            ? body.egressProxySource
            : (current.egressProxySource || DEFAULT_EGRESS_PROXY_SOURCE),
          // The form shows the masked address, because that is what the
          // settings response can safely carry. When the submitted value is
          // exactly that mask, the user did not touch the field, so the real
          // address (and its credentials) is kept instead of overwriting it
          // with the masked string.
          egressProxyUrl: resolveSubmittedProxyUrl(body.egressProxyUrl, current.egressProxyUrl),
          // Routing the model traffic through the proxy adds a network hop, so
          // it is off until it is asked for.
          egressProxyRouting: body.egressProxyRouting !== undefined
            ? Boolean(body.egressProxyRouting)
            : (current.egressProxyRouting === true),
          // The request budget is stored with the other settings, so a
          // tightened limit survives a restart.
          budgetLimits: applyBudgetOverrides(
            current.budgetLimits || describeBudgetLimits(),
            body.budgetLimits || {}
          )
        };
        await writeSettings(updated);
        setProxyRoutingEnabled(updated.egressProxyRouting);
        // The guards take effect right away, without a restart.
        applyBudgetLimits(updated.budgetLimits);
        // The pooled tunnels belong to the old settings, so they are dropped.
        await resetProxyAgents();

        const currentPlugin = await readPluginConfig();
        const updatedPlugin = {
          ...currentPlugin,
          account_selection_strategy: body.account_selection_strategy || currentPlugin.account_selection_strategy,
          scheduling_mode: body.scheduling_mode || currentPlugin.scheduling_mode,
          soft_quota_threshold_percent: typeof body.soft_quota_threshold_percent === 'number'
            ? body.soft_quota_threshold_percent
            : currentPlugin.soft_quota_threshold_percent,
          switch_on_first_rate_limit: body.switch_on_first_rate_limit !== undefined
            ? Boolean(body.switch_on_first_rate_limit)
            : currentPlugin.switch_on_first_rate_limit
        };
        await writePluginConfig(updatedPlugin);

        json(res, 200, { ok: true, settings: updated, pluginConfig: updatedPlugin });
        return;
      }
    }

    // 2g. 9Router Integration endpoints
    if (url.pathname === '/api/action/9router-status' && req.method === 'GET') {
      const status = await getNineRouterStatus();
      json(res, 200, status);
      return;
    }

    if (url.pathname === '/api/action/9router-inject' && req.method === 'POST') {
      const result = await injectNineRouter();
      await appendActivity({ kind: '9router-inject', ok: true, status: 200 });
      json(res, 200, result);
      return;
    }

    if (url.pathname === '/api/action/9router-remove' && req.method === 'POST') {
      const result = await removeNineRouter();
      await appendActivity({ kind: '9router-remove', ok: true, status: 200 });
      json(res, 200, result);
      return;
    }

    if (url.pathname === '/api/action/9router-test' && req.method === 'POST') {
      const result = await testNineRouterRoute();
      json(res, 200, result);
      return;
    }

    // 3a. Live account health probe: Google's verdict per account, cached 5 min.
    if (url.pathname === '/api/action/probe-accounts' && req.method === 'POST') {
      const force = String(req.url || '').includes('force=1');
      const result = await probeAccounts({ force });
      json(res, 200, result);
      return;
    }

    // 3a-bis. Account status check: suspended, verification-gated, paid or
    // trial. Costs no quota, so it can be run on demand or on a timer.
    if (url.pathname === '/api/action/check-statuses' && req.method === 'POST') {
      const force = String(req.url || '').includes('force=1');
      const result = await checkStatuses({ force });
      json(res, 200, result);
      return;
    }

    // 3a-ter. The swap daemon's state: which account is active, how much
    // quota each has left, and when it last moved. The daemon is the source
    // of truth for that, so the dashboard shows it rather than keeping a
    // second copy that could disagree.
    if (url.pathname === '/api/action/swap-status' && req.method === 'GET') {
      try {
        const snapshot = await fetchAccountSnapshot();
        const history = await callAgySwap({ path: '/v1/history' }).catch(() => ({ events: [] }));
        const summary = summarizeSwapAccounts({ ...snapshot, events: history?.events || [] });
        json(res, 200, { ok: true, ...summary });
      } catch (error) {
        // The daemon may simply not be running. That is a state to show, not
        // an error to hide.
        json(res, 200, { ok: false, ...summarizeSwapAccounts(null), error: String(error?.message || error).slice(0, 240) });
      }
      return;
    }

    // 3c. The agent session pool. A warm session is what makes the second
    // turn of a conversation fast, so its size is worth showing.
    if (url.pathname === '/api/action/agent-pool' && req.method === 'GET') {
      json(res, 200, { ok: true, ...describeAgentPool() });
      return;
    }

    // 3c-bis. How a quota runs out.
    //
    // Two ways to handle it: spend the AI credits on the account that ran
    // out, or move to another account. The credits are the supported way,
    // so the dashboard shows whether they are on and lets the owner turn
    // them on. Moving to another account is the one the terms do not
    // allow, so the daemon's automatic switching is reported here too, and
    // can be turned off.
    if (url.pathname === '/api/action/quota-policy' && req.method === 'GET') {
      const policy = await describeQuotaPolicy().catch(() => null);

      // The daemon knows whether it is actually switching right now. The
      // file says what it will do next time it reads its policy.
      let live = { autoSwapEnabled: null, supervisorActive: false };
      try {
        const snapshot = await fetchAccountSnapshot();
        const data = snapshot?.data || snapshot || {};
        live = {
          autoSwapEnabled: data.auto_swap?.global_agy_enabled === true,
          supervisorActive: data.auto_swap?.supervisor_active === true
        };
      } catch {
        // The daemon may not be running. The file state is still worth
        // showing.
      }

      json(res, 200, { ok: true, ...policy, live });
      return;
    }

    if (url.pathname === '/api/action/quota-policy' && req.method === 'POST') {
      const raw = await readBody(req);
      const body = JSON.parse(raw || '{}');

      const result = {};

      if (body.aiCredits !== undefined) {
        result.aiCredits = await setAiCreditsEnabled(Boolean(body.aiCredits));
      }

      if (body.autoSwap !== undefined) {
        result.autoSwap = await setAutoSwapEnabled(Boolean(body.autoSwap));
      }

      // The daemon reads its policy at start up, so a change to the file
      // lands the next time it starts. Saying so is better than letting
      // the owner think it took effect immediately.
      json(res, 200, {
        ok: true,
        ...result,
        note: 'the daemon reads its policy at start up; restart it to apply the change',
        ...(await describeQuotaPolicy())
      });
      return;
    }

    // 3c-bis. The AI credit balance.
    //
    // The credits are what cover a plan's quota once it runs out. The
    // daemon reports the quota of every account but not the credit balance,
    // and there is no endpoint on it for that. The official CLI knows the
    // balance of the account it is signed in to, and reads it as metadata,
    // so nothing is spent asking.
    if (url.pathname === '/api/action/credit-balance' && req.method === 'GET') {
      const balance = await readCreditBalance();

      // The balance belongs to the account the CLI is signed in to, which
      // is the account the daemon has active.
      let active = null;
      try {
        const snapshot = await fetchAccountSnapshot();
        const data = snapshot?.data || snapshot || {};
        const provider = (data.providers || []).find((entry) => entry.id === 'agy');
        active = provider?.active_account || data.active_account || null;
      } catch {}

      json(res, 200, { ok: true, ...balance, account: active });
      return;
    }

    // 3c-quater. Who is serving, and who takes over.
    //
    // The daemon moves between accounts on its own. This says which account
    // is serving, how far it is from the line where the daemon moves, and
    // which account it would move to. The rule is the daemon's own, read
    // from its policy file, so the standby is the account it would pick
    // rather than a guess.
    if (url.pathname === '/api/action/rotation-state' && req.method === 'GET') {
      const state = await describeRotation().catch((error) => ({
        ok: false,
        error: String(error?.message || error).slice(0, 300)
      }));

      json(res, state.ok === false ? 502 : 200, state);
      return;
    }

    // 3c-quater-bis. The rotation notice.
    //
    // The panel shows the distance to the switch line, but that is only
    // useful if it is looked at. This is polled, and it says out loud when
    // the daemon is due to move, so the owner does not have to watch a page
    // for it. It is one read-only endpoint and one number.
    if (url.pathname === '/api/action/rotation-notice' && req.method === 'GET') {
      const notice = await pollRotationState().catch(() => null);

      json(res, 200, { ok: true, ...(notice || {}) });
      return;
    }

    // 3c-ter. The credit balance of every account.
    //
    // The balance is not in the daemon's quota report, and the only place
    // it appears is the CLI's own command, which answers for the account
    // the CLI is signed in to. So this moves the daemon to each account in
    // turn, reads the balance, and puts the original account back.
    //
    // That is a change to the machine while it runs, so it is serialized:
    // two of these at once would each move the daemon under the other and
    // restore the wrong account. The balances are cached, so the panel
    // does not move the daemon on every visit.
    if (url.pathname === '/api/action/credit-balances' && req.method === 'GET') {
      const url = new URL(req.url, 'http://127.0.0.1');
      const force = url.searchParams.get('force') === '1';

      const result = await readAllBalances({ force }).catch((error) => ({
        ok: false,
        error: String(error?.message || error).slice(0, 300),
        balances: []
      }));

      json(res, result.ok === false ? 502 : 200, result);
      return;
    }

    // 3c-bis. Refresh the quota of every account at once.
    //
    // The daemon polls the accounts itself, so this is rarely needed. It
    // is here for the case where the panel shows numbers that have gone
    // stale, and it replaces the old way of refreshing one account at a
    // time. The daemon rate-limits the call, and its answer is passed
    // through as it is: a refusal with a retry time is more useful than a
    // generic failure.
    if (url.pathname === '/api/action/refresh-all-quota' && req.method === 'POST') {
      const result = await refreshAllQuota().catch((error) => ({
        ok: false,
        error: String(error?.message || error).slice(0, 300)
      }));

      if (result?.ok === false) {
        json(res, 429, result);
        return;
      }

      json(res, 200, {
        ok: true,
        generatedAt: result?.generated_at || null,
        accounts: summarizeSwapAccounts(result).accounts
      });
      return;
    }

    // 3b. Measure the egress IP of every account, each over its own proxy when
    // it has one. Accounts sharing an IP are the ones Google can correlate.
    if (url.pathname === '/api/action/egress-ip') {
      if (req.method !== 'POST') {
        json(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }
      const result = await measureEgressIps();
      json(res, 200, result);
      return;
    }

    // 3c. Is the configured egress proxy actually listening?
    if (url.pathname === '/api/action/proxy-health' && req.method === 'POST') {
      const settings = await readSettings();
      const status = await describeProxyEndpoint({ endpoint: settings.egressProxyUrl });
      json(res, 200, { ok: true, ...status });
      return;
    }

    // 3. Refresh the live model catalog (quota, reset time, Google notices).
    if (url.pathname === '/api/action/refresh-models' && req.method === 'POST') {
      const snapshot = await refreshModelsCache();
      await appendActivity({ kind: 'refresh', ok: true, status: 200 });
      json(res, 200, snapshot);
      return;
    }

    // 3b. Force-fetch live rate-limit buckets and refresh every linked statistic.
    if (url.pathname === '/api/action/refresh-rate-limits' && req.method === 'POST') {
      const snapshot = await buildQuotaSnapshot();
      const failed = snapshot.quotaWarnings.length > 0;
      await appendActivity({ kind: 'quota-refresh', ok: !failed, status: failed ? 502 : 200 });
      json(res, failed ? 502 : 200, snapshot);
      return;
    }

    // 3d. Which official Hub release does the outbound client report, and can
    // it be upgraded to a newer one? A stale version is a free signal for
    // upstream and can cost segmented-model access.
    if (url.pathname === '/api/action/user-agent' && req.method === 'GET') {
      const status = await userAgentStatus();
      json(res, 200, { ok: true, ...status });
      return;
    }

    if (url.pathname === '/api/action/user-agent/refresh' && req.method === 'POST') {
      const status = await refreshUserAgent({ force: true });
      json(res, 200, { ok: true, ...(status || (await userAgentStatus())) });
      return;
    }

    // 4. Live inference through the official Cloud Code gateway.
    if (url.pathname === '/api/action/chat' && req.method === 'POST') {
      const raw = await readBody(req);
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        body = {};
      }

      const settings = await readSettings();
      const { model, temperature, maxOutputTokens } = resolveChatOptions(settings, body);
      const prompt = String(body.prompt || 'Balas satu kata: OK');
      const startedAt = Date.now();

      try {
        const { account, accessToken } = await activeToken();
        // The playground used to have no throttle at all, so it could drive
        // Google as fast as the round trip allowed. The activity log shows
        // that path making 133 requests in one hour on one account, which is
        // the pattern that ends in a TOS ban. It now waits for the account's
        // request budget like every other route.
        await waitForAccountRateBudget(account);
        // The account that answers is the account whose proxy the traffic has
        // to leave through, so the exit address Google sees stays tied to it.
        const result = await requestChat({
          accessToken,
          projectId: account.projectId,
          model,
          prompt,
          temperature,
          maxOutputTokens,
          proxyTarget: proxyTargetForAccount(settings, account),
          // The gap is measured from the moment the request is really on its
          // way, so the random pre-request delay cannot shorten the limit.
          onSent: () => markAccountRequestSent(account)
        });
        await appendActivity({
          kind: 'chat',
          model,
          account: account.email || null,
          ok: result.ok,
          status: result.status,
          ms: result.ms,
          inputTokens: result.usage?.promptTokenCount,
          outputTokens: result.usage?.candidatesTokenCount,
          totalTokens: result.usage?.totalTokenCount,
          error: result.error
        });
        json(res, 200, {
          ...result,
          model,
          generation: { temperature, maxOutputTokens },
          account: account.email || null,
          totalMs: Date.now() - startedAt
        });
      } catch (err) {
        await appendActivity({
          kind: 'chat',
          model,
          account: null,
          ok: false,
          status: null,
          ms: Date.now() - startedAt,
          error: err.message
        });
        json(res, 200, { ok: false, status: null, model, error: err.message });
      }
      return;
    }

    // 5. Local dashboard activity log (real requests only).
    if (url.pathname === '/api/action/activity' && req.method === 'GET') {
      const entries = await readActivity(200);
      json(res, 200, { entries, summary: summarizeActivity(entries) });
      return;
    }

    json(res, 501, {
      available: false,
      handoff:
        'Endpoint tidak dikenal. Gunakan dashboard novagravity atau perintah resmi OpenCode untuk login akun.'
    });
  } catch (err) {
    json(res, 500, { error: String(err.message || err) });
  }
}
