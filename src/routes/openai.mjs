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
  extractVerificationUrl,
  recordAccountLatency,
  clearExpiredCooldowns,
  parseQuotaResetMs
} from '../data/antigravity.mjs';
import { appendActivity } from '../data/activity.mjs';
import { convertOpenAIChatRequest, convertGeminiResponse, parseGeminiStreamEvent, mapGeminiFinishReason } from './openai-conversion.mjs';

// OpenAI-compatible clients abort an outbound fetch when response headers never
// arrive. This deployment's 9Router drops the connection after 20s ("fetch
// connect timeout (reset after 20s)"), so headers must be committed well before
// that or long thinking turns die with a 502 that is really a client timeout.
// Committing too early masks real 429/403/503 answers as HTTP 200 SSE streams,
// but waiting until 10s still leaves room for fast failures to arrive as real
// status codes, while keepalives cover the rest of the thinking window.
const DEFAULT_EARLY_HEADERS_MS = 10_000;
const DEFAULT_KEEPALIVE_MS = 10_000;
const MAX_ACCOUNT_ROTATIONS = 7;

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

// Time-to-first-byte from Google feeds the latency ranking. Failures never reach
// this path, so a slow 429/503 cannot make a healthy account look bad.
async function persistLatency(account, ms) {
  if (!account || !Number.isFinite(ms) || ms <= 0) return;
  vaultWriteQueue = vaultWriteQueue.then(async () => {
    const vault = await readVault();
    recordAccountLatency(vault, account, ms);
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
const VAULT_FILE = path.join(CONFIG_DIR, 'antigravity-accounts.json');

async function readVault() {
  const raw = await fs.readFile(VAULT_FILE, 'utf-8');
  return JSON.parse(raw);
}

async function writeVault(vault) {
  const tmp = `${VAULT_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(vault, null, 2), 'utf-8');
  await fs.rename(tmp, VAULT_FILE);
}

async function globalActiveToken(model = '', excludeIds = new Set()) {
  const vault = await readVault();
  clearExpiredCooldowns(vault);
  const selected = selectActiveAccount(vault, model, { excludeIds });
  const account = selected?.account || activeAccount(vault, model);
  if (!account?.refreshToken) throw new Error('No active account found in OpenCode vault.');
  const token = await getAccessToken(account.refreshToken);
  return { vault, account, accessToken: token.access_token };
}

export async function handleOpenAIModels(req, res) {
  try {
    const modelsFile = path.resolve('src/data/models-cache.json');
    let cache;
    try {
      const raw = await fs.readFile(modelsFile, 'utf-8');
      cache = JSON.parse(raw);
    } catch {
      // models-cache.json is a runtime artifact and is deliberately untracked.
      // A fresh clone has no cache until someone refreshes the catalog, so an
      // empty list is the correct answer here, not a 500.
      cache = { models: [] };
    }
    const models = (cache.models || []).filter((m) => !m.disabled);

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
  if (frame.error || response.error) throw upstreamError('Upstream returned an error frame');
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
  const markRateLimited = typeof dependencies.markRateLimited === 'function'
    ? dependencies.markRateLimited
    : (activeToken === globalActiveToken ? persistRateLimit : async () => {});
  const markVerificationRequired = typeof dependencies.markVerificationRequired === 'function'
    ? dependencies.markVerificationRequired
    : (activeToken === globalActiveToken ? persistVerificationRequired : async () => {});
  const markLatency = typeof dependencies.markLatency === 'function'
    ? dependencies.markLatency
    : (activeToken === globalActiveToken ? persistLatency : async () => {});
  const earlyHeadersMs = Number.isFinite(dependencies.earlyHeadersMs) && dependencies.earlyHeadersMs >= 0
    ? dependencies.earlyHeadersMs
    : DEFAULT_EARLY_HEADERS_MS;
  const keepaliveMs = Number.isFinite(dependencies.keepaliveMs) && dependencies.keepaliveMs > 0
    ? dependencies.keepaliveMs
    : DEFAULT_KEEPALIVE_MS;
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
      const commitStreamHeaders = (sendKeepalive = false) => {
        if (!headersCommitted && !res.destroyed && !res.writableEnded) {
          headersCommitted = true;
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no'
          });
          if (typeof res.flushHeaders === 'function') res.flushHeaders();
        }
        if (sendKeepalive && headersCommitted && !res.destroyed && !res.writableEnded) {
          res.write(': keepalive\n\n');
        }
        if (!keepaliveTimer && headersCommitted && !res.destroyed && !res.writableEnded) {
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
      if (isStream) {
        earlyHeadersTimer = setTimeout(() => {
          earlyHeadersTimer = null;
          if (signal.aborted) return;
          try { commitStreamHeaders(true); } catch { /* client left while waiting */ }
        }, earlyHeadersMs);
        earlyHeadersTimer.unref?.();
      }

      let currentAccount = null;
      try {
        const triedAccountIds = new Set();
        const baseSessionId = requestPayload.sessionId;
        const pickAccount = async () => {
          const picked = await activeToken(model, triedAccountIds);
          ensureConnected();
          return picked;
        };

        let activeCreds = await pickAccount();
        currentAccount = activeCreds.account;

        const openUpstreamForCreds = async (creds) => {
          const proj = creds.account?.projectId || 'aicode-consumers';
          const payloadReq = baseSessionId
            ? { ...requestPayload, sessionId: baseSessionId.replace(':default:', `:${proj}:`) }
            : requestPayload;
          const response = await gatewayPost({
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
            }
          });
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
              const validationRequired = /VALIDATION_REQUIRED/.test(errText)
                || (Array.isArray(payload?.error?.details)
                  && payload.error.details.some((detail) => detail?.reason === 'VALIDATION_REQUIRED'));
              // A plain 403 is an authorization answer, not an account-health
              // signal: pass it through untouched instead of burning rotation.
              if (!validationRequired) return new Response(errText, { status: 403, headers: resp.headers });

              // Retrying the same token can never clear this gate, so flag the
              // account (the vault then stops selecting it) and try a peer.
              const verificationUrl = extractVerificationUrl(payload);
              await markVerificationRequired(activeCreds.account, model, verificationUrl);
              retryHistory.push({
                attempt: retryHistory.length + 1,
                account: activeCreds.account?.email || null,
                framesCount: 0,
                signaturePartsCount: 0,
                hasOutput: false,
                error: 'Upstream returned HTTP 403 VALIDATION_REQUIRED',
                upstreamStatus: 403,
                upstreamMessage: errText.slice(0, 200),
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
              continue;
            }

            if (resp.status !== 429) return resp;

            let errText = '';
            try { errText = await resp.text(); } catch { errText = 'Rate limited (429)'; }
            const retryAfter = resp.headers?.get?.('retry-after') || null;
            const resetAtMs = parseQuotaResetMs(errText, retryAfter);
            await markRateLimited(activeCreds.account, model, resetAtMs);
            retryHistory.push({
              attempt: retryHistory.length + 1,
              account: activeCreds.account?.email || null,
              framesCount: 0,
              signaturePartsCount: 0,
              hasOutput: false,
              error: 'Upstream returned HTTP 429',
              upstreamStatus: 429,
              upstreamMessage: errText.slice(0, 200),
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
            try { upstreamMessage = (await retried.text()).slice(0, 200); }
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
            account: currentAccount?.email || null,
            ok: false,
            status: response.status,
            ms: Date.now() - startedAt,
            error: errText.slice(0, 200),
            ...(retryHistory.length ? { upstreamTrace: { retries: retryHistory } } : {})
          });
          ensureConnected();
          const error = { message: errText.slice(0, 500), type: 'gateway_error', code: response.status };
          if (headersCommitted) {
            // Headers are already on the wire: the status line cannot change.
            res.end(`data: ${JSON.stringify({ error })}\n\ndata: [DONE]\n\n`);
          } else {
            res.writeHead(response.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error }));
          }
          return;
        }

        if (isStream) {
          clearEarlyHeaders();
          commitStreamHeaders();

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
            account: currentAccount?.email || null,
            ok: true,
            status: 200,
            ms: Date.now() - startedAt,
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
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result));

          clearKeepalive();
          await recordConnectedActivity({
            kind: '9router-chat',
            model,
            account: currentAccount?.email || null,
            ok: true,
            status: 200,
            ms: Date.now() - startedAt,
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
          if (headersCommitted || res.headersSent) {
            res.end(`data: ${JSON.stringify({ error })}\n\ndata: [DONE]\n\n`);
          } else {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error }));
          }
        }
        await recordConnectedActivity({
          kind: isStream ? '9router-stream' : '9router-chat',
          model,
          account: currentAccount?.email || null,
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
      }
    });
  };
}

export const handleOpenAIChat = createOpenAIChatHandler({ activeToken: globalActiveToken, gatewayPost, appendActivity, markRateLimited: persistRateLimit });
