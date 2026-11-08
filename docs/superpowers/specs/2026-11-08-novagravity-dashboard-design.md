# novagravity Local Operations Dashboard — Design Spec

## Status

Approved direction: Option A (Classic NovaGemini composition), with the actual NovaGemini visual language adapted and a distinct novagravity orbit identity. This spec is for user review before an implementation plan is written.

## Product Intent

`novagravity` is a personal, local-only companion dashboard for operating the OpenCode Antigravity plugin on Windows. Its primary job is to make the account pool, live model catalog, quota/reset status, and controlled model checks visible in dedicated work areas, without requiring terminal commands for routine inspection.

The dashboard is not an OAuth broker, token manager, replacement gateway, or source of invented usage analytics. Google authentication and token lifecycle remain owned by the official OpenCode Antigravity plugin.

## Confirmed Constraints

- Project/product naming is lowercase `novagravity`.
- Runtime is Windows, bound only to `127.0.0.1`.
- Dashboard remains a lightweight local web application; implementation stack is delegated to the implementer and should minimize operational dependencies.
- Google OAuth login must use the official plugin/OpenCode flow. Dashboard code must not contain a Google OAuth client secret, refresh access tokens, or write raw tokens.
- The official plugin's account data is sensitive and managed by the plugin. Dashboard may display only necessary, non-secret account fields and must not mutate its vault unless an official supported plugin interface provides that operation.
- Model Check / Playground requests are real gateway requests and can consume account quota; the interface must warn before execution.
- Historical statistics must have a real source. Do not imply historical usage tracking if only current quota snapshots exist.

## Visual Direction

### Source evidence

Adapt the existing NovaGemini admin interface rather than inventing a new unrelated visual system. Its source tokens in `D:\Labs\novagemini\internal\app\admin_ui\app.css` define a light, warm paper ground (`#FDFAF5`), white surfaces, lilac accent family (`#A78BE0`, `#8F6FD8`, `#6C4DBB`), sage/honey/coral/periwinkle state colors, rounded surfaces, soft shadows, Nunito body text and Quicksand display text. Its admin UI uses a collapsible left sidebar, topbar, KPI cards, tables, charts and purpose-specific pages.

### novagravity adaptation

Preserve the NovaGemini workbench grammar and readable operational density. Brand distinction is introduced through a gravity/orbit motif, a circular badge logo and favicon, and restrained indigo/lilac/cyan accents. Do not copy the NovaGemini mascot artwork verbatim; create a distinct, provenance-recorded gravity/orbit mark. Avoid the dark navy/cyan palette in the temporary composition sketch as it does not match the selected source design system.

### Approved composition

Option A is the selected structure:

- Collapsible left navigation with logo, clear page labels and current-page state.
- Topbar with page title, local service/gateway status, last refresh, and refresh action.
- Overview starts with truthful KPI cards: registered accounts, currently available model count, lowest known remaining quota (clearly marked as snapshot), and latest gateway check status.
- Main chart compares current remaining quota for selected high-value models/accounts. Show snapshot timestamp and reset times. Do not label this historical usage or imply a time-series unless persisted snapshots are implemented and their source/retention are explained.
- Account summary table below the chart shows account email (or privacy-masked presentation), enabled/verification state, selected status, project identifier only when safe/useful, and last-use information only if the plugin exposes it.

## Information Architecture

### 1. Overview

Purpose: answer “is the pool usable now, and what quota is available?”

- KPI strip for account count, model availability, lowest known remaining quota, and gateway status.
- Pipeline status view for OpenCode Desktop → official Antigravity plugin → Google Cloud Code gateway. It is a status/diagnostic illustration, not a claim that the dashboard proxies requests.
- Current quota chart with a per-account selector and selected model family filter.
- Compact account table and recent dashboard check outcomes, if locally recorded.

### 2. Accounts

Purpose: inspect and operate the account pool using supported plugin capabilities.

- List accounts with enabled/disabled/verification-required/selected states, without displaying credential material or device fingerprints that are not needed for the task.
- Add-account action invokes or instructs the official OpenCode `/ag` flow. If no supported integration API can safely invoke it, show exact next action and detect pool changes by rereading sanitized status data.
- Enable/disable, select, reauthenticate, delete and verification actions are exposed only if backed by an official supported plugin command/RPC. Otherwise they are explanatory controls disabled with a reason; never directly edit the vault as a workaround.
- No independent OAuth callback server.

### 3. Models & Quotas

Purpose: discover models available to the authenticated pool and inspect current quotas.

- Model catalog sourced from the official plugin's live/cache interface where possible.
- Search/filter by provider family and model capability; show exact model IDs, display names, supported reasoning variants where exposed, remaining quota and reset timestamp where returned.
- Refresh action calls a supported plugin operation. Display last successful refresh timestamp and honest error state.
- Account/model quota values are snapshots, not historical usage unless separately persisted.

### 4. Model Check / Playground

Purpose: run a deliberate real request against a selected model and inspect the result.

