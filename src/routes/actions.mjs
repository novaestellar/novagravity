import fs from 'node:fs/promises';
import path from 'node:path';
import { ANTIGRAVITY_CLIENT_ID, ANTIGRAVITY_CLIENT_SECRET, ANTIGRAVITY_ENDPOINT } from './constants.mjs';

async function getAccessToken(refreshToken) {
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: ANTIGRAVITY_CLIENT_ID,
      client_secret: ANTIGRAVITY_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    })
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Gagal refresh token Google: ${errText}`);
  }
  return await resp.json();
}

export async function handleAction(req, res, { actionAdapter }) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  const url = new URL(req.url, 'http://127.0.0.1');

  if (url.pathname === '/api/action/chat') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { model, prompt } = JSON.parse(body);
        const vaultPath = 'C:\\Users\\Design\\.config\\opencode\\antigravity-accounts.json';
        const rawVault = await fs.readFile(vaultPath, 'utf-8');
        const vault = JSON.parse(rawVault);
        const acc = vault.accounts?.[vault.activeIndex || 0];

        if (!acc?.refreshToken) {
          throw new Error('Tidak ada akun aktif di vault OpenCode.');
        }

        const tokenData = await getAccessToken(acc.refreshToken);
        const endpoint = `${ANTIGRAVITY_ENDPOINT}/v1internal:streamGenerateContent?alt=sse`;

        const testRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${tokenData.access_token}`,
            'Content-Type': 'application/json',
            'User-Agent': 'antigravity/hub/2.29.0 (aidev_client; os_type=windows; arch=x64)'
          },
          body: JSON.stringify({
            project: acc.projectId || 'aicode-consumers',
            model: model || 'gemini-3.8-flash-high',
            userAgent: 'antigravity',
            request: {
              contents: [{ role: 'user', parts: [{ text: prompt || 'Balas: OK' }] }]
            }
          })
        });

        const respText = await testRes.text();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          status: testRes.status,
          raw: respText.slice(0, 4000),
          model,
          account: acc.email
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  res.writeHead(501, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      available: false,
      handoff: 'Gunakan perintah resmi OpenCode `/ag` atau `opencode auth login google` di terminal untuk mengelola akun dan login.'
    })
  );
}
