import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  pluginBridge,
  getAccessToken,
  gatewayPost,
  extractJsonText,
  extractSseText,
  activeAccount
} from '../data/antigravity.mjs';
import { appendActivity } from '../data/activity.mjs';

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

function parseOpenAIMessages(messages = []) {
  const contents = [];
  let systemPrompt = '';

  for (const msg of messages) {
    const role = msg.role;
    let text = '';
    if (typeof msg.content === 'string') {
      text = msg.content;
    } else if (Array.isArray(msg.content)) {
      text = msg.content
        .map((part) => (typeof part === 'string' ? part : part?.text || ''))
        .join('\n');
    }

    if (role === 'system') {
      systemPrompt += (systemPrompt ? '\n\n' : '') + text;
    } else {
      const gRole = role === 'assistant' ? 'model' : 'user';
      if (systemPrompt && gRole === 'user') {
        text = `[System Instructions]\n${systemPrompt}\n\n[User Message]\n${text}`;
        systemPrompt = '';
      }
      contents.push({ role: gRole, parts: [{ text }] });
    }
  }

  if (systemPrompt && contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: `[System Instructions]\n${systemPrompt}` }] });
  }

  return contents;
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

export async function handleOpenAIChat(req, res) {
  let bodyStr = '';
  req.on('data', (chunk) => (bodyStr += chunk));
  req.on('end', async () => {
    const startedAt = Date.now();
    let body = {};
    try {
      body = JSON.parse(bodyStr || '{}');
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Invalid JSON body', type: 'invalid_request_error' } }));
      return;
    }

    let model = String(body.model || 'gemini-3.8-flash-high');
    if (model.startsWith('grav/')) model = model.slice(5);

    const isStream = Boolean(body.stream);
    const temperature = typeof body.temperature === 'number' ? body.temperature : 0.4;
    const maxTokens = typeof body.max_tokens === 'number' ? body.max_tokens : 2048;

    const contents = parseOpenAIMessages(body.messages || []);
    const completionId = `chatcmpl-${crypto.randomBytes(12).toString('hex')}`;
    const created = Math.floor(Date.now() / 1000);

    try {
      const { account, accessToken } = await activeToken();
      const response = await gatewayPost({
        accessToken,
        pathName: '/v1internal:streamGenerateContent?alt=sse',
        body: {
          project: account.projectId || 'aicode-consumers',
          model,
          userAgent: 'antigravity',
          request: {
            contents,
            generationConfig: {
              temperature,
              maxOutputTokens: maxTokens
            }
          }
        }
      });

      if (!response.ok) {
        const errText = await response.text();
        await appendActivity({
          kind: '9router-chat',
          model,
          account: account.email,
          ok: false,
          status: response.status,
          ms: Date.now() - startedAt,
          error: errText.slice(0, 200)
        });
        res.writeHead(response.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: errText.slice(0, 500), type: 'gateway_error', code: response.status } }));
        return;
      }

      if (isStream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        if (typeof res.flushHeaders === 'function') res.flushHeaders();

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              const parsed = JSON.parse(payload);
              const resp = parsed.response || parsed;
              const candidates = resp.candidates || [];
              let partText = '';
              for (const cand of candidates) {
                for (const part of cand.content?.parts || []) {
                  if (typeof part.text === 'string' && !part.thought) {
                    partText += part.text;
                  }
                }
              }
              if (partText) {
                const chunk = {
                  id: completionId,
                  object: 'chat.completion.chunk',
                  created,
                  model,
                  choices: [
                    {
                      index: 0,
                      delta: { content: partText },
                      finish_reason: null
                    }
                  ]
                };
                res.write(`data: ${JSON.stringify(chunk)}\n\n`);
              }
            } catch {}
          }
        }

        const finalChunk = {
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
        };
        res.write(`data: ${JSON.stringify(finalChunk)}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();

        await appendActivity({
          kind: '9router-stream',
          model,
          account: account.email,
          ok: true,
          status: 200,
          ms: Date.now() - startedAt
        });
      } else {
        const raw = await response.text();
        const contentType = response.headers.get('content-type') || '';
        const parsed = contentType.includes('event-stream') || raw.startsWith('data:')
          ? extractSseText(raw)
          : extractJsonText(raw);
        const promptTokens = parsed.usage?.promptTokenCount || 0;
        const completionTokens = parsed.usage?.candidatesTokenCount || 0;

        const result = {
          id: completionId,
          object: 'chat.completion',
          created,
          model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: parsed.text || '' },
              finish_reason: 'stop'
            }
          ],
          usage: {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens
          }
        };

        await appendActivity({
          kind: '9router-chat',
          model,
          account: account.email,
          ok: true,
          status: 200,
          ms: Date.now() - startedAt,
          inputTokens: promptTokens,
          outputTokens: completionTokens,
          totalTokens: promptTokens + completionTokens
        });

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      }
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: err.message, type: 'api_error' } }));
    }
  });
}
