# MyTutorOS

The product is `monolith/application/`: a FastAPI API, an AI agent, a background worker and
a Next.js web app, run together on a developer machine with one command. Every change lands
there. The other top-level folders are tooling, docs, legacy code and history. Start at
[`AGENTS.md`](AGENTS.md) for routing; the [system map](map/AGENTS.md) says what each noun is
and what a change hits.

## Where things live

| Path | What it is |
|---|---|
| `monolith/application/` | THE PRODUCT: Python backend (API, worker, agent), Next.js web, migrations, tests ([contract](monolith/application/CONTEXT.md)) |
| `monolith/runtime/` | local run tooling and the pre-merge gate ([contract](monolith/runtime/CONTEXT.md)) |
| `monolith/deploy/` | production Compose stack, Caddy, Dockerfiles and deploy scripts ([contract](monolith/deploy/CONTEXT.md)) |
| `monolith/relay/` | standalone mail relay service ([contract](monolith/relay/CONTEXT.md)) |
| `desktop/` | Windows desktop app for the monolith ([contract](desktop/CONTEXT.md)) |
| `agent/` | agent exam/map folder: README, generated manifest, export tools ([contract](agent/CONTEXT.md)) |
| `docs/` | blueprint, contracts, operations, design, reference, evidence ([contract](docs/CONTEXT.md)) |
| `landing/` | static public landing site ([contract](landing/CONTEXT.md)) |
| `.github/` | CI workflows and audit allowlists ([contract](.github/CONTEXT.md)) |
| `map/` | system map: objects, processes, effects ([map/AGENTS.md](map/AGENTS.md)) |
| `_archive/` | archived dead material, kept for history, never built ([record](_archive/README.md)) |

## Run it

```powershell
pwsh monolith/runtime/mtos.ps1 start     # Docker deps, migrations, API, worker, web; opens the browser
pwsh monolith/runtime/mtos.ps1 status    # read-only: ports and missing platform.env names
pwsh monolith/runtime/mtos.ps1 restart   # reload only the API and worker on the checked-out code
pwsh monolith/runtime/mtos.ps1 stop
```

Run `restart` after pulling backend changes: `start` leaves running processes alone and would
keep serving the old code. Do not start the API, worker or web by hand. The app is at
`http://127.0.0.1:53000`; the provider key for the agent is saved in Settings -> AI & Models,
not in `platform.env`. First-time setup, ports, `platform.env` and logs are in
[`monolith/runtime/README.md`](monolith/runtime/README.md).

## Contributing

Branch from `main`, keep one concern per commit, and open a pull request. The checks in
[`.github/workflows/ci.yml`](.github/workflows/ci.yml) run on every pull request and must pass
before a change merges. [`AGENTS.md`](AGENTS.md) routes to each area contract; the product
agent is part of the monolith backend, not the root `agent/` folder (see
[`map/CONTEXT.md`](map/CONTEXT.md) for colliding names).

## Legacy and history

- `mytutoros-api/`, `mytutoros-agent/` and `mytutoros-web/` were the three-service split.
  They are **deleted from this checkout**; their separate GitHub repositories remain. Nothing in
  the product imports them, and the hub `.gitignore` still lists them so a stray copy from an old
  clone can never be committed here. New work does not go there.
- Legacy root `deploy/` was self-host and device-runtime files for those three child repos; it is
  archived at `_archive/deploy/` and not used. The monolith deploys from `monolith/deploy/`.
- `desktop/` is the Windows desktop app for the monolith (see [`desktop/README.md`](desktop/README.md)):
  it runs the monolith on this machine with its own ports and database, and updates itself from
  the public releases feed.

## Licence and upstream

MyTutorOS is distributed under the [Apache License 2.0](LICENSE), which covers
the work in this repository. `monolith/application/LICENSE` keeps the upstream
copyright notice unchanged and is not reworded here.

This product is a derivative of
[HKUDS/DeepTutor](https://github.com/HKUDS/DeepTutor), published under
Apache-2.0 and Copyright 2025 Data Intelligence Lab, The University of Hong
Kong. The recorded upstream baseline is tag `v1.7.0`
([`docs/reference/refs/SOURCE_REGISTER.md`](docs/reference/refs/SOURCE_REGISTER.md)).

### Changes from upstream

Apache-2.0 section 4(b) requires modified files to carry a notice that they were
changed. Almost every file in this tree differs from upstream; this section is
the project-wide notice of that, and the diff against the `v1.7.0` baseline is
the per-file record. The substantive changes:

- Rebranded as MyTutorOS: product name, visual identity, copy, themes,
  localisation strings and bundled assets.
- Split the tree into `monolith/application/` (the product: FastAPI API, agent,
  worker and Next.js web app) and `desktop/`, a Windows shell that runs the
  monolith locally with its own ports, database and updater.
- Added platform identity: accounts, sessions, organisations, roles and
  authorisation.
- Added the marketplace, course publishing and the creator studio.
- Added moderation, operations and account data export and deletion.
- Replaced the upstream deployment and runtime files with `monolith/deploy/`
  and `monolith/runtime/`.
- Renamed the Python package from `deeptutor` to `mytutoros` and moved it under
  `monolith/application/`.
- Removed the three-service split; those repositories remain separate and
  nothing here imports them.

Third-party components and their licences are listed in
[`monolith/application/THIRD_PARTY_NOTICES.md`](monolith/application/THIRD_PARTY_NOTICES.md)
and on the in-app `/licenses` page. Some of them are AGPL-3.0 (PyMuPDF in the
service, MinIO as the object store); read the notices before you distribute a
build.

## Docs

- Release path: [`docs/blueprint/18_ROADMAP_TO_REAL_USERS.md`](docs/blueprint/18_ROADMAP_TO_REAL_USERS.md)
- Product thesis: [`docs/blueprint/PROJECT_CHARTER.md`](docs/blueprint/PROJECT_CHARTER.md)
- System map: [`map/AGENTS.md`](map/AGENTS.md); shelf index: [`docs/CONTEXT.md`](docs/CONTEXT.md)
- CI runs on every pull request and on manual dispatch. Merging, tagging and deploying
  remain human decisions.

This section records the licence facts in this repository and is not legal
advice. Before distributing a build, read
[`monolith/application/THIRD_PARTY_NOTICES.md`](monolith/application/THIRD_PARTY_NOTICES.md):
the AGPL-3.0 components in it carry obligations that depend on what a build
includes and how it is served.
