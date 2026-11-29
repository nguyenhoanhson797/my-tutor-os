# Integration adapters: local, free and scale

The goal is one application that can start on a free machine and later run on
managed infrastructure without a rewrite. The answer is **ports and adapters
with deployment profiles**, not a second codebase.

The deterministic product never depends on a provider. Reading, quizzes,
progress, plans and sharing work the same whether PostgreSQL is a container on
a laptop or a managed cluster. The AI agent is one optional adapter behind the
same boundary.

## 1. The shape that already exists

`create_app` in `monolith/application/mytutoros/platform/app.py` already accepts the
seams explicitly:

```python
create_app(
    settings,
    registry=...,
    session_factory=...,   # PostgreSQL
    storage=...,           # S3-compatible object storage
    email_adapter=...,     # local sink or SMTP
    scanner=...,           # ClamAV
    rate_limiter=...,      # Redis
    agent_gateway=...,     # OpenAI-compatible agent
    workspace_adapter=...,
    cache_adapter=...,
)
```

The profile layer formalises this boundary instead of replacing it:

| File | Responsibility |
| --- | --- |
| `platform/config.py` | Reads every integration setting from the environment |
| `platform/integrations/profiles.py` | Validates a profile and names missing variables |
| `platform/integrations/health.py` | Probes configured seams with bounded timeouts |
| `platform/app.py` | Injects adapters and exposes `/api/v1/health/integrations` |
| `platform/assets/storage.py` | S3 adapter, including the configured region |
| `platform/assets/scanner.py` | ClamAV adapter |
| `platform/identity/email.py` | Local sink or STARTTLS SMTP adapter |
| `platform/agent/provider.py` | OpenAI-compatible provider adapter |

An injected adapter satisfies its requirement. This is what lets tests and
embedding applications compose the same app without a production `.env`.

## 2. Profiles are a startup contract

Set `PLATFORM_PROFILE` to `local`, `free` or `scale`. The default is `local`.
An unknown value refuses startup.

| Profile | Topology | Required integrations |
| --- | --- | --- |
| `local` | One machine, Docker Compose | PostgreSQL only. Redis, S3, SMTP, scanner and agent are optional and degrade explicitly. |
| `free` | One free VM, or free managed services | PostgreSQL, Redis, S3-compatible storage, SMTP and a Google OAuth web client. HTTPS if public. |
| `scale` | Managed external data services, more than one app instance | Everything in `free`, plus external hosts, HTTPS, a scanner and the real agent. |

Validation fails before the app binds a port. The error lists environment
variable **names**, never values:

```
Integration profile 'free' is not ready:
- cache: set PLATFORM_REDIS_URL; Redis carries rate limits and cross-instance coordination
- google_oauth: set PLATFORM_GOOGLE_CLIENT_ID, PLATFORM_GOOGLE_CLIENT_SECRET
- public_tls: set PLATFORM_PUBLIC_BASE_URL; the public base URL is not HTTPS
```

The rules are deliberately narrow:

- **PostgreSQL is mandatory.** The app uses 58 relational tables, foreign keys,
  row locks, `SKIP LOCKED` workers and transactional workflows. SQLite and MySQL
  are not supported and should not be promised.
- **Redis is mandatory outside local.** Rate limits must be shared by every API
  process; an in-memory limiter would multiply the effective quota.
- **Object storage is mandatory outside local.** Uploaded assets do not belong
  in the database or on a single container's writable layer.
- **Real email is mandatory outside local.** A Mailpit sink cannot verify a
  real user.
- **Google login is mandatory outside local.** Both halves of the OAuth client
  are required; half a client is a misconfiguration, not a partial feature.
- **The scale profile refuses service-local hosts.** `postgres`, `redis`,
  `minio`, `localhost` and `clamav` are valid on one VM; they are not valid for
  a multi-host deployment.
- **The scale profile requires the real agent.** The provider must be HTTPS and
  the policy must be enabled.

Warnings do not block startup. The most important one is an agent without both
token prices: the USD cap cannot be computed, so only the token cap applies.

## 3. Adapter matrix

