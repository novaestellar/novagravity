# novagravity specification entrypoint

This legacy root path is retained as a pointer so future work does not follow
superseded exploratory requirements.

The reviewed, approved specification is:

- `docs/superpowers/specs/2026-11-08-novagravity-dashboard-design.md`

> The `docs/` directory is **not tracked in this repository** - it holds the
> working documents, and they stay on the machine that wrote them. The
> pointer above is therefore a local path, not a link that resolves for
> anyone who clones this. What a reader needs - the product, the routes, the
> agent path, the quota panel, the streaming, the security boundary - is in
> `README.md`.

Read the specification before making product or architecture changes.

Google OAuth and credential lifecycle remain owned by the official OpenCode
Antigravity plugin. The dashboard is localhost-only and must not mutate the
account vault.
