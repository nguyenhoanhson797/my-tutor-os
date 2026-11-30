# MyTutorOS

The product is `monolith/application/`: a FastAPI API, an AI agent, a background worker and
a Next.js web app, run together on a developer machine with one command. Every change lands
there. The other top-level folders are tooling, docs, legacy code and history.

## What is what

```text
my-tutor-os/
├─ monolith/             # THE PRODUCT
│  ├─ application/       # the code we build, test and demo
│  │  ├─ mytutoros/      #   Python backend: API, worker, agent
│  │  │  ├─ app/         #     composition root (platform_agent.py is the API/worker entry)
│  │  │  └─ platform/    #     domain code: courses, paths, mastery, jobs, ...
│  │  │     └─ agent/    #     the agent (see "Where the agent lives")
│  │  ├─ web/            #   Next.js web app
│  │  └─ platform_migrations/  # Alembic migrations (PostgreSQL)
│  ├─ runtime/           # local run tooling: mtos.ps1 and the Start-*.ps1 helpers
│  └─ deploy/            # Compose stack, Caddy and deploy scripts
├─ docs/                 # blueprint, contracts, portfolio, operations, design
├─ desktop/              # Windows desktop app for the monolith (self-updating; see desktop/README.md)
├─ deploy/               # LEGACY: self-host and device-runtime files for the three child repos that left this checkout; nothing here is used by the monolith
├─ context-rail/         # Context Rail work store: items, checks, candidates, results (see AGENTS.md)
├─ archive/              # history: old stores, handoffs and design records
└─ .agents/ .github/     # project skills and CI
```

## Run it

```powershell
pwsh monolith/runtime/mtos.ps1 start     # Docker deps, migrations, API, worker, web; opens the browser
pwsh monolith/runtime/mtos.ps1 status    # read-only: ports and missing platform.env names
pwsh monolith/runtime/mtos.ps1 restart   # reload only the API and worker on the checked-out code
pwsh monolith/runtime/mtos.ps1 stop
```

Run `restart` after pulling backend changes: `start` leaves running processes alone and
would keep serving the old code. Do not start the API, worker or web by hand. The worker
needs the agent gateway and the web needs `--webpack`; `mtos` does both. First-time setup,
ports, `platform.env` and logs are in [`monolith/runtime/README.md`](monolith/runtime/README.md).
The app is at `http://127.0.0.1:53000`; the provider key for the agent is saved in
Settings -> AI agent, not in `platform.env`.

## Where the agent lives

The agent is part of the monolith backend, in
[`monolith/application/mytutoros/platform/agent/`](monolith/application/mytutoros/platform/agent/):
the gateway, the turn loop, modes and policy, tools, run limits and provider settings, plus
the LangGraph and (opt-in) deepagents runners. The API and the worker are composed in
`monolith/application/mytutoros/app/platform_agent.py`. The web side of the agent is under
`monolith/application/web/features/` (for example `tutor/` and `settings/`).

## Legacy and history

- `mytutoros-api/`, `mytutoros-agent/` and `mytutoros-web/` were the three-service split.
  They are **deleted from this checkout**; their separate GitHub repositories remain. Nothing in
  the product imports them, and the hub `.gitignore` still lists them so a stray copy from an old
  clone can never be committed here. New work does not go there.
- `deploy/` is legacy for the same reason: self-host and device-runtime files for those three
  child repos. The monolith deploys from `monolith/deploy/`; nothing in `deploy/` is used.
- `desktop/` is the Windows desktop app for the monolith (see [`desktop/README.md`](desktop/README.md)):
  it runs the monolith on this machine with its own ports and database, and updates itself from
  the public releases feed. The old Electron build that bundled the legacy child repos was replaced.
- `context-rail/` is the work store: items, checks, candidates and result records go through
  `rail`; GitHub carries the code. See [`AGENTS.md`](AGENTS.md).
- `archive/` holds historical stores, handoffs and retired design records. Read-only.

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
- Portfolio records (written during the three-service split): [`docs/portfolio/README.md`](docs/portfolio/README.md)
- Tagging, merging, pushing and deploying remain human-controlled. CI is manual-only
  (`workflow_dispatch`).

This section records the licence facts in this repository and is not legal
advice. Before distributing a build, read
[`monolith/application/THIRD_PARTY_NOTICES.md`](monolith/application/THIRD_PARTY_NOTICES.md):
the AGPL-3.0 components in it carry obligations that depend on what a build
includes and how it is served.