| Seam | Local | Free first | Scale later | Code |
| --- | --- | --- | --- | --- |
| Database | PostgreSQL container | Supabase or Neon free PostgreSQL | Cloud SQL, AlloyDB, Aurora or managed Postgres with a pooler | `PlatformSettings.database_url` |
| Cache / rate limits | Redis container | Upstash free Redis | Managed Redis with failover | `PLATFORM_REDIS_URL` |
| Assets | MinIO container | Cloudflare R2 or Backblaze B2 | S3/GCS with lifecycle rules and CDN | `S3Storage` |
| Email | Mailpit | Resend, Brevo, Mailgun (port 587 STARTTLS) | SES or Postmark | `SmtpIdentityMail` |
| Login | Email and password | Google OAuth web client | Same Google client, separate staging/production clients | `identity/router.py` |
| Sign-up challenge | Off | Turnstile | Turnstile or an edge WAF | `PLATFORM_SIGNUP_CHALLENGE` |
| Malware scan | ClamAV container | Same container on the free VM | Dedicated scan workers or managed scanning | `ClamAVScanner` |
| Agent | Real provider behind a flag | Same provider, capped | Dedicated inference endpoint, same OpenAI-compatible contract | `SDKGateway`; optional LangGraph engine for `home_chat` (`docs/blueprint/20_AGENT_ENGINES.md`) |
| Web | Next.js container | Same container | CDN + multiple web replicas | `monolith/deploy/Dockerfile.web` |
| Edge | Caddy | Caddy with Let's Encrypt | Cloudflare or a managed load balancer in front | `monolith/deploy/Caddyfile` |

The SMTP adapter uses plain SMTP plus **STARTTLS**. It does not support implicit
TLS on port 465. Use port 587, which every mainstream provider offers.

Firebase is not a replacement for this stack. Firestore would rewrite the
relational model, Cloud Functions would rewrite the durable worker, and
Firebase Auth would replace the existing session and Google OIDC flow. Vercel
can host the web app only; Supabase can host PostgreSQL and storage only.

## 4. Run the free profile

Two supported shapes:

### A. One free VM, all data services on the same machine

Use `monolith/deploy/compose.prod.yaml` exactly as the local rehearsal does. It already
runs PostgreSQL, Redis, MinIO and ClamAV. Set:

```dotenv
PLATFORM_PROFILE=free
PUBLIC_HOST=tutor.example.com
CADDY_TLS=
APP_TAG=<release-tag>
PLATFORM_SMTP_HOST=smtp.example.com
PLATFORM_SMTP_PORT=587
PLATFORM_GOOGLE_CLIENT_ID=...
PLATFORM_GOOGLE_CLIENT_SECRET=...
PLATFORM_TURNSTILE_SECRET_KEY=...
```

This is the least code change. Oracle Cloud Always Free ARM (4 OCPU / 24 GB) is
the cheapest long-lived option; the images must be built for `linux/arm64` and
that build has not yet been verified. A GCP free-trial VM (e2-standard-2, 8 GB)
is the easiest x86 option and puts the OAuth client in the same Google project.
After the trial, expect roughly $30–50/month for that size.

### B. Free managed services, one small app host

Use `monolith/deploy/compose.managed.yaml`. It runs only Caddy, web, API, worker and
ClamAV; PostgreSQL, Redis and object storage are external URLs.

```bash
cp monolith/deploy/profiles/free.env.example monolith/deploy/.env
# Fill every REPLACE_WITH_ value. Do not paste secrets into chat.
docker compose -f monolith/deploy/compose.managed.yaml --env-file monolith/deploy/.env build api web
docker compose -f monolith/deploy/compose.managed.yaml --env-file monolith/deploy/.env \
  run --rm --no-deps --entrypoint alembic api -c alembic.ini upgrade head
docker compose -f monolith/deploy/compose.managed.yaml --env-file monolith/deploy/.env up -d --wait
```

The external bucket must exist before the first upload. The app creates objects
inside the bucket; it does not create the bucket itself in the managed topology.
The `authorities` one-shot in the Compose file creates the deletion ledger and
staged-object registry on first start and never overwrites an existing file.
Database extensions are not required beyond what the migrations create.

Free-tier caveats that affect a beta:

