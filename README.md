# novagravity

A local-first companion dashboard for the official OpenCode Antigravity plugin (`opencode-antigravity-auth`).

## Overview
- **Name**: `novagravity`
- **Host**: `127.0.0.1:7155` (strictly localhost-bound)
- **Visual Identity**: Adapted from NovaGemini's clean operational workbench with distinct orbital gravity branding.
- **Security Boundary**: Read-only sanitized status adapter. OAuth tokens and credential lifecycles are exclusively handled by OpenCode's native `/ag` flow. No vault mutations or direct token exchanges.

## Architecture
- `server.mjs`: Local HTTP daemon binding to 127.0.0.1:7155.
- `src/http/app.mjs`: Strict same-origin routing and static asset serving.
- `src/data/plugin-status.mjs`: Sanitizer reading `antigravity-accounts.json` with recursive redaction of tokens and secrets.
- `public/`: Single Page Application with 6 distinct views: Overview, Accounts, Models & Quotas, Model Check, Activity, and Settings.

## Running Tests
```bash
npm test
```

## Running Dashboard
```bash
npm start
```
Buka browser Anda di: `http://127.0.0.1:7155`
