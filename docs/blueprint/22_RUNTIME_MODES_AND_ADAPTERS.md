# 22 - Runtime modes: builtin model, BYOK, local-first, self-host, cloud

> **Status:** Proposed - 3 owner decisions in section 7 are open.
> **Date:** 2026-11-21
> **Scope:** one codebase that can be run four ways without forking. Read against
> `mytutoros-api`, `mytutoros-agent`, `mytutoros-web` on 2026-11-21.

## 1. The requirement, decomposed

"Builtin model, BYOK, local-first, self-host, cloud" is not one setting. It is three
orthogonal axes plus one hard fork:

| Axis | Values | What actually changes |
|---|---|---|
| **Data home** | server (Postgres + object storage) / device (folder + local DB) | persistence, migrations, backup, conflict story |
| **Model source** | platform key (builtin) / user key (BYOK) / local model server | credential custody, metering, egress, quota |
| **Compute home** | our cloud / user's server (self-host) / this device | deployment, TLS, secrets, upgrades, observability |
| **Identity** (implied) | hosted accounts / none (single user on device) | auth, tenancy, session storage |

A user does not pick axes; they pick a **preset** over them:

| Preset | Data | Model | Compute |
|---|---|---|---|
| Local studio | device | local model or BYOK | device |
| Self-host + BYOK | your server | your key | your server |
| Self-host + builtin | your server | our key, your quota | your server |
| Cloud | our server | our key or your key | our cloud |

The design rule: **presets are configuration; the axes are code.** If a feature needs to
know the preset, it is asking the wrong question - it should ask the port.

One more boundary that is deliberately *not* an axis: the **marketplace is cloud only**
(`23_MARKETPLACE_CLOUD_AND_IMPORT.md`). The explicit `DEPLOYMENT_ROLE=cloud` is the only
role that may host commerce or accept listing writes; the default `selfhost` (including a
device home) is a client that can buy and import a course but never host listings or take
payments, and it does not need the marketplace to run.

## 2. What already exists (verified, not aspirational)

The codebase is already closer to ports-and-adapters than it looks:

- `app/services/identity.py` declares `class Ledger(Protocol)`; `app/services/ledger.py`
  provides the S3 implementation and a factory (`build_ledger`). Storage is a port.
- `app/services/mail.py` declares `class Mailer(Protocol)` with an SMTP adapter and an
  in-memory one for development.
- `app/services/challenge.py` is a strategy already: `off` and `turnstile`.
- The agent builds its model in exactly one place, `app/core/model.py`, through
  `init_chat_model`, and already accepts a `model_override` per request.
- The web reads `NEXT_PUBLIC_API_BASE` / `NEXT_PUBLIC_AGENT_BASE` from configuration, and
  keeps its bearer token in `sessionStorage` rather than a cookie.

So the seams that exist are the right ones. What is missing is the *other side* of each
seam and one runtime that does not exist at all.

### P0 landed (2026-11-21)

