# novagravity implementation entrypoint

Use only the reviewed implementation plan and spec below. The previous exploratory plan in this location was superseded because it proposed an independent OAuth client, direct vault writes, and unsupported Google gateway calls.

- Approved design spec: `docs/superpowers/specs/2026-11-08-novagravity-dashboard-design.md`
- Approved implementation plan: `docs/superpowers/plans/2026-11-08-novagravity-dashboard.md`

Security boundary: use official OpenCode/plugin account and request flows only. Never mutate `antigravity-accounts.json`, implement refresh-token exchange, or render OAuth client secrets or one-time verification URLs.
