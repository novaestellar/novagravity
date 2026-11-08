# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Personal use by the local machine owner.

## Product Purpose

A local dashboard for managing and inspecting the OpenCode Antigravity account pool, checking model availability and quotas, and running controlled model checks/playground requests. Success means these operational tasks are visible and usable from a clear multi-page interface without relying on terminal commands for routine inspection.

## Positioning

A local-first companion dashboard for the official OpenCode Antigravity plugin, not an OAuth/token broker or replacement gateway.

## Operating Context

Runs on Windows and is accessed from the same machine through localhost. The user monitors Google Antigravity accounts and uses OpenCode with the installed Antigravity plugin.

## Capabilities and Constraints

- Product and project folder name: `novagravity`.
- The dashboard must not implement its own Google OAuth client or store/refresh raw OAuth credentials.
- Google account authentication and token lifecycle remain owned by the official OpenCode Antigravity plugin and its supported login flow.
- Dashboard binds to `127.0.0.1` only; no LAN or public access.
- Use a minimal, maintainable stack selected by the implementer.
- Display historical usage only when a real source records it; do not fabricate analytics.
- Existing exploratory dashboard files are not trusted as a secure implementation and may be replaced after reviewed design and plan.

## Brand Commitments

- Product name is lowercase `novagravity` for the folder and product identity.
- Adapt the NovaGemini dashboard's practical multi-page workbench patterns and visual language where suitable.
- Create a distinct gravity/orbit interpretation for the Nova family identity, including logo and favicon; do not copy NovaGemini's exact logo.

## Evidence on Hand

- Reference dashboard: `D:\Labs\novagemini\internal\app\admin_ui\index.html` and `app.css`.
- Reference icon and logo: `D:\Labs\novagemini\internal\app\admin_ui\icon-64.png` and `D:\Labs\novagemini\docs\logo.png`.
- Official plugin package is installed in the OpenCode cache; official account data is managed by the plugin.
- Existing `server.mjs` in this project contains a separate OAuth/token implementation and is explicitly not an approved source of truth.
- No real historical dashboard activity data source has been established yet.

## Product Principles

- Keep secrets and OAuth lifecycle with the official plugin.
- Prefer live, attributable gateway/account status over invented statistics.
- Make routine account, model, quota, and test workflows visible in dedicated pages.
- Keep the dashboard local-only.
