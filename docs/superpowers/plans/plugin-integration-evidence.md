# OpenCode Antigravity Plugin Integration Evidence

Investigation conducted on 2026-11-08 for novagravity dashboard.

## Findings
1. Package inspection (`opencode-antigravity-auth@2.1.2`):
   - The package exports `{ AntigravityCLIOAuthPlugin, GoogleOAuthPlugin, authorizeAntigravity, exchangeAntigravity, default }`.
   - `dist/index.d.ts` exposes only plugin lifecycle hooks (`setup`, `server`) and raw OAuth helpers (`authorizeAntigravity`, `exchangeAntigravity`).
   - It does NOT export a public, supported external RPC client or HTTP control daemon for external apps to manipulate accounts or execute prompts without being inside the OpenCode host process.

2. Safety Decision:
   - Dashboard must NOT import internal plugin files, execute private RPC methods, or call Google endpoints with extracted tokens.
   - The adapter (`src/data/plugin-status.mjs`) is implemented strictly as a READ-ONLY sanitizer against the plugin-managed file (`antigravity-accounts.json`).
   - Vault writes are forbidden.
   - Account mutations and authentication actions in the UI must route as handoffs to the official OpenCode `/ag` command.
