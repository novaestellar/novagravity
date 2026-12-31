import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  getAccessToken,
  gatewayPost,
  activeAccount,
  selectActiveAccount,
  markAccountRateLimited,
  markAccountVerificationRequired,
  markAccountProbeResult,
  extractErrorReason,
  extractVerificationUrl,
  recordAccountLatency,
  clearExpiredCooldowns,
  classify429,
  accountIdentity,
  fallbackAgentAccount
} from '../data/antigravity.mjs';
import { appendActivity } from '../data/activity.mjs';
import { readJsonFile } from '../data/json-io.mjs';
import { agentRequest, dropAgentSession, splitAgentPrompt } from '../data/agent-runtime.mjs';
import { cursorIsValid, deltaContents, nextCursor, textFingerprint } from '../data/agent-cursor.mjs';
import { agentDeltaToSseFrame, agentResultToSseFrames, agentUsageToSseFrame } from '../data/agent-wire.mjs';
import { selectTransport } from '../data/transport.mjs';
import { agentAccountPlan } from '../data/agent-rotation.mjs';
import { fetchAccountSnapshot, switchAccount } from '../data/agy-swap-client.mjs';
import { summarizeSwapAccounts } from '../data/swap-summary.mjs';
import { proxyTargetForAccount } from '../data/proxy-plan.mjs';
import { mcpServerUrl } from '../data/server-address.mjs';
import { resolveCallerCwd } from '../data/caller-cwd.mjs';
import { isDefiniteQuotaRefusal, isQuotaRefusal, looksLikeQuotaNotice, modelUsesPartnerQuota, moveToStandby, quotaResetAt, rememberQuotaRefusal, servingAccount, servingAccountExhausted } from '../data/quota-fallback.mjs';
import {
  accountSessionScope,
  newSessionScopeSalt,
  scopeSessionIdToAccount,
  sessionIdWithProject
} from '../data/session-scope.mjs';
import { RateGuard } from '../data/rate-guard.mjs';
import {
  accountRateGuard,
  createIsolatedRateGuard,
  markAccountRequestSent,
  poolRateGuard,
  waitForAccountRateBudget,
  waitForPoolBudget
} from '../data/account-rate-budget.mjs';
import { PoolRateGuard } from '../data/pool-rate-guard.mjs';
import { convertOpenAIChatRequest, convertGeminiResponse, parseGeminiStreamEvent, mapGeminiFinishReason } from './openai-conversion.mjs';

// One scope per account, per process. The salt is random on every start, so
// the scope is a per-process handle rather than a permanent identifier that
// follows the account across restarts.
const sessionScopeSalt = newSessionScopeSalt();
const sessionScopeCache = new Map();

function sessionScopeFor(account) {
  const identity = accountIdentity(account);
  if (!identity) return null;
  if (sessionScopeCache.has(identity)) return sessionScopeCache.get(identity);
  const scope = accountSessionScope(identity, sessionScopeSalt);
  sessionScopeCache.set(identity, scope);
  return scope;
}

// OpenAI-compatible clients abort an outbound fetch when response headers never
// arrive. This deployment's 9Router drops the connection after 20s ("fetch
// connect timeout (reset after 20s)"), so headers must be committed well before
// that or long thinking turns die with a 502 that is really a client timeout.
// This applies to streaming and non-streaming turns alike.
// Committing too early masks real 429/403/503 answers as HTTP 200 SSE streams,
// but waiting until 10s still leaves room for fast failures to arrive as real
// status codes, while keepalives cover the rest of the thinking window.
const DEFAULT_EARLY_HEADERS_MS = 10_000;
// A 5s gap leaves several heartbeats inside a 20s client timeout, including
// after the 15s fast-account header window.
const DEFAULT_KEEPALIVE_MS = 5_000;
// An account whose EWMA is below this answers quickly, so a silence longer than
// the normal window means it is about to return an error rather than a slow answer.
const DEFAULT_FAST_ACCOUNT_EWMA_MS = 3_000;
// How long a fast account may stay silent before the 200 is committed anyway.
// The 9Router client gives up at 20s, so this leaves 5s of headroom.
const DEFAULT_EARLY_HEADERS_FAST_MS = 15_000;
const MAX_ACCOUNT_ROTATIONS = 7;
// A quota refusal is retried a few accounts, not all of them: each attempt
// costs a whole generation before the refusal arrives, and a window that
// follows the rotation cannot be escaped by moving again.
const MAX_QUOTA_MOVES = 4;
// The old 200-character cap silently cut the fields a human actually needs:
// `appeal_url` (recover a TOS ban) and `quotaResetTimeStamp` (know when quota
// returns) both sit deep inside Google's structured error payload. Keeping the
// full body (bounded) makes activity.json self-explanatory after the fact.
const MAX_ERROR_BODY_CHARS = 4_000;

// The agent path hands the response back through an exception, because the
// request left through a different call than the gateway one. The route
// catches it and continues as if the gateway had answered.
class AgentResponse extends Error {
  constructor(response) {
    super('the agent produced a response');
    this.name = 'AgentResponse';
    this.response = response;
  }
}

// Where the MCP server lives. The agent calls it to reach the caller's own
// tools, and it only needs the address. It is mounted on the same server,
// so it shares the port.
//
// The port is fixed in server.mjs, so this is the same address the server
// listens on. There is no variable here on purpose: an override that the
// server does not honour would point the agent at a port nobody is on.

// The key that keeps one conversation's tools apart from another's.
//
// The caller sends its own conversation id when it has one. Otherwise the
// tools themselves identify the conversation, because a request that
// declares the same tools is the same conversation as far as the MCP server
// is concerned.
// What a conversation starts with: the first user message.
//
// The message stays the same while the history grows, so it tells one
// conversation from another even when the client sends no id of its own.
// Without it every conversation declaring the same tools shares one key,
// and with one key they share one agent conversation: a reply from one chat
// is remembered while answering another.
function conversationStart(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const first = messages.find((message) => message?.role === 'user');
  if (!first) return '';

  const content = first.content;
  let text = '';
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    text = content
      .map((part) => (typeof part === 'string' ? part : part?.type === 'text' ? part.text || '' : ''))
      .filter(Boolean)
      .join('\n');
  }
  if (!text.trim()) text = JSON.stringify(content ?? '');

  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
}

export function mcpConversationKey(body) {
  // The key is the identity of a conversation, and it has to stay the same
  // for every turn of it - otherwise the second turn starts a fresh agent
  // conversation and the tool result never reaches the agent.
  //
  // So it is built only from what does not change while the conversation
  // runs: the first user message (the history only grows after it) and the
  // caller's own id, when it sends one.
  //
  // The tool list is deliberately not part of it. A caller's tools change
  // between turns (an MCP server connects or disconnects), and a key that
  // followed the change would forget the conversation id in the middle of a
  // tool round trip. Where the tools belong instead: the MCP session is told
  // the current list every turn, and the agent pool's signature respawns the
  // process when they change.
  const start = conversationStart(body);
  const sessionId = body?.user || body?.session_id || body?.conversation_id;
  const suffix = typeof sessionId === 'string' && sessionId.trim() ? `:${sessionId.trim().slice(0, 60)}` : '';

  return `chat:${start || 'none'}${suffix}`;
}
// The agent's own conversation id and read cursor, kept per conversation.
//
// The agent is stateless between processes: each run starts a fresh
// conversation. So the second turn of a tool call would not know what the
// first turn asked, and it would ask for the tool again. Resuming the
// agent's conversation is what lets the answer reach the agent.
//
// The cursor is stored in the same entry as the id, because they describe
// the same agent conversation: how far it has read. They are forgotten
// together, so a fresh session is never given a cursor of an old one.
//
// The id is per conversation, so two conversations never share one.
const agentConversations = new Map();

function agentConversationFor(key) {
  return agentConversations.get(key)?.id || null;
}

function agentCursorFor(key) {
  const entry = agentConversations.get(key);
  return entry ? { seen: entry.seen, lastHash: entry.lastHash, sysHash: entry.sysHash } : null;
}

function rememberAgentConversation(key, id) {
  if (!key || !id) return;
  const entry = agentConversations.get(key) || {};
  // The map only holds the recent conversations: an old one is not worth
  // remembering, and the agent's own storage grows either way.
  if (agentConversations.size > 200 && !agentConversations.has(key)) {
    const oldest = agentConversations.keys().next().value;
    agentConversations.delete(oldest);
  }
  agentConversations.set(key, { ...entry, id });
}

function rememberAgentCursor(key, cursor) {
  if (!key || !cursor) return;
  const entry = agentConversations.get(key) || {};
  agentConversations.set(key, { ...entry, ...cursor });
}

function forgetAgentConversation(key) {
  agentConversations.delete(key);
}

// The conversation, as the one prompt the agent takes.
//
// The agent takes a single prompt, so the conversation is flattened into
// text. The tool results are inlined, because the agent has to know the
// tool already answered: without that it asks for the tool again.
function flattenForAgent(payloadReq, systemPrompt = null) {
  const contents = Array.isArray(payloadReq?.contents) ? payloadReq.contents : [];
  const lines = [];

  if (systemPrompt) {
    lines.push(`<instructions>\n${systemPrompt}\n</instructions>`);
  }

  for (const content of contents) {
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    const text = parts
      .map((part) => {
        if (typeof part?.text === 'string' && part.text.trim()) return part.text.trim();
        if (part?.functionCall?.name) {
          const args = part.functionCall.args && typeof part.functionCall.args === 'object'
            ? JSON.stringify(part.functionCall.args)
            : '';
          return `[tool call: ${part.functionCall.name} ${args}]`;
        }
        if (part?.functionResponse?.name) {
          const response = part.functionResponse.response;
          const value = typeof response === 'string' ? response : JSON.stringify(response);
          return `[tool result: ${part.functionResponse.name} returned ${value}]`;
        }
        return '';
      })
      .filter(Boolean);

    if (text.length) lines.push(text.join('\n'));
  }

  return lines.join('\n\n').trim();
}