| piece | commit | what exists now |
|---|---|---|
| Capability manifest | api `0a3064f`, `e141e61` | public `GET /api/v1/capabilities`: modes and features derived from settings (signup challenge, Google, mail, object storage, packages, marketplace, `byok_custody`, `byok_storage`, model sources). A test injects a Turnstile secret and asserts it never appears |
| Object-store port | api `79ccd64` | `ObjectStore` with S3 and local-folder adapters running one contract test; the folder adapter refuses a key that escapes its root; no production caller yet (assets are next) |
| Model credential | agent `317c09b` | `ModelCredential` (builtin/byok/local), `resolve_credential`, `build_chat_model(credential=...)`; BYOK and local replace the platform key; the key is excluded from `repr`; a missing BYOK key is refused with a secret-free message |
| BYOK storage | api `e141e61` | `workspace_model_credentials`: one row per workspace, key only as AES-256-GCM ciphertext bound to the workspace id, four-character hint in responses. `GET/PUT/DELETE /api/v1/model-credential`. `byok_custody="device"` refuses to store anything and the manifest says so |
| BYOK run path | api `555db37`, agent `2cce194` | `POST /api/v1/internal/model-credential` needs the Agent service token plus the subject's active token; `build_run_chat_model` uses the workspace key and model on both the interactive route and the job worker, and fails closed if BE cannot answer |
| Local model mode | api `773236f`, agent `4d141af`, web `71a76f0` | `LOCAL_MODELS_ENABLED=true` adds `local` to `modes.model_sources` and enables `GET/PUT/DELETE /api/v1/local-model`; one endpoint+model per workspace, no key column. The internal credential answer carries `mode: "local"` with no `api_key`; the Agent builds the run with that endpoint and the `local-model` sentinel. A saved endpoint wins over a stored BYOK key; disabling the feature ignores saved rows |
| Capability client | web `c5e0a93` | sign-in hides Google and Turnstile when the server disabled them; the portability screen hides export/import cards the deployment does not have; an unknown manifest keeps today's controls |
| BYOK UI | web `490f7b4` | the account screen shows the model-key card only when `byok_storage` is true; writes through PUT, removes through DELETE, needs a verified address, and never renders the key back |
| Package client | web `e5b6966` | the portability screen calls the real export/import endpoints instead of five endpoints that never existed |

Still missing: the production self-host policy and the marketplace connector. The local
slices now exist: one data home that runs the unchanged services, the API's device runtime
(SQLite, folder store, in-process queue) and a desktop shell and installer around the home.

### Self-host profile verified in development (2026-11-21)

The configured preset was run for real: API `app.main:app` against the compose Postgres,
Redis and MinIO, with `SIGNUP_CHALLENGE=off`, `GOOGLE_*` and `SMTP_HOST` unset and
`BYOK_ENCRYPTION_KEY` set; the web app ran against it. `GET /api/v1/capabilities` returned
`google_signin: false`, `signup_challenge: "off"`, `email_delivery: "memory"`,
`byok_storage: true`, `package_export/import: true`, `marketplace: false`.

Headless Chromium then asserted the client behavior: no Google link and no Turnstile
widget or script on sign-in/sign-up; sign-in succeeds; the account screen shows the BYOK
card, saves a key, shows only its hint, never renders the value, and removes it; the
portability screen shows both package cards. Screenshots and the exact capability body are
in private work record: `docs/portfolio/evidence/2026-11-21-selfhost-browser-verification.json`.

Two limits found by doing it, not by reading the code:

1. **Production refuses this profile.** `check_signup_and_mail` requires
   `SIGNUP_CHALLENGE=turnstile` and `SMTP_HOST` in `ENVIRONMENT=production`, so a
   self-host operator without Turnstile or mail cannot start. The verified run is therefore
   a development profile. Allowing that combination in production is an owner decision
   about abuse prevention, not a bug to paper over with a default.
2. **No packaged deployment.** The three repositories have no compose file; only the API's
   dependency compose exists and the web has no Dockerfile. The run proves the configured
   behavior, not a one-command install.

### Local model mode (2026-11-21)

A workspace can point runs at an OpenAI-compatible endpoint on its own network (Ollama,
llama.cpp, vLLM). The mode is configuration, not a key: `workspace_local_models` stores one
endpoint and model name per workspace, and `GET/PUT/DELETE /api/v1/local-model` reads and
writes it. The routes answer 503 unless `LOCAL_MODELS_ENABLED=true`, and only then does the
manifest add `local` to `modes.model_sources`, so the account screen shows the card only
where the write can work.

Resolution order for a run is local endpoint, then BYOK key, then the built-in model. The
Agent's internal credential answer now carries `mode: "local"` with `base_url` and `model`
and no `api_key`; `build_run_chat_model` builds with the endpoint and substitutes the
`local-model` sentinel the client library requires. Turning the feature off ignores rows
saved earlier instead of deleting them.