- Supabase free projects pause after inactivity; the first request after a pause
  is slow. Use the pooled connection string.
- Upstash free has a request quota; a busy login page can exhaust it.
- R2 and B2 free tiers have storage and operation limits; watch asset uploads.
- Resend/Brevo free tiers limit messages per day; verification mail is the
  critical path, so keep a fallback provider decision documented.
- The LLM provider is not free. Rotate the key before public traffic and set
  both token prices so the USD cap is real.

## 5. Run the scale profile

Use the same application image. Only endpoints and counts change:

1. Move PostgreSQL to a managed service with a connection pooler and at least
   one read replica. Keep the primary for writes and `SKIP LOCKED` workers.
2. Move Redis to a managed service with failover. Every app process must share
   the same logical database.
3. Move assets to S3/GCS/R2 with lifecycle rules and a CDN in front of public
   downloads.
4. Put a load balancer/WAF in front of Caddy or replace Caddy with the
   provider's edge. Keep the app's trusted-proxy address aligned with the real
   peer that sets `X-Forwarded-For`.
5. Run API and web as independent replica sets. The API is stateless apart
   from the file authorities listed below.
6. Run workers as their own service. They already claim jobs with PostgreSQL
   row locks, so more workers increase throughput without a new queue product.
7. Add OpenTelemetry export, structured logs and alerts before increasing
   traffic. The code already carries an OpenTelemetry dependency; it needs an
   exporter and a collector.

The current backup scripts target the single-host Compose stack. In a managed
topology, use the database provider's point-in-time recovery and export the
object bucket with the provider's tooling until the backup adapter is updated.
Do not assume `monolith/deploy/scripts/backup.sh` can reach a managed database.

Set:

```dotenv
PLATFORM_PROFILE=scale
PLATFORM_AGENT_ENABLED=true
PLATFORM_DATABASE_URL=postgresql+psycopg://...@managed-db:5432/app?sslmode=require
PLATFORM_REDIS_URL=rediss://...@managed-cache:6379/0
PLATFORM_S3_ENDPOINT_URL=https://...
PLATFORM_SMTP_HOST=smtp.example.com
PLATFORM_GOOGLE_CLIENT_ID=...
PLATFORM_GOOGLE_CLIENT_SECRET=...
PLATFORM_LLM_BASE_URL=https://...
PLATFORM_LLM_MODEL=...
PLATFORM_LLM_API_KEY=...
```

Startup refuses the scale profile if any data endpoint still names a Compose
service. That catches the common mistake of copying a local `.env` to a
multi-host deployment.

## 6. Health and operations

Three different questions, three endpoints:

| Endpoint | Question | Behaviour |
| --- | --- | --- |
| `GET /api/v1/health` | Is the process alive? | Always `{"status":"ok"}` when serving; touches no dependency. Used by container health checks. |
| `GET /api/v1/ready` | Can this deployment serve traffic? | `200` when the database, and Redis when rate limiting is enabled, pass a bounded probe; `503` with per-seam `ok`/`failed`. |
| `GET /api/v1/health/integrations` | Can the configured seams do their job? | `200` for `ok` or `degraded`, `503` for `unavailable` or misconfigured. |

The integrations endpoint returns:

```json
{
  "status": "ok",
  "profile": "free",
  "environment": "production",
  "checks": [
    {"name": "database", "kind": "postgresql", "required": true, "status": "ok", "detail": "reachable"},
    {"name": "agent", "kind": "openai-compatible", "required": false, "status": "degraded", "detail": "checking"}
  ],
  "warnings": []
}
```

It never returns a URL, hostname, key, DSN or raw exception. A provider outage is
`degraded`, not `unavailable`, when the deterministic product still works:
lessons and quizzes must survive an AI outage.

Probe rules:

- Database: `SELECT 1`.
- Redis: `PING` with a 2-second socket timeout.
- Object storage: `head_bucket`.
- SMTP and ClamAV: TCP connect with a 2-second timeout. No mail is sent and no
  scan is submitted.
- Agent: the gateway's cached readiness probe. It never waits on the model. A
  refresh already in flight is reported as `ok`/`checking`; only a failed
  provider probe is `degraded`.