// The images in the conversation, as the prompt blocks the agent takes.
//
// The text is flattened separately; an image cannot be flattened into text,
// so it travels beside it as its own block. The agent declared it accepts
// images, so they are not dropped on the way.
function collectImages(payloadReq) {
  const contents = Array.isArray(payloadReq?.contents) ? payloadReq.contents : [];
  const images = [];

  for (const content of contents) {
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    for (const part of parts) {
      const inline = part?.inlineData || part?.inline_data;
      if (!inline?.data) continue;
      images.push({
        mimeType: inline.mimeType || inline.mime_type || 'image/png',
        data: String(inline.data)
      });
    }
  }

  return images;
}

// Whether the agent path serves the requests.
//
// The agent path is the default: the credential stays with the official CLI,
// which is what the terms allow. The legacy path - novagravity holding the
// token and calling the gateway itself - stays reachable as a fallback, so a
// problem in the agent path can be routed around without a code change.
function isAgentPathEnabled() {
  const flag = String(process.env.NOVAGRAVITY_AGENT_PATH || '').trim().toLowerCase();
  if (flag === '0' || flag === 'false' || flag === 'no' || flag === 'off') return false;
  return true;
}

// Make the daemon's active account the one that can serve this model.
//
// The daemon owns the credential in the agent path, so moving an account is
// the daemon's job. The route only decides whether a move is needed.
//
// A move that cannot help is not made: the daemon's swap budget is small,
// and burning it on a model nobody can serve would cost the pool its
// headroom.
async function alignAgentAccount(model) {
  try {
    const raw = await fetchAccountSnapshot().catch(() => null);
    // The daemon answers with the raw provider list; the summary is what
    // says which account is active and which ones can serve a model.
    const snapshot = summarizeSwapAccounts(raw);
    if (!snapshot?.available) return null;

    const plan = agentAccountPlan({ snapshot, model });
    if (!plan.needsSwap || !plan.account) return plan;

    const result = await switchAccount(plan.account).catch(() => null);
    return { ...plan, swapped: Boolean(result?.switched) };
  } catch {
    // The daemon being unreachable must not take the request down: the
    // agent runs on whatever account is active.
    return null;
  }
}

// One conversation should stay on one Google account. Without this, the hybrid
// picker can move the same thread to another account on the next turn, so each
// account receives a fragment of a conversation it never saw the start of.
// Rotation still happens for infrastructure failures (503 capacity, 429,
// network, blocked account) but never merely because a peer looks faster.
const AFFINITY_TTL_MS = 30 * 60_000;
const AFFINITY_MAX = 500;
const conversationAffinity = new Map();

// One generation at a time per Google account. Firing parallel requests at the
// same account is a usage pattern no IDE produces, and it also makes Google
// queue us behind ourselves. Waiting is strictly capped so a busy account can
// never push a turn past the 20s client connect timeout.
//
// The slot is held for the whole generation, not just until headers: gatewayPost
// resolves on response headers while the SSE body is still streaming, so a release
// at that point (the original bug) let two generations overlap on one account.
const ACCOUNT_SLOT_MAX_WAIT_MS = 2_000;
const ACCOUNT_SLOT_MIN_GAP_MS = 300;
const REQUEST_JITTER_MIN_MS = 200;
const REQUEST_JITTER_MAX_MS = 800;
const accountGates = new Map(); // accountId -> { busy, lastAt }

// A request rate per account. The concurrency gate above caps how many
// generations run at once on one account; this caps how fast that account is
// asked to work. Without it a client that sends requests back to back lands
// them on one account as fast as the round trip allows, which is exactly the
// shape upstream reads as machine traffic.
//
// The guard and its policy live in `data/account-rate-budget.mjs`, shared with
// the playground route so both spend the same per-account budget.

function accountGate(key) {
  const id = typeof key === 'string' && key ? key : 'unknown';
  let gate = accountGates.get(id);
  if (!gate) {
    gate = { busy: false, lastAt: 0 };
    accountGates.set(id, gate);
  }
  return gate;
}

const sleep = (ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  timer.unref?.();
});

// Returns a release handle, or null when the wait budget ran out (in which case
// the caller proceeds anyway: starving a turn is worse than overlapping once).
async function acquireAccountSlot(key, { signal = null, skip = false } = {}) {
  if (skip) return null;
  const gate = accountGate(key);
  const deadline = Date.now() + ACCOUNT_SLOT_MAX_WAIT_MS;
  while (gate.busy || Date.now() - gate.lastAt < ACCOUNT_SLOT_MIN_GAP_MS) {
    if (signal && signal.aborted) return null;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    const gapLeft = ACCOUNT_SLOT_MIN_GAP_MS - (Date.now() - gate.lastAt);
    await sleep(Math.min(remaining, Math.max(25, gate.busy ? 50 : gapLeft)));
  }
  gate.busy = true;
  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      gate.busy = false;
      gate.lastAt = Date.now();
    }
  };
}

// Jitter is injectable so a test can pin header timing without waiting out a
// random 200-800 ms sleep that has nothing to do with the behaviour under test.
async function requestJitter(minMs = REQUEST_JITTER_MIN_MS, maxMs = REQUEST_JITTER_MAX_MS) {
  if (!(maxMs > 0)) return;
  const lo = Math.max(0, Math.min(minMs, maxMs));
  const span = maxMs - lo;
  await sleep(lo + Math.floor(Math.random() * (span + 1)));
}

// A slot is released exactly once, from the point where the response is truly
// finished (stream EOF, error body read, or the handler's finally). The watchdog
// is a safety net only: if some future exit path forgets to release, the account
// is still freed instead of staying busy forever.
const SLOT_HOLD_WATCHDOG_MS = 60_000;

function slotLease(slot, accountId) {
  if (!slot || typeof slot.release !== 'function') return null;
  let released = false;
  const finish = () => {
    if (released) return;
    released = true;
    clearTimeout(watchdog);
    try { slot.release(); } catch { /* gate is advisory; never throw here */ }
  };
  const watchdog = setTimeout(() => {
    console.warn(`[novagravity] account slot watchdog released ${accountId || 'unknown'}`);
    finish();
  }, SLOT_HOLD_WATCHDOG_MS);
  watchdog.unref?.();
  return { release: finish };
}

// convertOpenAIChatRequest builds `${pluginSession}:${model}:${project}:${key}`.
// The conversation key is everything after the third separator.
function conversationKeyOf(sessionId) {
  if (typeof sessionId !== 'string') return null;
  const parts = sessionId.split(':');
  if (parts.length < 4) return null;
  return parts.slice(3).join(':') || null;
}

function rememberAffinity(key, account, now = Date.now()) {
  if (!key || !account) return;
  const accountId = accountIdentity(account);
  if (!accountId) return;
  conversationAffinity.delete(key);
  conversationAffinity.set(key, { accountId, at: now });
  if (conversationAffinity.size <= AFFINITY_MAX) return;
  for (const [oldKey, value] of conversationAffinity) {
    if (now - value.at > AFFINITY_TTL_MS) conversationAffinity.delete(oldKey);
  }
  while (conversationAffinity.size > AFFINITY_MAX) {
    const oldest = conversationAffinity.keys().next().value;
    if (oldest === undefined) break;
    conversationAffinity.delete(oldest);
  }
}

function preferredAffinity(key, now = Date.now()) {
  if (!key) return null;
  const hit = conversationAffinity.get(key);
  if (!hit) return null;
  if (now - hit.at > AFFINITY_TTL_MS) {
    conversationAffinity.delete(key);
    return null;
  }
  return hit.accountId;
}

let vaultWriteQueue = Promise.resolve();
async function persistRateLimit(account, model, resetAtMs) {
  vaultWriteQueue = vaultWriteQueue.then(async () => {
    const vault = await readVault();
    markAccountRateLimited(vault, account, model, resetAtMs);
    await writeVault(vault);
  }).catch(() => {});
  return vaultWriteQueue;
}

// 403 + VALIDATION_REQUIRED is a human-only gate on the Google account. Persist
// it so the vault stops selecting the account on every later request.
async function persistVerificationRequired(account, model, verificationUrl) {
  vaultWriteQueue = vaultWriteQueue.then(async () => {
    const vault = await readVault();
    markAccountVerificationRequired(vault, account, { model, verificationUrl });
    await writeVault(vault);
  }).catch(() => {});
  return vaultWriteQueue;
}

// Google's account-level verdict (ToS ban, verification gate) must survive a
// restart, otherwise the dashboard reports the local `enabled` flag as health
// while every request is refused upstream.
async function persistProbe(account, { http = 0, reason = null, model = '' } = {}) {
  if (!account) return;
  vaultWriteQueue = vaultWriteQueue.then(async () => {
    const vault = await readVault();
    markAccountProbeResult(vault, account, { http, reason, model });
    await writeVault(vault);
  }).catch(() => {});
  return vaultWriteQueue;
}

// Time-to-first-byte from Google feeds the latency ranking. Failures never reach
// this path, so a slow 429/503 cannot make a healthy account look bad.
async function persistLatency(account, ms) {
  if (!account || !Number.isFinite(ms) || ms <= 0) return;
  vaultWriteQueue = vaultWriteQueue.then(async () => {
    const vault = await readVault();
    recordAccountLatency(vault, account, ms);
    markAccountProbeResult(vault, account, { http: 200 });
    await writeVault(vault);
  }).catch(() => {});
  return vaultWriteQueue;
}

