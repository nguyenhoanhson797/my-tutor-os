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

## Docs

- Release path: [`docs/blueprint/18_ROADMAP_TO_REAL_USERS.md`](docs/blueprint/18_ROADMAP_TO_REAL_USERS.md)
- Product thesis: [`docs/blueprint/PROJECT_CHARTER.md`](docs/blueprint/PROJECT_CHARTER.md)
- Portfolio records (written during the three-service split): [`docs/portfolio/README.md`](docs/portfolio/README.md)
- Tagging, merging, pushing and deploying remain human-controlled. CI is manual-only
  (`workflow_dispatch`).

The blueprint is not legal advice. Before distributing a commercial fork, pin the exact
upstream commit you fork, preserve the upstream license and notices, and audit all
dependencies, bundled assets, model-provider terms and trademarks.