- Google, Turnstile and public TLS: configuration checks only.

Only database, Redis and object storage are critical. Their failure returns
`503`; email, scanner and agent failures return `200` with `degraded`, because
reading and practice remain available.

## 7. Path to one million users

The stateless parts scale horizontally today: web, API and workers all run in
containers, sessions live in PostgreSQL, rate limits live in Redis, and jobs use
PostgreSQL `SKIP LOCKED`. The following work is required before multi-host
scale; none of it changes the domain model.

| Gate | Current state | Scale change |
| --- | --- | --- |
| Deletion ledger | Append-only local file (`DeletionLedger`) | Database or object-store adapter with the same exclusive-write contract |
| Staged-object registry | Append-only local file (`StagedObjects`) | Same shared adapter as the ledger |
| Agent workspace | Local `PLATFORM_AGENT_STATE_ROOT` | Shared workspace (EFS/NFS) or sticky task routing |
| ClamAV | Synchronous scan on the upload path | Queue-based scan workers so uploads are not blocked by signature CPU |
| Search | Bounded application-side scan of accessible courses | Indexed search adapter (PostgreSQL FTS or OpenSearch) |
| Upload transport | Streams through the API | Presigned direct-to-object-storage uploads, then scan |
| Email delivery | Sent in the request path | Queue email so a slow SMTP provider cannot slow sign-up |
| Observability | Logs and request IDs | OpenTelemetry traces, metrics and alerting |
| Database connections | One pool per process | PgBouncer or the provider's pooler sized to process count |
| Static assets | Web container | CDN with immutable caching |

Planning estimates, to be replaced by measured load tests:

- 1M registered users at 10% daily active is ~100k DAU.
- A 5% peak concurrency is ~5k simultaneous learners.
- At roughly 10 requests per active learner per minute, that is ~800 req/s
  before caching.
- A 2 vCPU app instance handles a few hundred requests per second for this
  workload; plan 4–8 API replicas behind a load balancer and measure with k6.
- One PostgreSQL primary with a pooler and read replicas is sufficient well
  before 1M users if the heavy reads are moved to replicas and the search path
  is indexed.
- Agent tasks are the expensive path, not the web tier. Cap concurrency,
  enforce the per-user daily token and USD limits, and run agent work on
  dedicated workers.

Do not multiply app hosts until the first three gates are solved. The file
authorities are the real single-host boundary; the web and API tiers are not.

## 8. Security invariants

These stay true in every profile:

- Only Caddy publishes 80/443. PostgreSQL, Redis, MinIO and ClamAV have no host
  ports.
- Sessions and CSRF remain app-owned. A managed database does not replace them.
- Google OAuth state is signed with `PLATFORM_SIGNING_KEY`; rotate it per
  environment.
- Secrets live only in `monolith/deploy/.env` (mode 600, git-ignored) or the provider's
  secret manager. Never in compose files, images, logs or chat.
- The integrations endpoint exposes status names, never values.
- The provider key used during the local build was exposed earlier. Rotate it
  before public traffic even though the local stack accepts it.
- The production Agent flag is still a reviewed literal in
  `monolith/deploy/compose.prod.yaml`. `compose.managed.yaml` uses an environment
  variable; enabling the agent there still requires both price keys and a
  provider-down test.

## 9. File map

```
monolith/application/mytutoros/platform/
  config.py                         profile, environment, region, agent switch
  app.py                            injection, validation, health routes
  integrations/
    __init__.py                     public exports
    profiles.py                     local/free/scale rules
    health.py                       bounded live probes
  assets/storage.py                 S3 adapter with region
  assets/scanner.py                 ClamAV adapter
  identity/email.py                 local sink / STARTTLS SMTP
  agent/provider.py                 OpenAI-compatible provider

monolith/deploy/
  compose.prod.yaml                 single host, data services included
  compose.managed.yaml              external data services, app + Caddy + ClamAV
  profiles/free.env.example         free managed topology template
  profiles/scale.env.example        managed scale topology template
  .env.example                      single-host production template
```

The next engineering step is not another provider integration. It is replacing
the three file authorities with shared adapters, then running the load test that
turns the estimates above into measured capacity.
