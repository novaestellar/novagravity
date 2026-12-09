import { handleStatus } from '../routes/status.mjs';
import { handleAction } from '../routes/actions.mjs';
import { handleOpenAIModels, handleOpenAIChat } from '../routes/openai.mjs';
import { handleMcpRequest } from '../routes/mcp.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';

export function createApp({ statusAdapter, actionAdapter, publicDir } = {}) {
  const pub = publicDir || path.resolve('public');

  return async function app(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');

    if (url.pathname === '/v1/models' && req.method === 'GET') {
      await handleOpenAIModels(req, res);
      return;
    }

    if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
      await handleOpenAIChat(req, res);
      return;
    }

    // The MCP server the agent calls to reach the caller's own tools. It
    // listens on its own port, so it is mounted here but served separately.
    if (url.pathname === '/mcp' || url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      let raw = '';
      req.on('data', (chunk) => { raw += chunk; });
      req.on('end', () => {
        handleMcpRequest(req, res, raw, {
          conversationKey: url.searchParams.get('conversation') || 'default'
        }).catch(() => {
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'mcp failed' }));
          }
        });
      });
      return;
    }

    if (url.pathname === '/api/health') {
      try {
        const s = await statusAdapter();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            dashboard: 'ok',
            plugin: s.available ? 'available' : 'unavailable',
            checkedAt: new Date().toISOString()
          })
        );
      } catch {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            dashboard: 'ok',
            plugin: 'unavailable',
            checkedAt: new Date().toISOString()
          })
        );
      }
      return;
    }

    if (url.pathname === '/api/status') {
      handleStatus(req, res, { statusAdapter });
      return;
    }

    if (url.pathname.startsWith('/api/action/') || url.pathname === '/oauth-callback') {
      await handleAction(req, res, { actionAdapter });
      return;
    }

    // Static asset fallback
    const targetFile = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const filePath = path.resolve(pub, targetFile);
    if (!filePath.startsWith(path.resolve(pub))) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }

    try {
      const data = await fs.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const MIME = {
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.ico': 'image/x-icon',
        '.woff2': 'font/woff2',
        '.woff': 'font/woff',
        '.map': 'application/json'
      };
      const mime = MIME[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not Found');
    }
  };
}