Still missing for this mode: a desktop runtime that ships the endpoint with the app and a
reachability check at save time (a typo is discovered by the first run, not the form).
Zero-cost settlement landed: `build_run_chat_model_with_credential` keeps the credential
with the model, and `compute_cost_usd(..., local=True)` settles a local run at
`0.000000 USD` instead of charging the platform price for tokens the platform never paid
for. Enabling the mode is a trust decision: a workspace admin can point the Agent at a
private HTTP address, so a cloud deployment should leave the switch off unless that is
acceptable.

### Local data home (2026-11-21)

`_archive/deploy/local/home.py` defines a device data home and runs the unchanged services against
it. One folder holds `home.json` (schema 1), `config/.env`, the two signing keys,
`data/postgres`, `data/redis`, `data/minio`, and reserved `logs`, `backups` and `exports`
directories. `init` creates it once and never overwrites a password or key; `status`
validates the schema and layout; `up`/`down`/`ps`/`logs` drive compose.

This reuses `_archive/deploy/selfhost/compose.yaml`: each mutable path is now a `MYTUTOROS_*`
variable whose default is the previous self-host path, so the self-host profile is
unchanged and the local launcher only points those variables into the home. The generator
gained `--env-file` and `--secrets-dir` for the same reason.

Verified on a fresh home: init and status clean, all seven services healthy, the API,
Agent and web answering, 72 MB of Postgres state under `data/postgres`, and the same user
sub after a full `down`/`up`. A headless browser signed in through the home-backed stack and
rendered both model cards. Evidence:
private work record: `docs/portfolio/evidence/2026-11-21-local-data-home-verification.json`.

This is the first slice of the recommended desktop-shell path, not the end of it. Still
missing at that point: a packaged shell/installer, the device adapter that makes
`modes.data_home` report `device` (landed below for the API), fixed-port collisions between
a local and a self-host instance, and an encryption/passphrase story for a home that holds
both secrets and learner data.

### Device runtime for the API (2026-11-21)

`DATA_HOME=device` now selects a real device composition, not a label:

- **Database.** `app/core/db.py` builds a SQLite engine (foreign keys on, busy timeout, one
  connection across the request threads) and creates the schema from the model metadata,
  because the Alembic revisions are PostgreSQL DDL. The translation is explicit: JSONB and
  arrays compile to JSON, `'{}'::jsonb` defaults lose the cast, and the four partial unique
  indexes on `agent_limit_overrides` are emitted as SQLite partial indexes rather than
  stricter full indexes. The two audit triggers from migration 0001 (no UPDATE, no DELETE)
  are recreated for SQLite. `gen_random_uuid`, `now`, `btrim` and the advisory-lock pair are
  registered as SQLite functions; SQLite serializes writers, so the no-op lock is honest.
  An `audit_events.id` variant (`Integer` on SQLite) keeps `Identity()` auto-assigning.
  A `UTCDateTime` dialect subclass stores naive UTC and returns aware UTC, so the services
  that compare a stored timestamp with `datetime.now(UTC)` keep working unchanged.
- **Key/value store.** `app/core/device.py` implements the Redis calls the API makes
  (`ping`, `pipeline`, `set` with `nx`/`ex`, `get`, `getdel`, `delete`, `exists`, `incr`,
  `expire` with `nx`/`gt`, `ttl`) in one process, under a lock, with monotonic deadlines.
  Rate-limit windows, the sign-in lock, revoked JTIs and Google exchange codes therefore
  need no Redis; losing them on restart is the intended lifetime.
- **Jobs.** `app/services/device_jobs.py` runs an in-process queue with one daemon worker and
  a 2 s outbox tick. The cloud worker container remains the server path.
- **Storage.** `build_object_store` returns `FolderObjectStore(<home>/objects)` when the home
  is a device and S3 is unset.
- **Composition and truth.** `create_app` chooses the engine, KV client, object store and
  job runner from `DATA_HOME`; `GET /capabilities` reports `data_home: "device"` and
  `object_storage: true`; `GET /ready` reports database and redis ok without either service.
