import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  getAccessToken,
  gatewayPost,
  activeAccount
} from '../data/antigravity.mjs';
import { appendActivity } from '../data/activity.mjs';
import { convertOpenAIChatRequest, convertGeminiResponse, parseGeminiStreamEvent, mapGeminiFinishReason } from './openai-conversion.mjs';

// OpenAI-compatible clients (9Router included) abort an upstream fetch when the
// response headers never arrive. Antigravity can think for a long time before its
// first SSE frame, so headers are committed after this grace period instead of
// waiting for the upstream response.
const DEFAULT_EARLY_HEADERS_MS = 5000;

const CONFIG_DIR = path.join(process.env.USERPROFILE || process.env.HOME, '.config', 'opencode');
const VAULT_FILE = path.join(CONFIG_DIR, 'antigravity-accounts.json');

async function activeToken() {
  const raw = await fs.readFile(VAULT_FILE, 'utf-8');
  const vault = JSON.parse(raw);
  const account = activeAccount(vault);
  if (!account?.refreshToken) throw new Error('No active account found in OpenCode vault.');
  const token = await getAccessToken(account.refreshToken);
  return { vault, account, accessToken: token.access_token };
}

export async function handleOpenAIModels(req, res) {
  try {
    const modelsFile = path.resolve('src/data/models-cache.json');
    const raw = await fs.readFile(modelsFile, 'utf-8');
    const cache = JSON.parse(raw);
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
    // A thinking-only frame can carry just a signature and then close the stream.
    // Counting those parts makes that exact disconnect visible in diagnostics.
    if (typeof part.thoughtSignature === 'string' && part.thoughtSignature.length
      && typeof part.text !== 'string' && part.functionCall === undefined) {
      state.signaturePartsCount = (state.signaturePartsCount || 0) + 1;
    }
    if (typeof part.text === 'string' && part.text.length && !part.thought) state.hasOutput = true;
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
  const earlyHeadersMs = Number.isFinite(dependencies.earlyHeadersMs) && dependencies.earlyHeadersMs >= 0
    ? dependencies.earlyHeadersMs
    : DEFAULT_EARLY_HEADERS_MS;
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
      const commitStreamHeaders = () => {
        if (headersCommitted || res.destroyed || res.writableEnded) return;
        headersCommitted = true;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        if (typeof res.flushHeaders === 'function') res.flushHeaders();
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
          try { commitStreamHeaders(); } catch { /* client left while waiting */ }
        }, earlyHeadersMs);
        earlyHeadersTimer.unref?.();
      }

      try {
        const { account, accessToken } = await activeToken();
        ensureConnected();
        const projectId = account.projectId || 'aicode-consumers';
        if (requestPayload.sessionId) {
          requestPayload.sessionId = requestPayload.sessionId.replace(':default:', `:${projectId}:`);
        }
        const openUpstream = async () => {
          const response = await gatewayPost({
            accessToken,
            signal,
            pathName: '/v1internal:streamGenerateContent?alt=sse',
            body: {
              project: projectId,
              model,
              requestType: 'agent',
              userAgent: 'antigravity',
              requestId: `agent-${crypto.randomUUID()}`,
              request: requestPayload
            }
          });
          if (signal.aborted || res.destroyed) {
            try { await response.body?.cancel(); } catch {}
            return null;
          }
          return response;
        };

        // A retry can fail before it produces a single frame. Record that status
        // and body, otherwise the trace hides the real cause behind the original
        // disconnect error and only one attempt is visible.
        const retryUpstream = async (attempt) => {
          const retried = await openUpstream();
          if (!retried) return null;
          if (retried.status !== 200) {
            let upstreamMessage;
            try { upstreamMessage = (await retried.text()).slice(0, 200); }
            catch { upstreamMessage = 'Unable to read upstream error body'; }
            retryHistory.push({
              attempt: attempt + 2,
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

        const response = await openUpstream();
        clearEarlyHeaders();
        if (!response) return;

        failureStatus = 502;
        if (response.status !== 200) {
          let errText;
          try { errText = await response.text(); } catch { errText = 'Unable to read upstream error body'; }
          ensureConnected();
          await recordConnectedActivity({
            kind: '9router-chat',
            model,
            account: account.email,
            ok: false,
            status: response.status,
            ms: Date.now() - startedAt,
            error: errText.slice(0, 200)
          });
          ensureConnected();
          const error = { message: errText.slice(0, 500), type: 'gateway_error', code: response.status };
          if (headersCommitted) {
            // Headers are already on the wire: the status line cannot change.
            res.end(`data: ${JSON.stringify({ error })}\n\n\n\n`);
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
          res.write('data: [DONE]\n\n');
          res.end();

          await recordConnectedActivity({
            kind: '9router-stream',
            model,
            account: account.email,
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

          await recordConnectedActivity({
            kind: '9router-chat',
            model,
            account: account.email,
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

export const handleOpenAIChat = createOpenAIChatHandler({ activeToken, gatewayPost, appendActivity });
