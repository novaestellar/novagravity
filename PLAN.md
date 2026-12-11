# novagravity implementation entrypoint

Use only the reviewed implementation plan and spec below.

A previous exploratory plan in this location was superseded because it
proposed an independent OAuth client, direct vault writes, and unsupported
Google gateway calls.

- Approved design spec: `docs/superpowers/specs/2026-11-08-novagravity-dashboard-design.md`
- Approved implementation plan: `docs/superpowers/plans/2026-11-08-novagravity-dashboard.md`

> The `docs/` directory is **not tracked in this repository** - it holds the
> working documents, and they stay on the machine that wrote them. The
> pointers above are therefore local paths, not links that resolve for
> anyone who clones this. The parts of the work that matter to a reader -
> the security boundary, the agent path, the quota panel, the streaming - are
> documented in `README.md`.

## Security boundary

Use the official OpenCode/plugin account and request flows only. Never mutate
`antigravity-accounts.json`, never implement a refresh-token exchange, and
never render OAuth client secrets or one-time verification URLs.

The default agent path goes further and does not hold the credential at all:
the request is routed through the official Antigravity CLI, so the gateway
never sees a refresh token. See "凭证到底在哪条路上" in `README.md` for the
measurement that proves it.