- **Settings refusals.** `device` is refused in production, requires `DEVICE_ROOT` and a
  `sqlite://` URL; `server` refuses a SQLite URL and requires a real `REDIS_URL`.
- **Dialect branches.** The lesson search walks release snapshots on SQLite instead of the
  PostgreSQL JSONB/LATERAL statement, the outbox uses the SQLite upsert, and grant
  evaluation uses `json_each` instead of the `@>` operator.

`_archive/deploy/local/device.py` creates and serves such a home (`init`, `status`, `serve`). It
generates the signing key and a BYOK sealing secret once, writes `DATA_HOME=device` into
`config/.env`, and starts uvicorn against the SQLite file with no Docker, Postgres or Redis.

Verified: the API tests include five device tests (schema/restart, the key/value contract,
the folder store, settings refusals, and a full sign-up → publish → enroll → progress →
search → outbox flow), and the live launcher on a fresh home answered capabilities and
readiness with `database: ok`, `redis: ok`, then served the same flow over HTTP while the
outbox tick published both rows. Evidence:
private work record: `docs/portfolio/evidence/2026-11-21-device-runtime-verification.json`.

### Device runtime for the Agent (2026-11-21)

The Agent has the same `DATA_HOME=device` composition, so a device home now runs the
whole product without PostgreSQL or Redis:

- **Database.** `app/core/db.py` builds a SQLite engine with WAL enabled, foreign keys on
  and a busy timeout, and creates the Agent tables from the model metadata. The DDL is
  emitted with `IF NOT EXISTS` because the API and the job worker open the same file at
  the same moment; without it one process lost the startup race on
  `agent_global_spend_buckets`. `gen_random_uuid`, `now`, `btrim`, `hashtextextended` and
  the advisory-lock pair are SQLite functions; the job-event table is not partitioned.
- **LangGraph state.** `create_app` and the worker use `AsyncSqliteSaver` and
  `AsyncSqliteStore` against the device file instead of `AsyncPostgresSaver/Store`. The
  checkpointer dependency and the service annotations are the LangGraph base types, so
  fencing, thread projection, export and erasure keep working unchanged.
- **Coordination.** `app/core/device.py` is the Redis surface the Agent uses, in one
  process: strings with TTL, counters, hashes, sorted sets, scan, pub/sub, plus the same
  fence, run-lock, stream-slot and job-wake operations the Lua scripts implement. Losing
  it on restart is intended; the durable record stays in SQLite.
- **Quotas.** `reserve_quota` takes a SQL-only device path: the rolling 24 h totals come
  from `agent_usage_events`, the durable hour/day spend buckets are adjusted in the same
  transaction, and one process lock serializes reservations. `settle_quota` and the
  capability summary run without Redis counters. The server path is unchanged.
- **Jobs.** The worker's device branch uses the same SQLite saver/store and coordination
  store, so `python -m app.workers.main` polls the same database the API writes.
- **Settings.** `device` is refused in production, requires `DEVICE_ROOT` and a `sqlite://`
  URL; `server` refuses a SQLite URL and a memory Redis URL. `.env.example` documents both
  selectors.

Verified: the Agent non-live suite is `399 passed` (3 live deselected), including five
device tests (startup without Postgres/Redis, a thread record surviving a restart, the
coordination contract, quota reserve/settle/summary on SQLite, and the settings refusals).
The desktop's live device stack (below) then reported `postgres: ok`, `redis: ok` and
`be_mcp: ok` from the Agent while both services ran against the device home.

The device schema now records a version in SQLite's `PRAGMA user_version` and refuses to
start against a newer one; an unversioned legacy database is upgraded in place because
every statement is idempotent. Future forward migrations are not written yet: a schema-2
step still has to be added next to the version marker.

### Desktop shell and installer (2026-11-21)

