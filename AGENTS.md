# MyTutorOS

Product code lives in `monolith/application/` (FastAPI API, agent, worker, Next.js web),
shipped through `monolith/deploy/` and run locally through `monolith/runtime/`. `desktop/` is the
Windows app, `monolith/relay/` the mail relay, `landing/` the public site. Changes enter by pull
request and leave through the pre-merge gate and releases.

## Where things live

| Path | What it holds | Contract |
|---|---|---|
| `monolith/application/` | product backend, web, tests, migrations | [`CONTEXT.md`](monolith/application/CONTEXT.md) |
| `monolith/application/web/` | Next.js web app | [`CONTEXT.md`](monolith/application/web/CONTEXT.md) |
| `monolith/application/tests/` | pytest suite and path guards | [`CONTEXT.md`](monolith/application/tests/CONTEXT.md) |
| `monolith/runtime/` | local stack and pre-merge gate | [`CONTEXT.md`](monolith/runtime/CONTEXT.md) |
| `monolith/deploy/` | production stack | [`CONTEXT.md`](monolith/deploy/CONTEXT.md) |
| `monolith/relay/` | mail relay service | [`CONTEXT.md`](monolith/relay/CONTEXT.md) |
| `desktop/` | Windows desktop app | [`CONTEXT.md`](desktop/CONTEXT.md) |
| `agent/` | agent manifest map and export | [`CONTEXT.md`](agent/CONTEXT.md) |
| `docs/` | blueprint, contracts, operations, evidence | [`CONTEXT.md`](docs/CONTEXT.md) |
| `landing/` | public static site | [`CONTEXT.md`](landing/CONTEXT.md) |
| `.github/` | CI workflows and checks | [`CONTEXT.md`](.github/CONTEXT.md) |
| `map/` | system map: objects, processes, effects | [`map/AGENTS.md`](map/AGENTS.md) |
| `_archive/` | archived dead material, never deleted | [`_archive/README.md`](_archive/README.md) |

## Route by task

| If | Go to | Stop at |
|---|---|---|
| I am new or asking “what is this / what moves?” | [`map/AGENTS.md`](map/AGENTS.md) | the effect card's Hits / Does not hit |
| I am changing product code or tests | [`monolith/application/CONTEXT.md`](monolith/application/CONTEXT.md) | `check-pr` on the PR head + `ci.yml` |
| I am changing web UI | [`monolith/application/web/CONTEXT.md`](monolith/application/web/CONTEXT.md) | `npm run check` in `monolith/application/web` |
| I am running or debugging the local stack | [`monolith/runtime/CONTEXT.md`](monolith/runtime/CONTEXT.md) | `mtos.ps1 status` |
| I am changing deploy, desktop, landing or relay | that area's `CONTEXT.md` | its named check |
| I need docs, contracts or evidence | [`docs/CONTEXT.md`](docs/CONTEXT.md) | the shelf's contract/index |
| I need the change-impact index | [`map/effects/CONTEXT.md`](map/effects/CONTEXT.md) | open the cards it names |

## Rules that never move

- Never print values from `platform.env` or commit secrets. See [`SECURITY.md`](SECURITY.md).
- Do not start API/worker/web by hand; use `monolith/runtime/mtos.ps1` (`start`/`restart`).
- A change merges only after `check-pr` passes on its head and the checks in
  [`.github/workflows/ci.yml`](.github/workflows/ci.yml) pass.
- Licence and third-party notices: [`LICENSE`](LICENSE),
  [`monolith/application/THIRD_PARTY_NOTICES.md`](monolith/application/THIRD_PARTY_NOTICES.md).
