import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  pluginBridge,
  getAccessToken,
  loadCodeAssist,
  fetchAvailableModels,
  fetchRateLimitBuckets,
  mergeRateLimitBuckets,
  buildCatalog,
  buildQuotaGroups,
  collectNotices,
  requestChat,
  activeAccount
} from '../data/antigravity.mjs';
import { appendActivity, readActivity, summarizeActivity, clearActivity } from '../data/activity.mjs';
import {
  getNineRouterStatus,
  injectNineRouter,
  removeNineRouter,
  testNineRouterRoute
} from '../data/nine-router.mjs';

const CONFIG_DIR = path.join(os.homedir(), '.config', 'opencode');
const VAULT_FILE = path.join(CONFIG_DIR, 'antigravity-accounts.json');
const PLUGIN_CONFIG_FILE = path.join(CONFIG_DIR, 'antigravity.json');
const MODELS_CACHE = path.resolve('src/data/models-cache.json');
const SETTINGS_FILE = path.resolve('src/data/settings.json');

async function readPluginConfig() {
  try {
    const raw = await fs.readFile(PLUGIN_CONFIG_FILE, 'utf-8');
    return JSON.parse(raw);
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
    const raw = await fs.readFile(SETTINGS_FILE, 'utf-8');
    return JSON.parse(raw);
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
  const raw = await fs.readFile(VAULT_FILE, 'utf-8');
  return JSON.parse(raw);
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

/* --------------------------- model refresh --------------------------- */

async function buildQuotaSnapshot() {
  const { account, accessToken } = await activeToken();
  const [catalogResponse, cliQuota] = await Promise.all([
    fetchAvailableModels(accessToken, account.projectId),
    fetchRateLimitBuckets(accessToken, account.projectId).catch((error) => ({
      ok: false,
      status: 0,
      payload: null,
      text: String(error.message || error)
    }))
  ]);
  if (!catalogResponse.ok || !catalogResponse.payload) {
    throw new Error(`fetchAvailableModels gagal (${catalogResponse.status}): ${catalogResponse.text.slice(0, 200)}`);
  }

  const models = mergeRateLimitBuckets(buildCatalog(catalogResponse.payload), cliQuota.payload?.buckets || []);
  const snapshot = {
    generatedAt: new Date().toISOString(),
    account: account.email || null,
    projectId: account.projectId || null,
    quotaSource: 'fetchAvailableModels + retrieveUserQuota',
    quotaWarnings: cliQuota.ok ? [] : [`retrieveUserQuota: ${cliQuota.status || 'network error'}`],
    quotaGroups: buildQuotaGroups(models),
    notices: collectNotices(models),
    models
  };
  await fs.writeFile(MODELS_CACHE, JSON.stringify(snapshot, null, 2), 'utf-8');
  return snapshot;
}

async function refreshModelsCache() {
  return buildQuotaSnapshot();
}

/* ------------------------------- OAuth ------------------------------- */

const OAUTH_PORT = 51121;
let oauthServer = null;

function oauthResultPage({ ok, title, body }) {
  const tone = ok ? '#8b6ad8' : '#ff9a87';
  return `<!DOCTYPE html>
<html lang="id"><head><meta charset="utf-8"><title>novagravity</title></head>
<body style="font-family:-apple-system,'Segoe UI',sans-serif;background:#16121e;color:#f3effa;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
  <div style="background:#221c2d;border:1px solid #2d253b;border-radius:16px;padding:32px;max-width:420px;text-align:center">
    <h2 style="margin:0 0 12px;color:${tone}">${title}</h2>
    <p style="color:#cfc6e0;font-size:14px;line-height:1.6;margin:0 0 18px">${body}</p>
    <button onclick="window.close()" style="background:#8b6ad8;color:#fff;border:0;padding:10px 20px;border-radius:999px;font-weight:600;cursor:pointer">tutup tab</button>
  </div>
</body></html>`;
}

async function handleOAuthCallback(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${OAUTH_PORT}`);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  if (error || !code || !state) {
    res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      oauthResultPage({
        ok: false,
        title: 'login dibatalkan',
        body: `Google mengembalikan: ${error || 'kode otorisasi tidak ada'}. Coba lagi dari dashboard.`
      })
    );
    return;
  }

  try {
    const bridge = await pluginBridge();
    const exchanged = await bridge.exchangeAntigravity(code, state);
    if (exchanged.type !== 'success') {
      throw new Error(exchanged.error || 'Pertukaran token gagal');
    }

    let vault = { version: 4, accounts: [], activeIndex: 0 };
    try {
      vault = await readVault();
    } catch {
      // vault will be created
    }
    if (!Array.isArray(vault.accounts)) vault.accounts = [];

    const email = exchanged.email || 'unknown';
    const refreshToken = String(exchanged.refresh || '').split('|')[0];
    const projectId = exchanged.projectId || '';

    const next = {
      id: crypto.createHash('sha256').update(email).digest('hex').slice(0, 24),
      email,
      refreshToken,
      projectId,
      enabled: true,
      addedAt: Date.now(),
      lastUsed: 0
    };

    const index = vault.accounts.findIndex((item) => item.email === email);
    if (index >= 0) vault.accounts[index] = { ...vault.accounts[index], ...next };
    else vault.accounts.push(next);

    vault.activeIndex = Math.max(
      0,
      vault.accounts.findIndex((item) => item.email === email)
    );
    await writeVault(vault);

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      oauthResultPage({
        ok: true,
        title: 'akun terhubung',
        body: `<b>${email}</b> sudah masuk ke pool novagravity. Tutup tab ini dan klik refresh di dashboard.`
      })
    );
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      oauthResultPage({
        ok: false,
        title: 'gagal menyimpan akun',
        body: String(err.message || err).replace(/[<>]/g, '')
      })
    );
  } finally {
    setTimeout(() => {
      oauthServer?.close();
      oauthServer = null;
    }, 3000);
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
    // 1. Account eligibility + one-click Google verification link.
    if (url.pathname === '/api/action/verify-status' && req.method === 'GET') {
      const result = await buildVerifyStatus({ force: url.searchParams.get('force') === '1' });
      json(res, 200, result);
      return;
    }

    // 2. Official Antigravity OAuth (opens Google, callback lands on 51121).
    if (url.pathname === '/api/action/oauth-start' && req.method === 'GET') {
      const bridge = await pluginBridge();
      const authorization = await bridge.authorizeAntigravity();
      const listening = await ensureOAuthListener();
      json(res, 200, {
        url: authorization.url,
        redirectUri: bridge.redirectUri,
        listening: listening ? `http://127.0.0.1:${OAUTH_PORT}/oauth-callback` : null,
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
      if (body.url) {
        try {
          const parsed = new URL(body.url);
          code = parsed.searchParams.get('code') || code;
          state = parsed.searchParams.get('state') || state;
        } catch {}
      }
      if (!code || !state) {
        json(res, 400, { error: 'Missing authorization code or state in request.' });
        return;
      }
      const bridge = await pluginBridge();
      const exchanged = await bridge.exchangeAntigravity(code, state);
      if (exchanged.type !== 'success') {
        json(res, 400, { error: exchanged.error || 'Token exchange failed with Google.' });
        return;
      }
      let vault = { version: 4, accounts: [], activeIndex: 0 };
      try { vault = await readVault(); } catch {}
      if (!Array.isArray(vault.accounts)) vault.accounts = [];
      const email = exchanged.email || 'unknown';
      const refreshToken = String(exchanged.refresh || '').split('|')[0];
      const projectId = exchanged.projectId || 'aicode-consumers';
      const nextAcc = {
        id: crypto.createHash('sha256').update(email).digest('hex').slice(0, 24),
        email,
        refreshToken,
        projectId,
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
      json(res, 200, { ok: true, activeIndex: vault.activeIndex, email: vault.accounts[vault.activeIndex]?.email });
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
          pluginConfig,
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
          autoSyncInterval: typeof body.autoSyncInterval === 'number' ? body.autoSyncInterval : current.autoSyncInterval
        };
        await writeSettings(updated);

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

    // 4. Live inference through the official Cloud Code gateway.
    if (url.pathname === '/api/action/chat' && req.method === 'POST') {
      const raw = await readBody(req);
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        body = {};
      }

      const model = String(body.model || 'gemini-3.8-flash-high');
      const prompt = String(body.prompt || 'Balas satu kata: OK');
      const startedAt = Date.now();

      try {
        const { account, accessToken } = await activeToken();
        const result = await requestChat({
          accessToken,
          projectId: account.projectId,
          model,
          prompt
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