`desktop/` is an Electron shell around the same data home. It creates the home in Node (so
an installed app needs no host Python), protects it with an optional passphrase, starts the
runtime, waits for API/Agent/web, and opens the app in a second window. The launcher
window has the only IPC bridge; the web window has no preload.

The shell now defaults to the **native device runtime**: `desktop/src/device.js` creates
`home.json` (kind `mytutoros-device-home`, schema 1), the API and Agent `.env` files, both
signing keys and the SQLite databases, then starts four local processes - the API, the
Agent, the Agent job worker and the built web server - and waits for
`/api/v1/health`, `/agent/health` and `/signin`. Docker, PostgreSQL, Redis and MinIO are
not used. The previous compose path remains available with `runtime: "compose"` (or
`MYTUTOROS_RUNTIME=compose`). The passphrase vault encrypts `config/.env`,
`agent/config/.env` and both signing keys, and deletes the decrypted runtime on stop, on a
failed start and on quit; the passphrase is never written to disk.

The update path is a manual check against a JSON document
(`{"version":"0.2.0","url":"...","notes":"..."}`). There is no silent download, no code
signing and no auto-install yet.

`electron-builder` packages the three repositories (without `.git`, virtualenvs,
`node_modules` or test output), the compose file, `postgres-init` and a staged `runtime/`
directory as resources. `npm run prepare-runtime` builds that directory:

- `runtime/web/` is the Next.js standalone build, run through Electron's embedded Node with
  `ELECTRON_RUN_AS_NODE=1`;
- `runtime/python/` is a relocatable Python 3.12 (a `python-build-standalone` archive or
  `MYTUTOROS_PYTHON_HOME`) with the API and Agent dependencies installed;
- `runtime/node/` is optional; without it the app uses the Node inside Electron.

`desktop/src/runtimes.js` resolves the bundled paths first, then the checkout `.venv` and
host tools, so the same code runs from a source checkout and from an installed build. An
explicit `MYTUTOROS_*_PYTHON`, `MYTUTOROS_NODE` or `MYTUTOROS_WEB_COMMAND` still wins. This
makes the native device runtime a one-click install; signing the installer remains open.

Verified: 32 Node unit tests (home, device home, vault, settings, update, runtime
resolution, marketplace key injection), the Electron `--smoke-test` including the device home
and vault round-trip, and a live device stack on a fresh home where the API reported
`data_home: "device"` and `compute_home: "device"` with model sources `builtin, byok, local`,
the Agent reported `postgres: ok`, `redis: ok`, `be_mcp: ok`, and the web served `/signin`.
A fresh packaged device home also completes first run without a mailbox: the API sets
`AUTO_VERIFY_SIGNUPS=true`, the sign-up returns `verified`, and the web signs the new local
user in directly. Evidence:
private work record: `docs/portfolio/evidence/2026-11-21-marketplace-selfhost-installer-verification.json`.

Still open for the desktop: the build is unsigned, updates are check-only, the app icon is
the Electron default, and ports are fixed at 3010/8011/8002. The device database records
its schema version and refuses a newer one, but no schema-2 forward migration exists yet.

### Packaged self-host deployment (2026-11-21)

`_archive/deploy/selfhost/compose.yaml` now packages the three repositories: Postgres, Redis and
MinIO; the API; the Agent API and its job worker; and the web standalone image
(`mytutoros-web/Dockerfile`). Secrets are generated once by
`_archive/deploy/selfhost/generate-secrets.py` into a git-ignored `.env` and two PEM files; the
compose file requires them and fails closed without them.

`docker compose ... build api agent web` and `up -d` both succeed. The containers serve the
same profile as the source run: `google_signin: false`, `signup_challenge: "off"`,
`email_delivery: "memory"`, `byok_storage: true`, package cards on, marketplace off. The
browser checks were repeated headlessly against the containerized web (port 3010 on the
host because 3000 was occupied): no Google link, no Turnstile widget or script, sign-in
works, the BYOK card saves and removes a key without rendering it back, and both package
cards render. Evidence and screenshots are in
private work record: `docs/portfolio/evidence/2026-11-21-selfhost-container-verification.json`.