- Select account (or plugin-managed rotation only if the official interface supports it), model, and prompt.
- Before sending, show a clear confirmation warning that the request contacts Google and may consume quota.
- Show loading, cancellation if supported, success response, status code, request duration and sanitized error details. Never expose access/refresh tokens or raw authorization headers.
- Use the official OpenCode/plugin request path wherever possible. Do not recreate the plugin transport, signature handling, schema transforms, or quota rotation in this dashboard.

### 5. Activity / Diagnostics

Purpose: see actual dashboard operations, not fabricated provider usage.

- Record local UI actions such as refresh checks and model-check outcomes with timestamp, selected account/model, HTTP status and duration; exclude prompts by default and always exclude secrets.
- Be explicit that this is dashboard-local activity, not provider billing or comprehensive OpenCode request history.
- Retention is bounded and documented. If there is no supported safe store, show current-session results only.

### 6. Settings / About

Purpose: show local runtime configuration and provenance.

- Read-only local binding/port and plugin/package version where available.
- Explain official plugin ownership of credentials and account management.
- No controls that alter OpenCode global proxy configuration, restart shared services, or touch NovaGemini.

## Data and Integration Architecture

- `novagravity` backend serves static UI and a narrow localhost-only API.
- UI calls only same-origin local endpoints.
- Backend uses a dedicated adapter boundary for sanitized account/model/quota status. First preference is an official plugin RPC/API. If that is unavailable, expose read-only sanitized fields from the plugin-managed account file, excluding `refreshToken`, fingerprints, verification URLs containing one-time ticket data, and other secrets. No writes to the vault.
- Operations that mutate plugin account state or perform provider requests must route through documented/supported OpenCode plugin operations. If unavailable, surface the operation as “open OpenCode `/ag`” rather than implementing an unsupported protocol.
- A local activity store may record dashboard-local checks with no secrets. Do not store prompts unless the user explicitly opts into that later.
- CORS is not needed for same-origin UI/API; do not use wildcard CORS. Validate HTTP methods, request sizes, model/account identifiers and output escaping. Keep the listener on `127.0.0.1`.

## Logo, Icon and Assets

- Create a distinct novagravity circular badge mark based on the Nova family’s friendly round mascot language, but with a gravity/orbit/singularity symbol; do not reuse NovaGemini's exact dog artwork.
- Ship editable vector source (SVG) and a favicon at standard browser sizes. Include provenance for any generated raster assets and keep fonts local/self-hosted if bundled.
- Mark is secondary to task clarity in the operations dashboard; use in sidebar/header and favicon without enlarging into a promotional hero.

## Errors and States

- Empty account pool: explain that account setup occurs through official `/ag` login.
- Plugin unavailable or stale: distinguish local dashboard server health from plugin/OpenCode availability.
- Verification-required: show a safe status and official action path, but do not surface one-time Google verification ticket URLs by default.
- Quota unavailable: show “unknown/not refreshed”, not 100% or 0% by assumption.
- Rate limit/capacity/403: preserve status category and sanitized message; do not auto-retry in a way that could consume more quota or repeatedly trigger account verification.
- Disabled account: visibly exclude it from selection and report why where supported.

## Out of Scope

- Any browser-based custom OAuth implementation or direct credential/token mutation.
- Web UI served outside localhost.
- Billing estimates, provider-wide historical usage, or usage statistics not backed by real retained events.
- Proxy management, cookie pools, media gallery, or NovaGemini-specific functions.
- Auto-rotation policies that differ from the official plugin.

## Acceptance Criteria

1. The application and package are named lowercase `novagravity`; launch URL uses the selected unused 7000-range port and binds only to `127.0.0.1`.
2. The dashboard provides the six work areas above, with navigation and responsive desktop/mobile behavior.
3. No OAuth client secret, refresh token, access token, authorization header or one-time verification ticket is stored or returned by dashboard endpoints.
4. The dashboard never writes to `antigravity-accounts.json` and never implements refresh-token exchange.
5. Account/model/quota data are clearly labeled with source and freshness; unknown values are not fabricated.
6. Real Model Check/Playground sends only after the quota warning is acknowledged, using supported plugin/OpenCode behavior; otherwise the UI clearly tells the user to use the official flow.
7. NovaGemini style adaptation is evident from real source tokens and component grammar, with a distinct novagravity logo/favicon.
8. The UI includes meaningful loading, empty, stale, verification-required and gateway-error states.
9. Tests cover API sanitization, localhost binding, no vault writes, quota warning flow, unknown data and safe error rendering.

## Open Technical Decision

The installed `opencode-antigravity-auth@2.1.2` package exposes internal plugin/TUI integration, but this spec has not yet established a documented, stable external API for a separate dashboard to invoke account actions or send model requests. The implementation plan must verify available supported interfaces first. If none exist, v1 must keep account mutations and model execution delegated to OpenCode `/ag`/CLI and limit dashboard actions to read-only status plus navigation/instructions; do not reverse-engineer private runtime APIs.
