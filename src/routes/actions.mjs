import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ANTIGRAVITY_CLIENT_ID, ANTIGRAVITY_CLIENT_SECRET, ANTIGRAVITY_ENDPOINT } from './constants.mjs';

const activeOAuthStates = new Map();
const VAULT_FILE = 'C:\\Users\\Design\\.config\\opencode\\antigravity-accounts.json';
const REDIRECT_URI = 'http://localhost:7155/oauth-callback';

function base64UrlEncode(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generatePkce() {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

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
    throw new Error(`Google token refresh failed: ${errText}`);
  }
  return await resp.json();
}

export async function handleAction(req, res, { actionAdapter }) {
  const url = new URL(req.url, 'http://127.0.0.1');

  // 1. Get Live Google Verification URL directly from inside novagravity
  if (url.pathname === '/api/action/get-verify-url' && req.method === 'GET') {
    try {
      const rawVault = await fs.readFile(VAULT_FILE, 'utf-8');
      const vault = JSON.parse(rawVault);
      const acc = vault.accounts?.[vault.activeIndex || 0];
      if (!acc?.refreshToken) {
        throw new Error('No account found in OpenCode vault.');
      }
      const tokenData = await getAccessToken(acc.refreshToken);
      const resAssist = await fetch(`${ANTIGRAVITY_ENDPOINT}/v1internal:loadCodeAssist`, {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + tokenData.access_token,
          'Content-Type': 'application/json',
          'User-Agent': 'antigravity/hub/2.29.0 (aidev_client; os_type=windows; arch=x64)'
        },
        body: JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' } })
      });
      const assistJson = await resAssist.json();
      const verifyUrl = assistJson.ineligibleTiers?.[0]?.validationUrl;

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        account: acc.email,
        verifyUrl: verifyUrl || null,
        status: verifyUrl ? 'needs_verification' : 'verified',
        tier: assistJson.currentTier?.name || 'standard',
        paidTier: assistJson.paidTier?.name || null
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // 2. Start Official Google OAuth from Dashboard
  if (url.pathname === '/api/action/oauth-start' && req.method === 'GET') {
    const pkce = generatePkce();
    const stateId = crypto.randomUUID();
    activeOAuthStates.set(stateId, pkce.verifier);

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', ANTIGRAVITY_CLIENT_ID);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('redirect_uri', REDIRECT_URI);
    authUrl.searchParams.set('scope', [
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://www.googleapis.com/auth/cloud-platform',
      'https://www.googleapis.com/auth/cclog',
      'https://www.googleapis.com/auth/experimentsandconfigs'
    ].join(' '));
    authUrl.searchParams.set('code_challenge', pkce.challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', stateId);
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'consent select_account');

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ url: authUrl.toString() }));
    return;
  }

  // 3. OAuth Callback handler
  if (url.pathname === '/oauth-callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const verifier = activeOAuthStates.get(state);

    if (!code || !verifier) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h3>OAuth Error: Invalid code or state expired. Please retry.</h3>');
      return;
    }

    try {
      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: ANTIGRAVITY_CLIENT_ID,
          client_secret: ANTIGRAVITY_CLIENT_SECRET,
          code,
          grant_type: 'authorization_code',
          redirect_uri: REDIRECT_URI,
          code_verifier: verifier
        })
      });

      const tokenData = await tokenResp.json();
      if (!tokenData.refresh_token) {
        throw new Error('Google did not provide a refresh token. Revoke access or use consent prompt.');
      }

      const userResp = await fetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const userInfo = await userResp.json();

      let vault = { version: 4, accounts: [], activeIndex: 0 };
      try {
        const rawVault = await fs.readFile(VAULT_FILE, 'utf-8');
        vault = JSON.parse(rawVault);
      } catch {
        // Vault file will be initialized
      }

      const existingIdx = vault.accounts.findIndex(a => a.email === userInfo.email);
      const newAccount = {
        id: crypto.randomBytes(12).toString('hex'),
        email: userInfo.email,
        refreshToken: tokenData.refresh_token,
        projectId: 'aicode-consumers',
        enabled: true,
        addedAt: Date.now(),
        lastUsed: 0
      };

      if (existingIdx !== -1) {
        vault.accounts[existingIdx] = { ...vault.accounts[existingIdx], ...newAccount };
      } else {
        vault.accounts.push(newAccount);
      }

      await fs.writeFile(VAULT_FILE, JSON.stringify(vault, null, 2), 'utf-8');
      activeOAuthStates.delete(state);

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`
        <!DOCTYPE html>
        <html>
        <head><title>novagravity auth success</title></head>
        <body style="font-family: -apple-system, sans-serif; background:#16121e; color:#f3effa; display:flex; justify-content:center; align-items:center; height:100vh; margin:0;">
          <div style="background:#221c2d; padding:32px; border-radius:14px; border:1px solid #2d253b; text-align:center; max-width:400px;">
            <h2 style="color:#8b6ad8; margin-top:0;">account connected</h2>
            <p style="color:#cfc6e0; font-size:14px;">account <b>${userInfo.email}</b> has been registered in the novagravity pool.</p>
            <p style="color:#9e94b5; font-size:13px;">you can close this tab and return to the dashboard.</p>
            <button onclick="window.close()" style="background:#8b6ad8; color:#fff; border:none; padding:10px 20px; border-radius:999px; cursor:pointer; font-weight:600; font-size:14px;">close tab</button>
          </div>
        </body>
        </html>
      `);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<h3>Failed to register account: ${err.message}</h3>`);
    }
    return;
  }

  // 4. Live Gateway Inference Testing
  if (url.pathname === '/api/action/chat' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { model, prompt } = JSON.parse(body);
        const rawVault = await fs.readFile(VAULT_FILE, 'utf-8');
        const vault = JSON.parse(rawVault);
        const acc = vault.accounts?.[vault.activeIndex || 0];

        if (!acc?.refreshToken) {
          throw new Error('No active account found in OpenCode vault.');
        }

        const tokenData = await getAccessToken(acc.refreshToken);
        const endpoint = `${ANTIGRAVITY_ENDPOINT}/v1internal:streamGenerateContent?alt=sse`;

        const testRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + tokenData.access_token,
            'Content-Type': 'application/json',
            'User-Agent': 'antigravity/hub/2.29.0 (aidev_client; os_type=windows; arch=x64)'
          },
          body: JSON.stringify({
            project: acc.projectId || 'aicode-consumers',
            model: model || 'gemini-3.8-flash-high',
            userAgent: 'antigravity',
            request: {
              contents: [{ role: 'user', parts: [{ text: prompt || 'Hello' }] }]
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
