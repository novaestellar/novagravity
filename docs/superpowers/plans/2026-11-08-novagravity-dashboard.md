# novagravity Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the exploratory dashboard with a secure local-only novagravity workbench adapted from NovaGemini, with truthful account/model/quota status, diagnostics, and safe model checks where an official supported integration exists.

**Architecture:** Keep a small Node.js local HTTP server bound to `127.0.0.1`, split its route handlers and sanitized data adapter from static UI assets, and keep all Google OAuth/token lifecycle inside OpenCode's official plugin. First verify a stable supported plugin integration surface; if none exists, ship read-only sanitized status plus `/ag` handoff and do not reverse-engineer private interfaces.

**Tech Stack:** Node.js built-in HTTP/filesystem APIs; static HTML/CSS/JavaScript; locally bundled NovaGemini-compatible fonts and Chart.js only if needed; Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-11-08-novagravity-dashboard-design.md`

## Global Constraints

- Product and project name: `novagravity`.
- Bind only to `127.0.0.1`.
- Google OAuth login must use the official plugin/OpenCode flow.
- Dashboard code must not contain a Google OAuth client secret, refresh access tokens, or write raw tokens.
- The dashboard never writes to `antigravity-accounts.json` and never implements refresh-token exchange.
- Real Model Check/Playground requests can consume quota and require user acknowledgment before sending.
- Historical statistics must have a real source; do not imply historical usage tracking if only current quota snapshots exist.
- No wildcard CORS for same-origin UI/API.
- Keep NovaGemini unchanged; adapt its documented visual system and assets by copying permitted font/icon assets into novagravity with provenance.
- Use lowercase product name `novagravity` in UI/package/runtime labels.

## Review Focus

- Plugin interface is undocumented/private: prove only supported interfaces are used; if none, retain read-only adapter and `/ag` handoff.
- Malformed or unexpected vault JSON: return a safe degraded/unknown state without logging or rendering secrets.
- Verification status contains one-time Google ticket URLs: never return those values to the browser.
- OAuth/token-looking fields appear in nested metadata: recursively omit credentials, fingerprints and sensitive URLs from all API responses.
- Gateway errors contain payloads/prompts or authorization data: sanitize before returning or recording diagnostics.

---

## File Structure

- `package.json`: lowercase product metadata, test/start scripts, no unnecessary dependencies.
- `server.mjs`: process startup and localhost binding only.
- `src/http/app.mjs`: route registration, same-origin policy, JSON/body limits, response helpers.
- `src/data/plugin-status.mjs`: read-only plugin status adapter; recursive secret-field filtering and schema validation.
- `src/data/activity-store.mjs`: bounded dashboard-local diagnostic records, if retained storage is implemented.
- `src/routes/status.mjs`: health, accounts, models, quota snapshot endpoints.
- `src/routes/actions.mjs`: supported OpenCode/plugin handoff and model-check endpoints; absent integration means explicit unavailable response, not custom protocol.
- `public/index.html`: application shell and page mount points.
- `public/assets/app.css`: NovaGemini-derived styles translated to novagravity tokens and responsive layout.
- `public/assets/app.js`: router, rendering, actions, client-side state and request warning flow.
- `public/assets/brand/novagravity-mark.svg`: distinct orbit badge artwork with source/prompt provenance.
- `public/assets/brand/favicon.svg`: favicon derived from mark.
- `public/assets/fonts/`: locally served Nunito/Quicksand files copied from NovaGemini with license/provenance check.
- `tests/plugin-status.test.mjs`: sanitization and data-state tests.
- `tests/http.test.mjs`: localhost/API/security behavior tests.
- `tests/ui.test.mjs`: page navigation, quota warning, empty/stale/error states.

---

### Task 1: Establish Safe Plugin Integration Boundary

**Files:**
- Modify: `package.json`
- Create: `src/data/plugin-status.mjs`
- Create: `tests/plugin-status.test.mjs`

**Interfaces:**
- Produces: `readPluginStatus({ configDir }) -> Promise<{ available:boolean, accounts:Array<SafeAccount>, models:Array<SafeModel>, source:string, checkedAt:string, warning?:string }>`.
- `SafeAccount` permits only `id`, `email`, `enabled`, `selected`, `verificationRequired`, `addedAt`, `lastUsed`, `projectId` when present and safe.
- `SafeModel` permits only `id`, `displayName`, `remainingFraction`, `resetTime`, `maxOutputTokens`, `family` when present.

- [ ] **Step 1: Write tests** named `readPluginStatus_masks_secret_fields_recursively`, `readPluginStatus_omits_verification_ticket_urls`, `readPluginStatus_returns_unknown_on_invalid_json`, and `readPluginStatus_never_mutates_source_file`.
- [ ] **Step 2: Run tests and verify failure** with `node --test tests/plugin-status.test.mjs`.
- [ ] **Step 3: Verify official integration capability** by inspecting installed package public exports and official docs/README. Record evidence in `docs/superpowers/plans/plugin-integration-evidence.md`. Use only public documented APIs. If no stable API exists, implement the adapter read-only against plugin-managed status data and mark actions as OpenCode handoffs; do not invoke private TUI RPC or recreate network behavior.
- [ ] **Step 4: Implement the sanitized adapter** and make redaction recursive for keys matching token, secret, authorization, fingerprint, verification URL/ticket patterns.
- [ ] **Step 5: Run tests and verify pass** with `node --test tests/plugin-status.test.mjs`.

### Task 2: Local HTTP API and Runtime Guardrails

**Files:**
- Create: `src/http/app.mjs`
- Create: `src/routes/status.mjs`
- Create: `src/routes/actions.mjs`
- Modify: `server.mjs`
- Create: `tests/http.test.mjs`

**Interfaces:**
- `createApp({ statusAdapter, actionAdapter }) -> http.Server`.
- `GET /api/health` returns `{ dashboard:'ok', plugin:'available'|'unavailable'|'unknown', checkedAt }`.
- `GET /api/status` returns the sanitized `readPluginStatus` result.
- `GET /api/activity` returns only bounded dashboard-local check metadata, never prompts by default.
- Action endpoints must return `501` with an explicit official-flow handoff if no documented adapter is available.

- [ ] **Step 1: Write tests** `server_binds_to_loopback_only`, `api_status_redacts_secrets`, `api_rejects_oversized_or_invalid_request`, `no_wildcard_cors_header`, `unavailable_action_returns_official_flow_handoff`, and `health_distinguishes_dashboard_from_plugin`.
- [ ] **Step 2: Run and verify failing tests** using `node --test tests/http.test.mjs`.
- [ ] **Step 3: Implement bounded JSON parsing**, same-origin static/API service, no wildcard CORS, safe response headers, and 127.0.0.1-only listener.
- [ ] **Step 4: Add activity persistence only if implemented with a bounded local JSONL/SQLite store**; do not store prompt text or secrets, cap retained records at 500, and expose a clear operation only for dashboard-local records.
- [ ] **Step 5: Run tests and verify pass** using `node --test tests/http.test.mjs`.

### Task 3: NovaGemini-Derived Design System and Brand Assets

**Files:**
- Create: `public/assets/app.css`
- Create: `public/assets/brand/novagravity-mark.svg`
- Create: `public/assets/brand/favicon.svg`
- Create: `public/assets/fonts/Nunito-latin.woff2`
- Create: `public/assets/fonts/Quicksand-latin.woff2`
- Create: `docs/design/asset-provenance.md`
- Create: `tests/ui.test.mjs`

**Interfaces:**
- CSS tokens use NovaGemini light paper/surface base, lilac primary accent, sage/honey/coral/periwinkle semantic states, rounded cards and soft shadow language.
- Logo is distinct from NovaGemini source art; mark is orbit/gravity themed, authored as editable SVG.

- [ ] **Step 1: Add UI tests** `renders_lowercase_product_brand`, `renders_local_favicon`, and `uses_operable_focus_and_contrast_states`.
- [ ] **Step 2: Run UI tests and verify failure** with `node --test tests/ui.test.mjs`.
- [ ] **Step 3: Copy locally licensed fonts and record attribution/license evidence** from NovaGemini's bundled assets; do not load fonts from external CDN.
- [ ] **Step 4: Implement design tokens, responsive breakpoints, keyboard focus states and orbit badge/favicon SVGs** using the approved Option A composition and source NovaGemini tokens.
- [ ] **Step 5: Run detector** `C:\Users\Design\.config\opencode\skills\impeccable\scripts\impeccable.cmd detect --json public/index.html public/assets/app.css public/assets/brand/novagravity-mark.svg public/assets/brand/favicon.svg` after files exist; fix material findings.

### Task 4: App Shell and Overview Page

**Files:**
- Create: `public/index.html`
- Create: `public/assets/app.js`
- Modify: `public/assets/app.css`
- Modify: `tests/ui.test.mjs`

**Interfaces:**
- Client `api.getStatus()` calls `GET /api/status`.
- Client `api.getHealth()` calls `GET /api/health`.
- UI router supports `overview`, `accounts`, `models`, `playground`, `activity`, `settings`.

- [ ] **Step 1: Add tests** `overview_shows_truthful_snapshot_labels`, `empty_pool_links_to_official_ag_flow`, `stale_quota_renders_unknown_not_zero_or_full`, `gateway_error_is_sanitized`, and `nav_routes_all_six_pages`.
- [ ] **Step 2: Run UI tests and verify failure** with `node --test tests/ui.test.mjs`.
- [ ] **Step 3: Implement NovaGemini-like collapsible sidebar, topbar, KPI row, current snapshot chart and account summary table**. Chart data labels must include source/freshness and must not suggest historical time series without stored snapshots.
- [ ] **Step 4: Implement empty/loading/stale/error/verification-required states** with no one-time verification URL rendering.
- [ ] **Step 5: Run UI tests and verify pass** with `node --test tests/ui.test.mjs`.

### Task 5: Accounts, Models & Quotas Pages

**Files:**
- Modify: `public/index.html`
- Modify: `public/assets/app.js`
- Modify: `public/assets/app.css`
- Modify: `tests/ui.test.mjs`

**Interfaces:**
- Accounts and model pages consume only `GET /api/status`.
- Any action absent a supported adapter is rendered as an official OpenCode `/ag` handoff with explanatory status; no vault mutations.

- [ ] **Step 1: Add tests** `account_table_never_renders_secrets`, `account_actions_handoff_when_unsupported`, `model_filter_searches_catalog`, `quota_reset_is_formatted_and_unknown_is_explicit`, and `refresh_shows_last_checked_time`.
- [ ] **Step 2: Run tests and verify failure** with `node --test tests/ui.test.mjs`.
- [ ] **Step 3: Implement account list/details with enabled/selected/verification states and supported action affordances only**.
- [ ] **Step 4: Implement model catalog search/family filters, quota bars, reset timestamp/countdown and refresh state**.
- [ ] **Step 5: Run tests and verify pass** with `node --test tests/ui.test.mjs`.

### Task 6: Playground / Model Check and Activity Page

**Files:**
- Modify: `src/routes/actions.mjs`
- Modify: `public/index.html`
- Modify: `public/assets/app.js`
- Modify: `public/assets/app.css`
- Modify: `tests/http.test.mjs`
- Modify: `tests/ui.test.mjs`

**Interfaces:**
- `actionAdapter.runModelCheck` exists only if an official supported OpenCode/plugin API is proven in Task 1; signature `({ accountId?:string, modelId:string, prompt:string, acknowledgeQuotaUse:boolean }) -> Promise<{ status:number, durationMs:number, output?:string, errorCategory?:string, safeMessage?:string }>`.
- Otherwise server returns `{ available:false, handoff:'Open OpenCode and use the official /ag or model command.' }` with status 501.

- [ ] **Step 1: Add tests** `model_check_requires_quota_acknowledgment`, `model_check_never_returns_auth_headers`, `unsupported_model_check_returns_handoff`, `activity_excludes_prompt_and_secrets`, and `failed_check_does_not_auto_retry`.
- [ ] **Step 2: Run tests and verify failure** with `node --test tests/http.test.mjs tests/ui.test.mjs`.
- [ ] **Step 3: Implement the supported adapter or explicit handoff**, never a custom Google client/token exchange.
- [ ] **Step 4: Implement quota-use confirmation, response/status/duration view, safe error categories, and activity list**.
- [ ] **Step 5: Run focused tests and verify pass** with `node --test tests/http.test.mjs tests/ui.test.mjs`.

### Task 7: Settings, Responsive Verification and Security Review

**Files:**
- Modify: `public/index.html`
- Modify: `public/assets/app.js`
- Modify: `public/assets/app.css`
- Create: `README.md`
- Modify: tests as needed

- [ ] **Step 1: Add tests** `settings_discloses_local_only_and_plugin_credential_ownership`, `mobile_navigation_remains_usable`, and `no_secret_pattern_in_client_assets_or_api_fixtures`.
- [ ] **Step 2: Run full test suite** with `node --test` and confirm every test passes.
- [ ] **Step 3: Inspect UI at 1440px desktop and 390px mobile**, covering overview and at least one data/error page; fix overflow, clipping, unreadable contrast and focus issues in one batch.
- [ ] **Step 4: Run design detector once** on all changed UI assets and fix mechanical findings.
- [ ] **Step 5: Verify runtime** with `npm start`, `netstat` confirming only `127.0.0.1:<selected 7000-range port>`, `GET /api/health`, and `GET /api/status`; do not test with real inference without user-initiated explicit click/confirmation.
- [ ] **Step 6: Review credential boundary** by searching source/client bundles/API fixtures for OAuth client secret, refresh/access token handling and vault write calls; expected result: none.

---

## Self-Review

- Spec coverage: tasks 1-2 cover integration/security; task 3 covers source design adaptation and assets; task 4 covers overview/pipeline; task 5 covers account/model/quota; task 6 covers warned model check/activity; task 7 covers settings, responsive states and verification.
- Dependency caveat: Task 1 must be completed before Tasks 2 and 6 finalize operation endpoints. No unsupported plugin internals may be used to satisfy the UI feature list.
- Review Focus tests are assigned to Tasks 1, 2, 4 and 6.
- Plan is implementation-sized; it does not prescribe the exact code body beyond stable interfaces and tests.