function isTransientNetworkError(err) {
  if (!err || err.name === 'AbortError') return false;
  const code = err.code || err.cause?.code || '';
  if (['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(code)) {
    return true;
  }
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('fetch failed') || msg.includes('network') || msg.includes('socket');
}

const CONFIG_DIR = path.join(process.env.USERPROFILE || process.env.HOME, '.config', 'opencode');
// The vault path can be pointed elsewhere, which is what lets the tests run
// against a copy without touching the real one.
const VAULT_FILE = process.env.NOVAGRAVITY_VAULT || path.join(CONFIG_DIR, 'antigravity-accounts.json');
const SETTINGS_FILE = path.join(CONFIG_DIR, 'novagravity-settings.json');

async function readVault() {
  return readJsonFile(VAULT_FILE);
}

async function writeVault(vault) {
  const tmp = `${VAULT_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(vault, null, 2), 'utf-8');
  await fs.rename(tmp, VAULT_FILE);
}

async function readSettings() {
  try {
    return await readJsonFile(SETTINGS_FILE);
  } catch {
    return {};
  }
}

async function globalActiveToken(model = '', excludeIds = new Set(), preferId = null) {
  const vault = await readVault();
  clearExpiredCooldowns(vault);
  const selected = selectActiveAccount(vault, model, { excludeIds, preferId });
  let account = selected?.account || activeAccount(vault, model);

  // In the agent path the credential lives with the official CLI, so the
  // vault record is only needed for the budget and the audit log. A
  // per-model cooldown recorded here is this process's guess, not the
  // daemon's quota, so it does not refuse the request. The safety gates
  // (TOS block, verification) still apply inside the fallback.
  if (!account?.refreshToken && isAgentPathEnabled()) {
    account = fallbackAgentAccount(vault);
  }

  if (!account?.refreshToken) throw new Error('No active account found in OpenCode vault.');

  // In the agent path the credential lives with the official CLI, so novagravity
  // never holds an access token for it. The account record is still needed:
  // the rate budget, the cooldown and the audit log are all per account.
  if (isAgentPathEnabled()) {
    return { vault, account, accessToken: null };
  }

  const token = await getAccessToken(account.refreshToken);
  return { vault, account, accessToken: token.access_token };
}

export async function handleOpenAIModels(req, res) {
  try {
    const modelsFile = path.resolve('src/data/models-cache.json');
    let cache;
    try {
      cache = await readJsonFile(modelsFile);
    } catch {
      // models-cache.json is a runtime artifact and is deliberately untracked.
      // A fresh clone has no cache until someone refreshes the catalog, so an
      // empty list is the correct answer here, not a 500.
      cache = { models: [] };
    }
    // Defensive: a blank id cannot be addressed by an [OI] client, so it must never
    // be advertised. The live catalog has no such entry today; this guards against a
    // corrupt or partially-written runtime cache, not an observed Google payload.
    const models = (cache.models || []).filter((m) => !m.disabled && typeof m.id === 'string' && m.id.trim());

    const list = models.map((m) => ({
      id: m.id,
      object: 'model',
      created: Math.floor(Date.now() / 1000),
      owned_by: 'google-antigravity',
      permission: [],
      root: m.id,
      parent: null
    }));

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ object: 'list', data: list }));
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: { message: err.message, type: 'server_error' } }));
  }
}

function upstreamError(message) {
  return Object.assign(new Error(message), { status: 502 });
}

// Both client modes consume the same upstream SSE transport. Validate before
// conversion: converters may intentionally ignore non-content/unknown frames.
async function* upstreamFrames(body, signal) {
  if (!body?.getReader) throw upstreamError('Missing upstream response body');
  const reader = body.getReader();
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let data = [];
  const payload = () => {
    const value = data.join('\n').trim();
    data = [];
    return value && value !== '[DONE]' ? value : null;
  };
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // Flush a final data frame even if upstream omits its trailing newline.
      if (done && buffer) buffer += '\n';
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (!line) {
          const value = payload();
          if (value) yield value;
        } else if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''));
        } else if (!/^(?::|event:|id:|retry:)/.test(line)) {
          throw upstreamError('Malformed upstream SSE frame');
        }
      }
      if (done) break;
    }
    const last = payload();
    if (last) yield last;
  } finally {
    // Also release/cancel on malformed frames or a disconnected consumer.
    signal.removeEventListener('abort', cancel);
    try { await reader.cancel(); } catch {}
    reader.releaseLock();
  }
}

function inspectFrame(payload, state) {
  let frame;
  try { frame = JSON.parse(payload); } catch { throw upstreamError('Malformed upstream JSON frame'); }
  const response = frame?.response || frame;
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw upstreamError('Malformed upstream response');
  }
  if (frame.error || response.error) {
    // Keep the real reason. The generic text alone made an agent failure
    // (and a gateway error) read as the same mystery 502 in the log and in
    // the client's error frame.
    const detail = frame.error || response.error;
    const message = typeof detail === 'string'
      ? detail
      : String(detail?.message || detail?.status || detail?.code || '');
    throw upstreamError(`Upstream returned an error frame${message ? `: ${message.slice(0, 300)}` : ''}`);
  }
  if (!['candidates', 'usageMetadata', 'promptFeedback', 'modelVersion', 'responseId'].some((key) => Object.hasOwn(response, key))) {
    throw upstreamError('Unrecognized upstream response frame');
  }
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (response.candidates !== undefined && !Array.isArray(response.candidates)) {
    throw upstreamError('Malformed upstream candidates');
  }
  for (const candidate of response.candidates || []) {
    if (!isRecord(candidate)) throw upstreamError('Malformed upstream candidate');
    if (candidate.content !== undefined && !isRecord(candidate.content)) {
      throw upstreamError('Malformed upstream content');
    }
    if (candidate.content?.parts !== undefined && !Array.isArray(candidate.content.parts)) {
      throw upstreamError('Malformed upstream content parts');
    }
    for (const part of candidate.content?.parts || []) {
      if (!isRecord(part)) throw upstreamError('Malformed upstream content part');
      if (part.text !== undefined && typeof part.text !== 'string') throw upstreamError('Malformed upstream text');
      if (part.functionCall !== undefined && (!isRecord(part.functionCall) || typeof part.functionCall.name !== 'string' || !part.functionCall.name.length)) {
        throw upstreamError('Malformed upstream function call');
      }
    }
  }
  const candidate = response.candidates?.[0];
  const parts = candidate?.content?.parts || [];
  // A terminal marker only covers content up to that frame. Usage/metadata-only
  // frames are allowed afterwards, but new content needs its own terminal marker.
  if (parts.length && !candidate.finishReason) state.finishReason = undefined;
  state.framesCount = (state.framesCount || 0) + 1;
  state.lastFrameSnippet = payload.slice(0, 320);
  for (const part of parts) {
    if (part.thought) state.thoughtPartsCount = (state.thoughtPartsCount || 0) + 1;
    // A thinking-only frame can carry just a signature (sometimes with text: "")
    // and then close the stream. Counting those parts makes that disconnect visible.
    const hasNonEmptyText = typeof part.text === 'string' && part.text.length > 0;
    if (typeof part.thoughtSignature === 'string' && part.thoughtSignature.length
      && !hasNonEmptyText && part.functionCall === undefined) {
      state.signaturePartsCount = (state.signaturePartsCount || 0) + 1;
    }
    if (hasNonEmptyText && !part.thought) state.hasOutput = true;
    if (typeof part.functionCall?.name === 'string' && part.functionCall.name.length) {
      state.hasOutput = true;
      state.hasTools = true;
    }
  }
  if (candidate?.finishReason) state.finishReason = candidate.finishReason;
  if (response.promptFeedback?.blockReason) state.finishReason = 'SAFETY';
  if (response.usageMetadata) state.usage = { ...state.usage, ...response.usageMetadata };
}

function summarizeAttemptState(attempt, state, reasonOrError = null) {
  return {
    attempt: attempt + 1,
    framesCount: state?.framesCount || 0,
    thoughtPartsCount: state?.thoughtPartsCount || 0,
    signaturePartsCount: state?.signaturePartsCount || 0,
    hasOutput: Boolean(state?.hasOutput),
    finishReason: state?.finishReason || null,
    promptTokens: state?.usage?.promptTokenCount ?? null,
    completionTokens: state?.usage?.candidatesTokenCount ?? null,
    lastFrameSnippet: state?.lastFrameSnippet || null,
    ...(reasonOrError ? { error: reasonOrError } : {})
  };
}

function finishReason(state) {
  // Transport EOF (even [DONE]) cannot prove generation completed.
  if (!state.finishReason) throw upstreamError('Upstream ended without a terminal finish reason');
  if (!state.hasOutput) throw upstreamError(`Upstream returned no usable content (${state.finishReason || 'empty'})`);
  const reason = mapGeminiFinishReason(state.finishReason);
  return state.hasTools && reason === 'stop' ? 'tool_calls' : reason;
}

function openAIUsage(usage) {
  const prompt = usage.promptTokenCount || 0;
  const completion = usage.candidatesTokenCount || 0;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: usage.totalTokenCount ?? prompt + completion };
}

export function createOpenAIChatHandler(dependencies = {}) {
  for (const name of ['activeToken', 'gatewayPost', 'appendActivity']) {
    if (typeof dependencies[name] !== 'function') throw new TypeError(`Missing dependency: ${name}`);
  }
  const { activeToken, gatewayPost, appendActivity } = dependencies;
  // The agent path runs the official CLI instead of calling the gateway. It is
  // injected so the tests can drive it without spawning anything.
  const runAgentRequest = typeof dependencies.agentRequest === 'function'
    ? dependencies.agentRequest
    : agentRequest;
  // Whether this handler uses the agent path. The tests inject the legacy
  // path, so they have to be able to say so.
  const agentPathEnabled = typeof dependencies.agentPathEnabled === 'function'
    ? dependencies.agentPathEnabled
    : isAgentPathEnabled;
  const markRateLimited = typeof dependencies.markRateLimited === 'function'
    ? dependencies.markRateLimited
    : (activeToken === globalActiveToken ? persistRateLimit : async () => {});
  const markVerificationRequired = typeof dependencies.markVerificationRequired === 'function'
    ? dependencies.markVerificationRequired
    : (activeToken === globalActiveToken ? persistVerificationRequired : async () => {});
  const markLatency = typeof dependencies.markLatency === 'function'
    ? dependencies.markLatency
    : (activeToken === globalActiveToken ? persistLatency : async () => {});
  const markProbe = typeof dependencies.markProbe === 'function'
    ? dependencies.markProbe
    : (activeToken === globalActiveToken ? persistProbe : async () => {});
  const earlyHeadersMs = Number.isFinite(dependencies.earlyHeadersMs) && dependencies.earlyHeadersMs >= 0
    ? dependencies.earlyHeadersMs
    : DEFAULT_EARLY_HEADERS_MS;
  const keepaliveMs = Number.isFinite(dependencies.keepaliveMs) && dependencies.keepaliveMs > 0
    ? dependencies.keepaliveMs
    : DEFAULT_KEEPALIVE_MS;
  const fastAccountEwmaMs = Number.isFinite(dependencies.fastAccountEwmaMs) && dependencies.fastAccountEwmaMs > 0
    ? dependencies.fastAccountEwmaMs
    : DEFAULT_FAST_ACCOUNT_EWMA_MS;
  const earlyHeadersFastMs = Number.isFinite(dependencies.earlyHeadersFastMs) && dependencies.earlyHeadersFastMs >= 0
    ? dependencies.earlyHeadersFastMs
    : DEFAULT_EARLY_HEADERS_FAST_MS;
  // jitterMaxMs: 0 disables the pre-request delay (tests pin header timing).
  const jitterMaxMs = Number.isFinite(dependencies.jitterMaxMs)
    ? Math.max(0, dependencies.jitterMaxMs)
    : REQUEST_JITTER_MAX_MS;
  const jitterMinMs = jitterMaxMs === 0
    ? 0
    : (Number.isFinite(dependencies.jitterMinMs)
      ? Math.max(0, Math.min(dependencies.jitterMinMs, jitterMaxMs))
      : REQUEST_JITTER_MIN_MS);
  // The guard for this handler.
  //
  // In production the budget is shared process-wide, so the playground and
  // this route spend the same per-account budget. A handler that was built
  // with a stubbed account source is a test, and a test must not spend or
  // inherit a budget: sharing one would let an early test throttle a later
  // one, and the later test would measure the wait instead of the behaviour
  // it is about. Tests can also inject their own guard to pin the timing.
  const rateGuard = dependencies.rateGuard && typeof dependencies.rateGuard.acquire === 'function'
    ? dependencies.rateGuard
    : (activeToken === globalActiveToken
      ? accountRateGuard
      : createIsolatedRateGuard());
  // The pool budget follows the same rule: shared in production, isolated for
  // a handler with a stubbed account source.
  const poolGuard = dependencies.poolRateGuard && typeof dependencies.poolRateGuard.acquire === 'function'
    ? dependencies.poolRateGuard
    : (activeToken === globalActiveToken
      ? poolRateGuard
      : new PoolRateGuard({ maxPerMinute: 0, minGapMs: 0, enabled: false }));
  const recordActivity = async (entry) => {
    try { await appendActivity(entry); } catch { /* Logging must not change the response protocol/status. */ }
  };
  return async function handleOpenAIChat(req, res) {
    const controller = new AbortController();
    const { signal } = controller;
    const disconnect = () => {
      if (!res.writableFinished) controller.abort();
    };
    res.once('close', disconnect);
    req.once('aborted', disconnect);
    const ensureConnected = () => {
      if (res.destroyed && !res.writableFinished) controller.abort();
      signal.throwIfAborted();
    };
    const recordConnectedActivity = async entry => {
      if (!signal.aborted) await recordActivity(entry);
    };
    let bodyStr = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (bodyStr += chunk));
    req.on('end', async () => {
      if (signal.aborted || res.destroyed) return;
      const startedAt = Date.now();
      let body = {};
      try {
        body = JSON.parse(bodyStr || '{}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid JSON body', type: 'invalid_request_error' } }));
        return;
      }

      let converted;
      try {
        converted = convertOpenAIChatRequest(body);
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: err.message, type: 'invalid_request_error' } }));
        return;
      }

      const model = converted.model;
      const requestPayload = converted.request;
      const isStream = Boolean(body.stream);
      // The agent path carries the caller's own functions, so it needs the
      // ACP transport: the print transport cannot call them.
      const callerTools = Array.isArray(body?.tools) ? body.tools : null;
      // The agent path is the default: the credential stays with the official
      // CLI. The legacy path is the fallback, so it is the one that has to be
      // switched off.
      const agentPathOn = agentPathEnabled();
      const useAgentPath = agentPathOn && selectTransport({ tools: callerTools }) !== 'legacy';
      // Tool calls are the slowest path already (11.7s to first byte in the baseline),
      // so they skip both the jitter and the account slot rather than risk the 20s
      // client timeout for nothing.
      const hasTools = Array.isArray(body?.tools) && body.tools.length > 0;
      const completionId = `chatcmpl-${crypto.randomBytes(12).toString('hex')}`;
      const callIdSalt = completionId.slice(-8);
      const created = Math.floor(Date.now() / 1000);
      let failureStatus = 500;
      const retryHistory = [];
      let lastState = null;

      // OpenAI-compatible clients (9Router included) cancel their outbound fetch
      // when response headers never arrive. Antigravity can think for a long time
      // before its first SSE frame, so streaming headers are committed after a
      // short grace period instead of waiting for the upstream response.
      let headersCommitted = false;
      let keepaliveTimer = null;
      const clearKeepalive = () => {
        if (keepaliveTimer) clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      };
      // Both response shapes need their headers on the wire well before the client
      // gives up, but they cannot share the same body rules. A stream proves liveness
      // with SSE comments; a JSON response cannot, because any byte written before the
      // object would corrupt it. So a non-stream turn commits an empty 200 with JSON
      // headers and then stays silent until the whole object is ready.
      const commitEarlyHeaders = (sendKeepalive = false) => {
        let committedNow = false;
        if (!headersCommitted && !res.destroyed && !res.writableEnded) {
          headersCommitted = true;
          committedNow = true;
          res.writeHead(200, isStream
            ? {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
              'X-Accel-Buffering': 'no'
            }
            : {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-transform',
              Connection: 'keep-alive',
              'X-Accel-Buffering': 'no'
            });
          if (typeof res.flushHeaders === 'function') res.flushHeaders();
        }
        // While upstream is still thinking, send one real OpenAI chunk right
        // after the headers. Proxies that parse SSE data events (and drop
        // comment-only keepalives) still have a frame to forward, so the
        // client sees the stream open instead of timing out.
        if (sendKeepalive && isStream && committedNow && headersCommitted && !res.destroyed && !res.writableEnded) {
          res.write(`data: ${JSON.stringify({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model,
            choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }]
          })}\n\n`);
        }
        if (sendKeepalive && isStream && headersCommitted && !res.destroyed && !res.writableEnded) {
          res.write(': keepalive\n\n');
        }
        if (isStream && !keepaliveTimer && headersCommitted && !res.destroyed && !res.writableEnded) {
          keepaliveTimer = setInterval(() => {
            if (signal.aborted || res.destroyed || res.writableEnded) {
              clearKeepalive();
              return;
            }
            try { res.write(': keepalive\n\n'); } catch { clearKeepalive(); }
          }, keepaliveMs);
          keepaliveTimer.unref?.();
        }
      };
      let earlyHeadersTimer = null;
      const clearEarlyHeaders = () => {
        if (earlyHeadersTimer) clearTimeout(earlyHeadersTimer);
        earlyHeadersTimer = null;
      };

      // When to stop waiting for a real status and commit 200 anyway.
      //
      // The commit exists so a long turn outlives the 9Router connect timeout, but
      // it costs honesty: once the status line is out, a later 429/503/403 can only
      // be reported inside the body. That trade only pays for accounts that are
      // genuinely slow.
      //
      // A latencyEwmaMs sample is exactly this pool's observed time-to-first-byte for
      // that account, so it answers the question directly. A fast account that stays
      // silent for the whole window is not having a slow day, it is about to return an
      // error - and those are the responses worth reporting with their real status. A
      // slow account is expected to blow the window, so for it the early commit is the
      // only thing keeping the request alive.
      const earlyHeadersFor = (account) => {
        // Tool turns are slow by nature (11.7s baseline to first byte), so a fast
        // account still gets the base window: waiting longer would spend the margin
        // that keepalives need against the 20s client timeout.
        if (hasTools) return earlyHeadersMs;
        const sample = account?.latencyEwmaMs;
        const measured = typeof sample === 'number' && Number.isFinite(sample) && sample > 0;
        if (!measured) return earlyHeadersMs;                        // never sampled: historical behaviour
        if (sample > fastAccountEwmaMs) return earlyHeadersMs;       // measured slow: stay safe
        return Math.max(earlyHeadersMs, earlyHeadersFastMs);         // measured fast: hold out for the truth
      };

      // Re-armed for every attempt: a timer belonging to the previous account must
      // never fire while the request has already rotated to a different one.
      const armEarlyHeaders = (account) => {
        clearEarlyHeaders();
        const delay = Math.max(0, startedAt + earlyHeadersFor(account) - Date.now());
        earlyHeadersTimer = setTimeout(() => {
          earlyHeadersTimer = null;
          if (signal.aborted) return;
          try { commitEarlyHeaders(isStream); } catch { /* client left while waiting */ }
        }, delay);
        earlyHeadersTimer.unref?.();
      };

      let currentAccount = null;
      // The agent path hands the credential to the daemon, so the account in
      // the activity log has to come from the daemon rather than from the
      // route's latency pick.
      let agentServed = false;
      let activeLease = null;
      try {
        const triedAccountIds = new Set();
        const baseSessionId = requestPayload.sessionId;
        const conversationKey = conversationKeyOf(baseSessionId);
        // How long the request budget held this request back, in total, and
        // the moment the request was allowed to go out.
        let budgetWaitedMs = 0;
        let budgetClaimedAt = 0;
        const pickAccount = async () => {
          // Prefer the account this conversation already used. activeToken falls back
          // to normal selection when that account is no longer eligible or was tried.
          const pinned = preferredAffinity(conversationKey);
          const prefer = pinned && !triedAccountIds.has(pinned) ? pinned : null;
          const picked = await activeToken(model, triedAccountIds, prefer);
          ensureConnected();
          return picked;
        };

        // In the agent path the daemon owns the credential, so the daemon also
        // owns which account is active. The move has to happen before the
        // request goes out: the agent refuses a model the active account
        // cannot serve, and the refusal reads as a broken model rather than
        // as a wrong account.
        if (useAgentPath) {
          agentServed = true;
          await alignAgentAccount(model);
        }

        let activeCreds = await pickAccount();
        currentAccount = activeCreds.account;
        rememberAffinity(conversationKey, activeCreds.account);

        const openUpstreamForCreds = async (creds) => {
          const proj = creds.account?.projectId || 'aicode-consumers';
          // The upstream session id carries two things that belong to the
          // account that actually serves the request: the project, and the
          // session scope. Without the scope, every account in the pool would
          // present the very same session handle, which is a free correlation
          // signal across accounts. The conversation key in the fourth
          // segment is untouched, so affinity and KV caching keep working.
          const scopedSessionId = baseSessionId
            ? sessionIdWithProject(
              scopeSessionIdToAccount(baseSessionId, sessionScopeFor(creds.account)),
              proj
            )
            : baseSessionId;
          const payloadReq = scopedSessionId
            ? { ...requestPayload, sessionId: scopedSessionId }
            : requestPayload;
          // The pool guard caps the fan-out. The per-account guard cannot see
          // a rotation storm, because each rotation lands on a different
          // account and every account stays inside its own budget. This one
          // counts every request the pool makes, so a storm is stopped before
          // it becomes one request per account in quick succession.
          //
          // It refuses rather than waits: waiting would only delay the storm,
          // and the requests would still leave, just later and in a tighter
          // clump. A refusal ends the rotation and the client gets the last
          // non-2xx the pool produced, which is the honest answer.
          const poolVerdict = await waitForPoolBudget({ signal, guard: poolGuard });
          if (!poolVerdict.ok) {
            throw Object.assign(
              new Error(`Pool request budget exhausted (${poolVerdict.reason}); stopping the rotation`),
              { status: 503, poolBudgetExhausted: true }
            );
          }
          // Every request gets the pre-request delay and the concurrency
          // slot, including one that carries tool declarations. The tool path
          // used to skip both, which made it the least serialized path in the
          // codebase: a tool loop could put two generations on one account at
          // once and fire them back to back. That is the shape upstream reads
          // as an agent hammering the API.
          await requestJitter(jitterMinMs, jitterMaxMs);
          // The budget is claimed after the delay, so the claim time is the
          // moment the request is about to go out. The gap is measured
          // between claims, which means the random delay cannot shorten the
          // limit: a request with a short delay still has to wait for the
          // one before it.
          //
          // The claim waits, it never drops: a request that has to wait is
          // held until the account has budget again, so a tight limit shows
          // up as latency rather than as a failed turn.
          const waited = await waitForAccountRateBudget(creds.account, { signal, guard: rateGuard });
          // How long the budget held this request back, and the moment the
          // request was actually allowed to go out. Both are recorded so the
          // throttle is visible in the audit log: the gap between two claim
          // times is the real distance between two upstream requests.
          budgetWaitedMs += waited?.waitedMs || 0;
          if (waited?.claimedAt) budgetClaimedAt = waited.claimedAt;
          // Leaving the previous account parked is the one mistake this gate can
          // make permanent, so a new attempt always frees the old lease first.
          activeLease?.release();
          activeLease = null;
          const accountId = accountIdentity(creds.account);
          const slot = await acquireAccountSlot(accountId, { signal });
          activeLease = slotLease(slot, accountId);
          // Only now is it known which account answers, and therefore how long a
          // normal answer from it takes.
          armEarlyHeaders(creds.account);
          let response;
          try {
            // The agent path: the official CLI makes the call, so the
            // credential never leaves it. The result is turned into the
            // frames the gateway would have sent, so the route, the rotation
            // and the audit log keep working unchanged.
            if (useAgentPath) {
              // The converted request holds the conversation. The agent takes
              // one prompt, so the conversation is flattened into text: the
              // instructions, then each turn in order, with the tool results
              // inlined so the agent knows the tool already answered.
              const systemInstruction = payloadReq?.systemInstruction;
              const systemPrompt = typeof systemInstruction === 'string'
                ? systemInstruction
                : Array.isArray(systemInstruction?.parts)
                  ? systemInstruction.parts.map((part) => part.text || '').join('\n').trim()
                  : null;

              const conversationKey = mcpConversationKey(body);

              // The agent's session keeps its own memory of the conversation,
              // and the caller sends the whole conversation again on every
              // turn. Forwarding all of it would show the conversation twice
              // and grow the prompt by the whole history every turn, so only
              // the messages the agent has not read are sent.
              //
              // A caller that rewrote its history (compaction, edit) no
              // longer matches the cursor: the agent's memory of it is
              // stale, so the session is dropped and the whole conversation
              // is sent to a fresh one.
              const agentContents = Array.isArray(payloadReq?.contents) ? payloadReq.contents : [];
              const agentCursor = agentCursorFor(conversationKey);
              const resumingAgent = cursorIsValid(agentContents, agentCursor);
              if (!resumingAgent && agentCursor?.seen) {
                forgetAgentConversation(conversationKey);
                dropAgentSession(conversationKey);
              }

              const freshContents = resumingAgent ? deltaContents(agentContents, agentCursor) : agentContents;
              // The instructions are part of what was sent before: they are
              // repeated only when they changed (or on the first turn).
              const instructionsChanged = !resumingAgent
                || agentCursor?.sysHash !== textFingerprint(systemPrompt);
              const prompt = flattenForAgent(
                { ...payloadReq, contents: freshContents },
                instructionsChanged ? systemPrompt : null
              );

              // When the session turns out not to be resumable, the delta
              // would arrive without context. The full prompt is kept for
              // that case - it is only built when a delta is used.
              const fullPrompt = resumingAgent ? flattenForAgent(payloadReq, systemPrompt) : prompt;

              // agy truncates one prompt at 192,001 characters and keeps the
              // head, so a long history cannot travel as one piece. It is
              // pre-split here, where the text is built; the runtime sends the
              // pieces as priming turns and streams the last one.
              const promptChunks = splitAgentPrompt(prompt);
              const fullPromptChunks = resumingAgent ? splitAgentPrompt(fullPrompt) : promptChunks;

              // The caller's folder, named in its system prompt. The agent
              // runs there so its own file tools see the same workspace the
              // caller does; without it they see the gateway's folder.
              const agentCwd = resolveCallerCwd({ systemPrompt });

              // The images the caller sent. They ride beside the flattened
              // text, as their own prompt blocks - only the new ones, since
              // the agent's memory already holds the earlier turns.
              const agentImages = collectImages({ contents: freshContents });

              // The streaming path: the agent produces its answer in
              // chunks, and each chunk becomes a frame as it arrives. The
              // whole answer in one frame would leave the client waiting
              // for everything before it could start working, which is what
              // an agent loop feels like.
              const encoder = new TextEncoder();
              let agentController = null;
              let agentFailure = null;
              let agentFinished = false;
              let agentResult = null;

              const agentStream = new ReadableStream({
                start(controller) {
                  agentController = controller;
                },
                cancel() {
                  // The client went away. The agent keeps running until its
                  // own timeout, but nothing more is written.
                  agentController = null;
                }
              });

              // What the agent streamed, so the answer is not written twice
              // when it also arrives whole in the result.
              let streamedText = '';
              const pushDelta = (text) => {
                if (!text) return;
                streamedText += text;
                if (!agentController) return;
                const frame = agentDeltaToSseFrame(text);
                if (frame) {
                  try { agentController.enqueue(encoder.encode(frame)); } catch {}
                }
              };

              // The model's reasoning, kept out of streamedText: it is not
              // part of the answer, so the tail of the answer is still
              // measured against the text alone.
              const pushReasoning = (text) => {
                if (!text || !agentController) return;
                const frame = agentDeltaToSseFrame('', { reasoning: text });
                if (frame) {
                  try { agentController.enqueue(encoder.encode(frame)); } catch {}
                }
              };

              const finishStream = (result) => {
                if (!agentController || agentFinished) return;
                agentFinished = true;
                try {
                  // A failed turn is an error, not an empty answer. Closing
                  // the stream without saying so leaves the client waiting
                  // for content that will never come.
                  if (result?.ok === false) {
                    agentFailure = result;
                    const frame = `data: ${JSON.stringify({
                      error: {
                        message: String(result.error || 'The agent could not answer').slice(0, 300),
                        type: 'api_error'
                      }
                    })}\n\n`;
                    agentController.enqueue(encoder.encode(frame));
                  } else {
                    // A text answer that arrived without being streamed still
                    // has to be written, or the client receives an empty answer
                    // and waits forever for the content.
                    const text = typeof result?.text === 'string' ? result.text : '';
                    const rest = text.startsWith(streamedText) ? text.slice(streamedText.length) : text;
                    if (rest) {
                      const frame = agentDeltaToSseFrame(rest);
                      if (frame) agentController.enqueue(encoder.encode(frame));
                    }
                    if (result?.toolCalls?.length) {
                      const frame = agentDeltaToSseFrame('', {
                        toolCalls: result.toolCalls.map((call, index) => ({
                          // The salt keeps the ids of two turns apart: the
                          // caller matches a tool result to its call by id.
                          id: `call_${callIdSalt}_${index}`,
                          name: call.name,
                          arguments: call.arguments
                        }))
                      });
                      if (frame) agentController.enqueue(encoder.encode(frame));
                    }
                    const usageFrame = agentUsageToSseFrame(result?.usage, result?.finishReason);
                    if (usageFrame) agentController.enqueue(encoder.encode(usageFrame));
                  }
                } catch {}
                try { agentController.close(); } catch {}
              };

              const failStream = (error) => {
                if (!agentController || agentFinished) return;
                agentFinished = true;
                agentFailure = error;
                try {
                  const frame = `data: ${JSON.stringify({
                    error: { message: String(error?.message || error).slice(0, 300), type: 'api_error' }
                  })}\n\n`;
                  agentController.enqueue(encoder.encode(frame));
                } catch {}
                try { agentController.close(); } catch {}
              };

              // The agent runs while the stream is open, so its chunks reach
              // the client as they arrive.
              // The agent path holds the credential in the official CLI, so a
              // quota refusal is the CLI's answer, not an HTTP status the
              // route can see. The daemon would move the account on its own,
              // but only for the agent panes it supervises, and there are
              // none here.
              //
              // So the route does the move: when the answer is a quota
              // refusal, another account that can serve the model is asked,
              // and the request is tried again. The account that refused is
              // remembered so the retry does not go back to it.
              const agentPromise = (async () => {
                const tried = [];
                let lastResult = null;
                let quotaMoves = 0;

                for (let attempt = 0; attempt <= MAX_ACCOUNT_ROTATIONS; attempt += 1) {
                  // Each attempt writes its own answer. A previous attempt's
                  // text is not this attempt's, and keeping it would make the
                  // whole answer look streamed when it was not - the tail
                  // would be written a second time.
                  streamedText = '';

                  const result = await runAgentRequest({
                    prompt,
                    fullPrompt,
                    promptChunks,
                    fullPromptChunks,
                    model,
                    tools: callerTools,
                    cwd: agentCwd,
                    // The MCP server keeps the tools of one conversation apart
                    // from another's, so the agent sees only the tools this
                    // request declared. The address carries the key, because the
                    // agent connects on its own.
                    mcpServerUrl: mcpServerUrl(conversationKey),
                    conversationKey,
                    // The agent is stateless between processes, so the second
                    // turn of a tool call has to resume the conversation the
                    // first turn started.
                    agentConversationId: agentConversationFor(conversationKey),
                    signal,
                    onText: pushDelta,
                    onReasoning: pushReasoning,
                    images: agentImages,
                    // The caller's effort, when it asked for one. The
                    // thinking level is what makes the agent emit its
                    // reasoning at all.
                    effort: typeof body?.reasoning_effort === 'string' ? body.reasoning_effort : null,
                    onSent: () => markAccountRequestSent(creds.account, { guard: rateGuard })
                  });

                  lastResult = result;

                  // Two signals say the account could not serve the turn:
                  // the refusal text, and the daemon's own quota record.
                  // The text is what Google words, and it has changed
                  // before; the record is what the account actually has
                  // left.
                  //
                  // A plain answer is never touched. An answer that only
                  // reads like a limit notice is confirmed against the
                  // record first, so a normal answer about quotas stays an
                  // answer.
                  const turnedFailure = result.ok === false;
                  const namedByText = turnedFailure && isQuotaRefusal(result.error);
                  const definiteByText = namedByText && isDefiniteQuotaRefusal(result.error);
                  const noticeShaped = !turnedFailure && looksLikeQuotaNotice(result.text);

                  if (!turnedFailure && !noticeShaped) return result;
                  if (!definiteByText && !(await servingAccountExhausted(model))) return result;

                  // The turn is a failure even if the CLI returned the
                  // notice as ordinary text: the caller must not receive it
                  // as the answer.
                  if (!turnedFailure) {
                    Object.assign(result, {
                      ok: false,
                      status: 429,
                      error: result.text,
                      toolCalls: [],
                      finishReason: 'stop'
                    });
                  }

                  const failedOn = currentAccount?.email || null;
                  // A refusal names when the window comes back. It is
                  // remembered for the account that served it, so no later
                  // move (in this request or the next one) lands there again
                  // before the reset - the daemon's own pool numbers can be
                  // stale, the refusal cannot.
                  // A refusal cools the account that served it. The text may
                  // name a reset or none at all; rememberQuotaRefusal floors a
                  // missing one and caps a long one, so the account is always
                  // taken out of rotation briefly rather than hit again on the
                  // next turn - the daemon's pool numbers were shown stale.
                  const reset = quotaResetAt(namedByText ? result.error : result.text);
                  const servedBy = await servingAccount();
                  rememberQuotaRefusal(servedBy || failedOn, reset);

                  // A Gemini quota is the shared project bucket: every account
                  // is out of it at the same moment, so moving cannot help and
                  // each move re-primes the whole history - what blew the
                  // first-content timeout. Return the refusal as a clean
                  // failure instead of bouncing across accounts. Partner
                  // models keep their own per-account pool, so those still
                  // rotate below.
                  if (!modelUsesPartnerQuota(model)) return result;

                  // A refusal costs a whole generation per account, so only
                  // a few accounts are tried; the combo above has its own
                  // fallback when this one gives up.
                  quotaMoves += 1;
                  if (quotaMoves > MAX_QUOTA_MOVES) return result;

                  if (failedOn) tried.push(failedOn);

                  const moved = await moveToStandby(model, { exclude: tried });
                  if (!moved) return result;

                  // The account we moved to is in use now: a later move must
                  // not bounce back to it. Updating the route's pick keeps the
                  // next failure naming the account that really served.
                  if (!tried.includes(moved.email)) tried.push(moved.email);
                  currentAccount = { ...(currentAccount || {}), email: moved.email };

                  // The move is a change to the machine, so it is recorded
                  // the same way the account switch is.
                  await appendActivity({
                    at: new Date().toISOString(),
                    kind: '9router-chat',
                    model,
                    account: moved.email,
                    ok: true,
                    status: 200,
                    ms: 0,
                    quotaFallback: {
                      from: failedOn,
                      to: moved.email,
                      // The window the refused account named, so the log
                      // shows whether two accounts really share one.
                      resetAt: reset?.at ? new Date(reset.at).toISOString() : null,
                      reason: namedByText ? 'quota refusal' : 'account out of quota'
                    }
                  }).catch(() => {});
                }

                return lastResult;
              })()
                .then((result) => {
                  agentResult = result;
                  rememberAgentConversation(conversationKey, result.conversationId);
                  // The turn was delivered: the agent has now read up to the
                  // end of what the caller sent, so the next turn only sends
                  // what comes after it. A failed turn leaves the cursor
                  // where it was - resending is safe, skipping is not.
                  if (result?.ok) {
                    rememberAgentCursor(conversationKey, nextCursor(agentContents, { systemPrompt }));
                  }
                  // A text answer that arrived as one chunk still has to be
                  // written, because the agent may not have streamed it.
                  if (result.text && !isStream) return result;
                  finishStream(result);
                  return result;
                })
                .catch((error) => {
                  failStream(error);
                  throw error;
                });

              // In the streaming case nobody awaits this promise again: the
              // response was handed back and the frames are written as they
              // arrive. Without a handler the rethrow above would surface as
              // an unhandled rejection.
              if (isStream) agentPromise.catch(() => {});

              if (!isStream) {
                // The non-streaming path waits for the whole answer.
                const result = await agentPromise;
                const frames = agentResultToSseFrames(result).join('');
                const frameStream = new Response(frames).body;
                response = {
                  ok: result.ok,
                  status: result.ok ? 200 : result.status,
                  headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
                  text: async () => frames,
                  body: frameStream
                };
                // The send already happened inside the agent request.
                throw new AgentResponse(response);
              }

              response = {
                ok: true,
                status: 200,
                headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
                text: async () => agentResultToSseFrames(agentResult || {}).join(''),
                body: agentStream
              };
              // The send already happened inside the agent request.
              throw new AgentResponse(response);
            }

            // The account that answers the request is the account whose proxy
            // the traffic must leave through, so the exit address Google sees
            // stays tied to that account.
            const settings = await readSettings();
            const proxyTarget = proxyTargetForAccount(settings, creds.account);
            response = await gatewayPost({
              accessToken: creds.accessToken,
              signal,
              pathName: '/v1internal:streamGenerateContent?alt=sse',
              body: {
                project: proj,
                model,
                requestType: 'agent',
                userAgent: 'antigravity',
                requestId: `agent-${crypto.randomUUID()}`,
                request: payloadReq
              },
              proxyTarget
            });
            // The request is on its way now, so the gap is measured from
            // here. This is the moment that matters: the random delay in
            // front of it must not be able to shorten the limit.
            markAccountRequestSent(creds.account, { guard: rateGuard });
          } catch (err) {
            // The agent path hands the response back through an exception,
            // because the request left through a different call.
            if (err instanceof AgentResponse) {
              response = err.response;
            } else {
              // Nothing was streamed, so the account can be freed immediately.
              activeLease?.release();
              activeLease = null;
              throw err;
            }
          }
          if (signal.aborted || res.destroyed) {
            try { await response.body?.cancel(); } catch {}
            return null;
          }
          return response;
        };

        const openWithRotation = async () => {
          let lastNon200 = null;
          for (let rot = 0; rot < MAX_ACCOUNT_ROTATIONS; rot++) {
            const acctId = activeCreds.account?.id || activeCreds.account?.email || activeCreds.accessToken;
            const attemptStartedAt = Date.now();
            let resp;
            try {
              resp = await openUpstreamForCreds(activeCreds);
            } catch (err) {
              // The pool budget stopped the rotation on purpose. The client
              // gets the last non-2xx the pool produced, not a bare error,
              // because that response is the real upstream answer.
              if (err?.poolBudgetExhausted) {
                if (lastNon200) return lastNon200;
                return new Response(
                  JSON.stringify({ error: { message: err.message, code: 'pool_budget_exhausted' } }),
                  { status: 503, headers: { 'Content-Type': 'application/json' } }
                );
              }
              if (signal.aborted || res.destroyed || !isTransientNetworkError(err)) throw err;
              retryHistory.push({
                attempt: retryHistory.length + 1,
                account: activeCreds.account?.email || null,
                framesCount: 0,
                signaturePartsCount: 0,
                hasOutput: false,
                error: err.message
              });
              triedAccountIds.add(acctId);
              let nextCreds = null;
              try { nextCreds = await pickAccount(); } catch { nextCreds = null; }
              const nextId = nextCreds?.account?.id || nextCreds?.account?.email || nextCreds?.accessToken;
              if (!nextCreds || triedAccountIds.has(nextId)) {
                if (rot === 0) continue; // At least one network retry on the same account if single-account.
                throw err;
              }
              activeCreds = nextCreds;
              currentAccount = activeCreds.account;
              rememberAffinity(conversationKey, activeCreds.account);
              continue;
            }
            if (!resp) return null;

            if (resp.status === 200) {
              // Fire-and-forget: the write queue serializes vault updates and the
              // response must never wait on telemetry.
              void markLatency(activeCreds.account, Date.now() - attemptStartedAt);
            }

            if (resp.status === 403) {
              let errText = '';
              try { errText = await resp.text(); } catch { errText = 'Forbidden (403)'; }
              let payload = null;
              try { payload = JSON.parse(errText); } catch { payload = null; }
              const errorReason = extractErrorReason(payload)
                || (/TOS_VIOLATION/.test(errText) ? 'TOS_VIOLATION' : null)
                || (/VALIDATION_REQUIRED/.test(errText) ? 'VALIDATION_REQUIRED' : null);
              const validationRequired = errorReason === 'VALIDATION_REQUIRED';
              const tosViolation = errorReason === 'TOS_VIOLATION';

              // An account-level ban is account health, not authorization: record it and
              // move to a peer. Otherwise every later request retries a dead account and
              // the dashboard keeps calling it healthy.
              if (tosViolation) {
                await markProbe(activeCreds.account, { http: resp.status, reason: errorReason, model });
                retryHistory.push({
                  attempt: retryHistory.length + 1,
                  account: activeCreds.account?.email || null,
                  framesCount: 0,
                  signaturePartsCount: 0,
                  hasOutput: false,
                  error: 'Upstream returned HTTP 403 TOS_VIOLATION',
                  upstreamStatus: 403,
                  upstreamMessage: errText.slice(0, MAX_ERROR_BODY_CHARS),
                  tosViolation: true
                });
                lastNon200 = new Response(errText, { status: 403, headers: resp.headers });
                triedAccountIds.add(acctId);
                let nextCreds = null;
                try { nextCreds = await pickAccount(); } catch { nextCreds = null; }
                const nextId = nextCreds?.account?.id || nextCreds?.account?.email || nextCreds?.accessToken;
                if (!nextCreds || triedAccountIds.has(nextId)) return lastNon200;
                activeCreds = nextCreds;
                currentAccount = activeCreds.account;
                rememberAffinity(conversationKey, activeCreds.account);
                continue;
              }

              // A plain 403 is an authorization answer, not an account-health
              // signal: pass it through untouched instead of burning rotation.
              if (!validationRequired) return new Response(errText, { status: 403, headers: resp.headers });

              // Retrying the same token can never clear this gate, so flag the
              // account (the vault then stops selecting it) and try a peer.
              const verificationUrl = extractVerificationUrl(payload);
              await markVerificationRequired(activeCreds.account, model, verificationUrl);
              await markProbe(activeCreds.account, { http: resp.status, reason: errorReason, model });
              retryHistory.push({
                attempt: retryHistory.length + 1,
                account: activeCreds.account?.email || null,
                framesCount: 0,
                signaturePartsCount: 0,
                hasOutput: false,
                error: 'Upstream returned HTTP 403 VALIDATION_REQUIRED',
                upstreamStatus: 403,
                upstreamMessage: errText.slice(0, MAX_ERROR_BODY_CHARS),
                verificationRequired: true
              });
              lastNon200 = new Response(errText, { status: 403, headers: resp.headers });
              triedAccountIds.add(acctId);
              let nextCreds = null;
              try { nextCreds = await pickAccount(); } catch { nextCreds = null; }
              const nextId = nextCreds?.account?.id || nextCreds?.account?.email || nextCreds?.accessToken;
              if (!nextCreds || triedAccountIds.has(nextId)) return lastNon200;
              activeCreds = nextCreds;
              currentAccount = activeCreds.account;
              rememberAffinity(conversationKey, activeCreds.account);
              continue;
            }

            // Google answers 503 ("No capacity available for model ...") when the
            // backend pool behind the selected account is saturated. Waiting on the
            // same account just burns the client's connect timeout, so treat it as a
            // rotation signal like 429. Bounded by MAX_ACCOUNT_ROTATIONS.
            if (resp.status === 503) {
              let errText = '';
              try { errText = await resp.text(); } catch { errText = 'Service unavailable (503)'; }
              // No retryHistory entry here: when this 503 terminates a retry,
              // retryUpstream() records the attempt itself, and pushing twice makes
              // the trace report one more attempt than actually happened.
              lastNon200 = new Response(errText, { status: 503, headers: resp.headers });
              triedAccountIds.add(acctId);
              let nextCreds = null;
              try { nextCreds = await pickAccount(); } catch { nextCreds = null; }
              const nextId = nextCreds?.account?.id || nextCreds?.account?.email || nextCreds?.accessToken;
              if (!nextCreds || triedAccountIds.has(nextId)) return lastNon200;
              activeCreds = nextCreds;
              currentAccount = activeCreds.account;
              rememberAffinity(conversationKey, activeCreds.account);
              continue;
            }

            if (resp.status !== 429) return resp;

            let errText = '';
            try { errText = await resp.text(); } catch { errText = 'Rate limited (429)'; }
            const retryAfter = resp.headers?.get?.('retry-after') || null;
            // Classify before benching. A bare "RESOURCE_EXHAUSTED (e.g. check
            // quota)" is the generic Google throttle, not an account quota verdict:
            // it stays at 60s as it always did. Only a body that actually names
            // spent quota may bench an account for hours, and a capacity marker is
            // capped so a mislabelled long delay cannot delete a working account.
            const verdict = classify429(errText, retryAfter);
            const resetAtMs = verdict.resetAtMs;
            await markRateLimited(activeCreds.account, model, resetAtMs);
            retryHistory.push({
              attempt: retryHistory.length + 1,
              account: activeCreds.account?.email || null,
              framesCount: 0,
              signaturePartsCount: 0,
              hasOutput: false,
              error: 'Upstream returned HTTP 429',
              upstreamStatus: 429,
              upstreamMessage: errText.slice(0, MAX_ERROR_BODY_CHARS),
              quota429Kind: verdict.kind,
              cooldownMs: verdict.cooldownMs,
              cooldownClamped: verdict.clamped,
              resetAt: new Date(resetAtMs).toISOString()
            });
            lastNon200 = new Response(errText, { status: 429, headers: resp.headers });
            triedAccountIds.add(acctId);
            let nextCreds = null;
            try { nextCreds = await pickAccount(); } catch { nextCreds = null; }
            const nextId = nextCreds?.account?.id || nextCreds?.account?.email || nextCreds?.accessToken;
            if (!nextCreds || triedAccountIds.has(nextId)) return lastNon200;
            activeCreds = nextCreds;
            currentAccount = activeCreds.account;
            rememberAffinity(conversationKey, activeCreds.account);
          }
          return lastNon200;
        };

        // A retry can fail before it produces a single frame. Record that status
        // and body, otherwise the trace hides the real cause behind the original
        // disconnect error and only one attempt is visible.
        const retryUpstream = async (attempt) => {
          const retried = await openWithRotation();
          if (!retried) return null;
          if (retried.status !== 200) {
            let upstreamMessage;
            try { upstreamMessage = (await retried.text()).slice(0, MAX_ERROR_BODY_CHARS); }
            catch { upstreamMessage = 'Unable to read upstream error body'; }
            retryHistory.push({
              attempt: attempt + 2,
              account: currentAccount?.email || null,
              framesCount: 0,
              signaturePartsCount: 0,
              hasOutput: false,
              error: `Upstream retry returned HTTP ${retried.status}`,
              upstreamStatus: retried.status,
              upstreamMessage
            });
            throw Object.assign(
              new Error(`Upstream retry failed with HTTP ${retried.status}${upstreamMessage ? `: ${upstreamMessage}` : ''}`),
              { status: retried.status }
            );
          }
          return retried;
        };

        const response = await openWithRotation();
        clearEarlyHeaders();
        if (!response) { clearKeepalive(); return; }

        failureStatus = 502;
        if (response.status !== 200) {
          clearKeepalive();
          let errText;
          try { errText = await response.text(); } catch { errText = 'Unable to read upstream error body'; }
          ensureConnected();
          await recordConnectedActivity({
            kind: '9router-chat',
            model,
            account: agentServed ? await servingAccount(currentAccount?.email || null) : currentAccount?.email || null,
            ok: false,
            status: response.status,
            ms: Date.now() - startedAt,
            ...(budgetWaitedMs ? { budgetWaitedMs } : {}),
            ...(budgetClaimedAt ? { budgetClaimedAt: new Date(budgetClaimedAt).toISOString() } : {}),
            error: errText.slice(0, MAX_ERROR_BODY_CHARS),
            ...(retryHistory.length ? { upstreamTrace: { retries: retryHistory } } : {})
          });
          ensureConnected();
          const error = { message: errText.slice(0, 500), type: 'gateway_error', code: response.status };
          if (headersCommitted && isStream) {
            // Headers are already on the wire: the status line cannot change.
            res.end(`data: ${JSON.stringify({ error })}\n\ndata: [DONE]\n\n`);
          } else if (headersCommitted) {
            // Only the body can carry the failure now; the status line is spent.
            res.end(JSON.stringify({ error }));
          } else {
            res.writeHead(response.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error }));
          }
          return;
        }

        if (isStream) {
          clearEarlyHeaders();
          commitEarlyHeaders();

          let toolIndexes;
          let pendingToolCalls;
          let state;
          let reason;
          let currentResponse = response;

          const writeChunk = (delta, finish = null) => {
            ensureConnected();
            const chunk = {
              id: completionId,
              object: 'chat.completion.chunk',
              created,
              model,
              choices: [{ index: 0, delta, finish_reason: finish }]
            };
            res.write(`data: ${JSON.stringify(chunk)}\n\n`);
          };

          for (let attempt = 0; attempt < 3; attempt++) {
            toolIndexes = new Map();
            pendingToolCalls = new Map();
            state = { hasOutput: false, hasTools: false, usage: {}, framesCount: 0, thoughtPartsCount: 0, lastFrameSnippet: null };
            lastState = state;
            let emittedAnyChunk = false;
            try {
              for await (const payload of upstreamFrames(currentResponse.body, signal)) {
                ensureConnected();
                inspectFrame(payload, state);
                for (const event of parseGeminiStreamEvent(payload, toolIndexes, callIdSalt)) {
                  if (event.type === 'text') {
                    emittedAnyChunk = true;
                    writeChunk({ content: event.text });
                  } else if (event.type === 'reasoning') {
                    // The thinking panel of the client. It deliberately
                    // does not count as output: a disconnect right after
                    // thinking is retried, because a retried request is
                    // worth more than a half-empty answer - the retry may
                    // repeat the thinking text, which is cosmetic.
                    writeChunk({ reasoning_content: event.text });
                  } else if (event.type === 'tool_call') {
                    // Parser emits full argument snapshots, not appendable deltas.
                    // Keep only the latest snapshot per index until successful EOF.
                    const call = event.toolCall;
                    pendingToolCalls.set(call.index, { ...pendingToolCalls.get(call.index), ...call });
                  }
                }
              }
              ensureConnected();
              reason = finishReason(state);
              break;
            } catch (err) {
              if (signal.aborted || res.destroyed) throw err;
              retryHistory.push(summarizeAttemptState(attempt, state, err.message));
              const isPrematureNoOutputDisconnect = !emittedAnyChunk
                && !state.hasOutput
                && pendingToolCalls.size === 0
                && err.message === 'Upstream ended without a terminal finish reason';
              if (!isPrematureNoOutputDisconnect || attempt === 2) throw err;
              currentResponse = await retryUpstream(attempt);
              if (!currentResponse) return;
            }
          }

          for (const call of reason === 'tool_calls' ? pendingToolCalls.values() : []) {
            const name = call.function.name;
            writeChunk({ tool_calls: [{ ...call, function: { ...call.function, name: converted.nameMap?.get(name) || name } }] });
          }
          writeChunk({}, reason);
          if (body.stream_options?.include_usage) {
            res.write(`data: ${JSON.stringify({ id: completionId, object: 'chat.completion.chunk', created, model, choices: [], usage: openAIUsage(state.usage) })}\n\n`);
          }
          clearKeepalive();
          res.write('data: [DONE]\n\n');
          res.end();

          await recordConnectedActivity({
            kind: '9router-stream',
            model,
            account: agentServed ? await servingAccount(currentAccount?.email || null) : currentAccount?.email || null,
            ok: true,
            status: 200,
            ms: Date.now() - startedAt,
            // The streamed path recorded no token usage, so a streamed request
            // looked free in the activity log while the non-streamed path
            // reported it. That made the request mix impossible to read.
            inputTokens: state?.usage?.promptTokenCount ?? null,
            outputTokens: state?.usage?.candidatesTokenCount ?? null,
            totalTokens: state?.usage?.totalTokenCount ?? null,
            signatures: converted.signatureStats,
            ...(retryHistory.length ? { upstreamTrace: { retries: retryHistory } } : {})
          });
        } else {
          let state;
          let frames;
          let reason;
          let currentResponse = response;
          for (let attempt = 0; attempt < 3; attempt++) {
            state = { hasOutput: false, hasTools: false, usage: {}, framesCount: 0, thoughtPartsCount: 0, lastFrameSnippet: null };
            lastState = state;
            frames = [];
            try {
              for await (const payload of upstreamFrames(currentResponse.body, signal)) {
                ensureConnected();
                inspectFrame(payload, state);
                // Normalize multi-line SSE data for the converter's line-based input.
                frames.push(`data: ${JSON.stringify(JSON.parse(payload))}\n\n`);
              }
              ensureConnected();
              reason = finishReason(state);
              break;
            } catch (err) {
              if (signal.aborted || res.destroyed) throw err;
              retryHistory.push(summarizeAttemptState(attempt, state, err.message));
              const isPrematureNoOutputDisconnect = !state.hasOutput
                && err.message === 'Upstream ended without a terminal finish reason';
              if (!isPrematureNoOutputDisconnect || attempt === 2) throw err;
              currentResponse = await retryUpstream(attempt);
              if (!currentResponse) return;
            }
          }
          const parsed = convertGeminiResponse(frames.join(''), callIdSalt);
          for (const call of parsed.message.tool_calls || []) {
            call.function.name = converted.nameMap?.get(call.function.name) || call.function.name;
          }
          const usage = openAIUsage(state.usage);
          const promptTokens = usage.prompt_tokens;
          const completionTokens = usage.completion_tokens;

          const result = {
            id: completionId,
            object: 'chat.completion',
            created,
            model,
            choices: [
              {
                index: 0,
                message: parsed.message,
                finish_reason: reason
              }
            ],
            usage
          };

          ensureConnected();
          // The early commit may already have sent the 200 line; writing it a second
          // time throws ERR_HTTP_HEADERS_SENT and turns a good answer into a 502.
          if (!headersCommitted && !res.headersSent) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          }
          res.end(JSON.stringify(result));

          clearKeepalive();
          await recordConnectedActivity({
            kind: '9router-chat',
            model,
            account: agentServed ? await servingAccount(currentAccount?.email || null) : currentAccount?.email || null,
            ok: true,
            status: 200,
            ms: Date.now() - startedAt,
            ...(budgetWaitedMs ? { budgetWaitedMs } : {}),
            ...(budgetClaimedAt ? { budgetClaimedAt: new Date(budgetClaimedAt).toISOString() } : {}),
            inputTokens: promptTokens,
            outputTokens: completionTokens,
            totalTokens: usage.total_tokens,
            signatures: converted.signatureStats,
            ...(retryHistory.length ? { upstreamTrace: { retries: retryHistory } } : {})
          });
        }
      } catch (err) {
        clearEarlyHeaders();
        clearKeepalive();
        if (signal.aborted || res.destroyed) return;
        const status = err.status || failureStatus;
        const error = { message: err.message, type: status === 502 ? 'gateway_error' : 'api_error' };
        if (!res.writableEnded && !res.destroyed) {
          if ((headersCommitted || res.headersSent) && isStream) {
            res.end(`data: ${JSON.stringify({ error })}\n\ndata: [DONE]\n\n`);
          } else if (headersCommitted || res.headersSent) {
            // Only the body can carry the failure now; the status line is spent.
            res.end(JSON.stringify({ error }));
          } else {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error }));
          }
        }
        await recordConnectedActivity({
          kind: isStream ? '9router-stream' : '9router-chat',
          model,
          account: agentServed ? await servingAccount(currentAccount?.email || null) : currentAccount?.email || null,
          ok: false,
          status,
          ms: Date.now() - startedAt,
          error: err.message,
          ...(retryHistory.length || lastState ? {
            upstreamTrace: {
              retries: retryHistory,
              finalState: lastState ? summarizeAttemptState(retryHistory.length ? retryHistory.length - 1 : 0, lastState, err.message) : null
            }
          } : {})
        });
      } finally {
        // Covers every exit: stream EOF, error body read, network throw, client abort.
        clearEarlyHeaders();
        clearKeepalive();
        activeLease?.release();
        activeLease = null;
      }
    });
  };
}

export const handleOpenAIChat = createOpenAIChatHandler({ activeToken: globalActiveToken, gatewayPost, appendActivity, markRateLimited: persistRateLimit, markProbe: persistProbe });