The worker needed one packaging fix found by running it: it inherits the Agent image's
`/agent/health` check but runs no HTTP server, so the compose service disables that check
with `test: ["NONE"]`. The stack still runs `ENVIRONMENT=development`; the production
decision above is unchanged.

## 3. What leaks today

| Leak | Where | Why it blocks a mode |
|---|---|---|
| One global model credential | `agent/app/core/model.py` reads `settings.llm_api_key`; `model_override` changes the model name only | **Closed for runs at `2cce194` and for configuration at web `490f7b4`**: the workspace key is written from the account screen and used by both run paths |
| Storage port covers only the deletion ledger | `build_ledger` + `boto3` client; course assets have no port | Local-first writes assets to a folder; self-host may use MinIO, cloud R2/S3 |
| Sessions and config live in Postgres | bearer tokens, user settings | A device-only mode has no Postgres; a folder-backed config is a different adapter |
| Jobs are Postgres jobs | `FOR UPDATE SKIP LOCKED` | A local runtime with no Postgres needs an in-process queue with the same contract |
| The UI cannot see what a deployment supports | env-driven, no manifest | **Closed at web `c5e0a93`**: the client reads `GET /capabilities` and hides absent flows |
| Tenancy is assumed everywhere | workspace ids in tokens and queries | A single-user local mode has one workspace; keep the column, default it |

None of these is a rewrite. Each is a missing adapter or a value that must travel with the
request instead of living in process settings.

## 4. The ports to define

Keep the domain services; move every integration behind an interface with a contract test
that every adapter runs.

### Model gateway (the central one)

```python
class ModelGateway(Protocol):
    def stream(
        self,
        *,
        actor: Actor,
        messages: list[Message],
        options: ModelOptions,      # model name, temperature, max tokens
        credential: Credential,     # Builtin(workspace) | Byok(workspace) | Local(endpoint)
    ) -> Iterator[Chunk]: ...

    def probe(self, credential: Credential) -> ProbeResult: ...
```

- `Builtin` resolves the platform key and records usage against the workspace (the existing
  daily-token and USD caps become the metering).
- `Byok` resolves a per-workspace key, decrypted at use, never returned, never logged.
- `Local` points at an OpenAI-compatible endpoint on the device (Ollama, llama.cpp) with no
  key and no egress.
- The agent already has the streaming and cap logic; only credential selection is new.

### Storage and documents

```python
class ObjectStore(Protocol):        # S3, MinIO, local folder
    def put(self, key: str, data: bytes, content_type: str) -> None: ...
    def get(self, key: str) -> bytes: ...
    def presign_put(self, key: str, expires: int) -> str: ...
    def head(self, key: str) -> ObjectInfo | None: ...

class DocumentStore(Protocol):      # server DB or a project folder
    def read(self, path: str) -> dict: ...
    def write(self, path: str, value: dict) -> None: ...
    def list(self, prefix: str) -> list[str]: ...
```

Local-first needs a **portable project folder**, not a database dump:

```text
my-course/
  project.json          # title, description, blocks (schema-versioned)
  releases/0001.json    # immutable published releases
  assets/               # originals + manifests
  sessions/             # agent threads and turns
  config.json           # model choice, BYOK reference (never the key in clear)
  progress.sqlite       # learner state only; disposable, rebuildable
```

Copying the folder moves the project. `project.json` is the source of truth; SQLite is a
cache, rebuildable from it.

### The rest

- `SessionStore`: hosted sessions vs a device session file.
- `JobQueue`: Postgres `SKIP LOCKED` vs in-process; same lease/idempotency contract.
- `Secrets`: KMS/env vs OS keychain vs a passphrase-wrapped file.
- `MarketplaceClient` and `EntitlementVerifier`: cloud connector and offline signature check;
  a local runtime wires the connector to a no-op unless the user buys something (doc 23).
