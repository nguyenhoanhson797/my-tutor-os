# map/objects/product — product cluster

**Scope:** shipped product nouns: code, services, apps and sites people use or install. Not
per-file cards; each card is one durable product surface or service. Cards are `universe: live`
and build on the owning source under frozen product paths.

## Cards

| Card | Noun | State |
|---|---|---|
| `monolith-application.md` | product workspace (backend, web, tests, migrations) | verified 2026-12-15 |
| `backend-api-worker.md` | FastAPI API and background worker processes | verified 2026-12-15 |
| `platform-agent.md` | tutor/course-builder platform agent | verified 2026-12-15 |
| `web-app.md` | Next.js web application | verified 2026-12-15 |
| `desktop-app.md` | Windows Electron desktop shell | verified 2026-12-15 |
| `landing-site.md` | static public landing site | verified 2026-12-15 |
| `mail-relay.md` | standalone mail relay service | verified 2026-12-15 |

## Rules

- Follow `map/objects/CONTEXT.md` and `map/_meta/schema.md`. Product cards must cite the owning
  source file (`path:line`) and state the waterfall; they never duplicate `CONTEXT.md` rules or
  paste code.
- Paths are frozen: if you propose moving a product path, the card's **Hits** must list every
  referrer group (CI, check-pr, Docker/compose, desktop staging, path-based tests, agent
  manifest) first.
- Distinguish product code from exam map and legacy leftovers: `agent/` is not product code;
  `mytutoros/agents/` is legacy inside the product; `monolith/deploy` and `monolith/runtime`
  are factory contracts in other clusters.
- Update cards after source changes and mark `stale` when you cannot re-verify; regenerate
  `_index.md` with `python -I map/_tools/index.py map/objects/product`.