- `Telemetry`: real exporter vs a no-op, chosen at composition.
- `CapabilityManifest`: served by the API and rendered by the UI, so a self-hosted instance
  without SMTP or Turnstile hides those flows instead of failing them.
- Landed (2026-11-21): the folder `ObjectStore`, SQLite as the device document/learner store,
  and the in-process `JobQueue`. The remaining branches (lesson search, outbox upsert, grant
  containment) sit inside the storage adapter as SQL-dialect branches, not `if local:` in a
  route. The portable per-project folder shown above is still a design.

## 5. Purity rules (review-enforced)

1. No provider SDK outside the adapter module that owns it. `boto3` appears once, in
   `ledger.py`; `langchain` appears once, in `model.py`. Keep it that way.
2. Feature code depends on the port, never on the adapter's settings object.
3. Every adapter is chosen in one composition root per runtime:
   `build_container(settings, preset)` returns the wired graph; routes never branch on mode.
4. No `if local:` in a service. If a behaviour differs by runtime, it is a port.
5. Contract tests: the same suite runs against every adapter (S3/MinIO/folder, SMTP/memory,
   builtin/byok/local gateway). A new adapter is not done until the suite passes on it.
6. The capability manifest is the only thing the UI trusts about the deployment.

## 6. Four honest costs

1. **Local-first is a second runtime, not a switch.** The API and agent are servers with
   Postgres, Redis and workers. "Local" means either a desktop shell that runs them on the
   device, or a genuinely local mode with SQLite, a folder store, an in-process queue and no
   auth. The domain services survive; transport, migrations, sessions and jobs do not. Treat
   it as an edition with its own acceptance, not a config flag.
2. **BYOK is credential custody.** A server-stored key needs encryption at rest, a
   per-workspace scope, revocation and an audit trail; a key that must never touch a server
   forces the model call onto the device, which forces the local runtime. Decide which
   promise you are making before writing the adapter.
3. **Builtin is a metering product.** Platform key + quotas + spend caps + abuse controls +
   (later) billing. The agent already enforces a daily token cap and a global USD cap; the
   per-workspace meter is the missing piece.
4. **Self-host vs cloud is the cheap one.** Same images, same compose, a profile switch, no
   phone-home, and differences only in secrets, TLS, backups and observability. If this is
   expensive, something above has leaked.

## 7. Owner decisions

| # | Decision | Recommendation |
|---|---|---|
| 1 | Local-first shape: desktop shell embedding the services, or a local-only mode with SQLite/folder and no server | Desktop shell first - it reuses the services instead of writing a second backend, and it can still speak to a self-hosted instance |
| 2 | BYOK custody: encrypted at rest per workspace, or device-only | Encrypted at rest, with the device-only path offered by the local runtime; say which in the UI |
| 3 | Metering unit for the builtin model | Tokens per workspace per day now (already enforced), money at P2 when price keys exist |

## 8. Phasing

- **P0 (with the beta):** model gateway seam (credential travels with the request), storage
  port for assets, capability manifest, composition root. No user-visible mode yet.
- **P1:** BYOK end to end (encrypted, revocable, never logged) + per-workspace metering.
- **P2:** self-host profile hardened: no phone-home, manifest-driven UI, unmanaged mail and
  challenge adapters, one-command install.
- **P3:** local edition: folder project format, SQLite state, in-process queue, desktop shell.
  Status: SQLite state, the folder object store, the in-process queue and the native device
  runtimes now cover the API and the Agent; the desktop shell starts that runtime by default.
  The portable project folder is the remaining piece; the installer now stages Python, Node
  and the web build (`npm run prepare-runtime`).

Each phase ships one preset end to end; none of them forks the codebase.

## 9. What this does not change

- The three service boundaries. Adapters are not a fourth service; a local model server is
  the user's process, not ours.
- The domain model, contracts and the three-service E2E.
- The release discipline: a preset is proven with the same checks, on its own tag.
