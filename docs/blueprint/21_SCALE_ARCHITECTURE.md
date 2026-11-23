# 21 - Scale architecture: ready for 1M, honest at 1k

> **Status:** Proposed - decision 1 is made (managed from P1); decisions 2-5 in section 6
> are open.
> **Date:** 2026-11-21
> **Scope:** the three-repo stack (`mytutoros-api`, `mytutoros-agent`, `mytutoros-web`),
> not the monolith. Supersedes the scale parts of `19_INTEGRATION_ADAPTERS.md` section 7
> for anything that changed in the port.
> **Basis:** read of the code in all three repos on 2026-11-21. No load was run for this
> document; every "measured" line below is empty on purpose until section 5 is executed.

## 1. What "ready to scale anytime" actually means

It is not "build the 1M infrastructure now". That would be paying for capacity the beta
does not use, and the beta would still be unmeasured. It means three falsifiable
properties:

1. **No single host is a source of truth.** Any replica can serve any request; any host
   can be replaced without data loss or a migration.
2. **Every path that grows with data or traffic sits behind an interface with a budget.**
   Search, email, scanning, uploads, agent turns, cross-service effects. The interface is
   the thing that changes at 10x, not the callers.
3. **The next 10x is a capacity step, not a redesign.** Adding replicas, a pooler, a CDN
   or a read replica must be configuration and an operational runbook, not a new data
   model.

If all three hold, 1M is a spending decision. If any fails, 1M is a rewrite year. That is
why this is designed now and implemented in phases.

## 2. The invariants, and where the code stands

Read against `mytutoros-api`, `mytutoros-agent`, `mytutoros-web` today.

| # | Invariant | Today | Verdict |
|---|---|---|---|
| 1 | No request path depends on one host's disk | API deletion ledger is object storage (`s3`/`ledger_bucket`, `app/services/identity.Ledger`); agent is DB + Redis with no state root in `app/core/config.py`; web is build output | **holds** |
| 2 | Growth-bearing reads use an index, never an app-side scan | **Fixed at `a735dff`.** Was: one `get_reader_release` per accessible course, measured at 106 statements / 138 ms for 100 enrolled courses. Now: one lateral `jsonb_array_elements` statement over the accessible releases, measured at **7 statements at 1, 10, 50 and 100** courses, 46.6 ms median at 100. A regression test asserts the statement count does not grow with enrollments. Full-text projection stays the P1 step for catalog-scale search | **fixed** |
| 3 | Long work leaves the request path | Agent jobs claim with `FOR UPDATE SKIP LOCKED` + lease/heartbeat (`app/jobs.py:830`, `worker_lease_seconds`, `worker_heartbeat_seconds`) | **holds** |
| 4 | External calls have timeouts and fail closed | Agent: BE introspection, MCP, provider calls all carry timeouts (`be_http.py`, `be_mcp.py`) | **holds** |
| 5 | Mail does not block a request | `app/services/mail.py` sends synchronously in the request path, `SMTP_TIMEOUT_S = 10`; no API worker entry exists | **fails at 10x** |
| 6 | Writes are idempotent | Agent: unique `(workspace, user, ability, idempotency key)`; API: ETag revisions and a `SKIP LOCKED` outbox | **holds** |
| 7 | Limits are server-side | Per-user daily tokens, global daily USD cap (`$50` default), `LIMITS_FALLBACK_ENABLED` must be false in production | **holds** |
| 8 | Every hop is observable | No OpenTelemetry or Prometheus dependency in either backend; logs and request ids only | **fails** |
| 9 | Connection count is a pool, not a stampede | `create_engine(..., pool_pre_ping=True)` with SQLAlchemy defaults (5 + 10 overflow) per process; no pooler, no read replica | **fails at 10k** |
| 10 | The stack is deployable as replicas | `compose.prod.yaml` / `compose.managed.yaml` build the monolith from `../application`; `mytutoros-web` has no Dockerfile | **fails for cloud** |

Corrections to the older plan, so nobody designs against a gap that is gone:

- **The deletion ledger is not a local file any more.** It is object storage in the new
  API. Do not budget work for it.
- **The agent has no local workspace root.** It uses DB + Redis; the gateway is already
  workspace-free. Sticky routing is not required.
- **Search was a per-request fan-out**, not a scan over the whole catalog: the page is
  bounded at 100 accessible courses, but each course cost about one statement and 1.3 ms.
  A single search was ~106 statements at that bound, so the cost was per concurrent
  request, not per catalog size - it hurt at 1k users, long before 1M. **Fixed in
  `a735dff`**: lessons are matched in one lateral JSONB statement, and the regression test
  pins the statement count against enrollment growth. What remains for P1 is a full-text
  projection so the scan does not depend on the 100-release page.

Reproduce either number with `docs/operations/load/search_bench.py` against a scratch
database (`alembic upgrade head`, then `BENCH_DATABASE_URL=...`). It counts statements with
a `before_cursor_execute` listener and prints the table above.

To verify before P1, not assumed here: where auth sessions are stored, where the outbox
poller is started, and whether any upload path streams through the API.

## 3. Target topology at 1M

```text
client
  |
  v
CDN + WAF + TLS  ---- static: web build (immutable, long cache)
  |
  v
load balancer
  |--- api replicas (stateless, N>=4) ---> PgBouncer ---> Postgres primary
  |                                            |            + read replica(s)
  |                                            +-- Redis (managed, failover)
  |                                            +-- S3/R2 (assets, ledger; presigned uploads)
  |                                            +-- outbox -> api workers (mail, scan, publish)
  |--- agent api replicas (control plane) ---> agent Postgres + Redis
  |                                        \-> agent workers (research, ingest, render)
  |                                        \-> LLM provider (breaker + caps)
  +--- search: Postgres FTS projection now, OpenSearch adapter later (same contract)
```

The web tier caches at the CDN and scales by replica count. The API is stateless. The
agent control plane is stateless; the agent workers are the elastic part and the cost
centre. No new product service is introduced by this diagram - the only new operational
components are a pooler, an edge cache and optionally a search engine, all behind
interfaces that already exist or will be added in P0.

## 4. Phases and exit evidence

Each phase ends with a measurement, not a checklist. A phase that cannot produce its
number is not done.

### P0 - beta, up to ~1k users (blocks go-live)

- Search: replace the scan with a PostgreSQL full-text projection (`tsvector` column +
  GIN index) behind the existing `search()` contract. Keep the response shape.
- Mail: move send to a queued job (outbox + API worker) with retry and a dead-letter row.
- Observability: OpenTelemetry traces, RED metrics per route, plus alerts on disk, queue
  wait, provider error rate and p95.
- Load baseline: k6 mixed read/write and an agent-turn scenario, one hour, thresholds in
  section 5.
- Deploy: web image + three-service compose, proven with `deploy.sh <tag>` and smoke.

Exit: p95 and error budgets met at beta load on one host; a slow SMTP provider cannot
delay sign-up; a search over 100k courses stays under budget; a restore drill passes.

### P1 - 10k users

- Move the data plane to managed services: Postgres with the provider's pooler, managed
  Redis with failover, S3-compatible object storage, and a CDN. The beta box keeps its
  self-hosted data services; nothing in the app should notice the move.
- API/agent/web as independent replica sets behind a load balancer; no sticky sessions.
- Presigned direct-to-object-storage uploads, then queued scanning.

Exit: a replica can be killed mid-run with no user-visible error; pool utilisation stays
below 80% at peak; the load test repeats green at 3x the beta rate; the app reads the
managed endpoints from configuration alone, with no code change.

### P2 - 100k users (the expensive tier)

- Postgres read replica(s) and an explicit read/write split for catalog and search reads.
- A partitioning policy for the hot append-only tables (agent job events already monthly;
  audit and outbox next).
- Search engine adapter (OpenSearch) if FTS stops meeting budget.
- Multi-AZ data services, point-in-time recovery, restore from PITR rehearsed.

Exit: measured headroom at 100k DAU load; a failed primary fails over with a recorded
RTO; the search budget holds at 1M documents.

### P3 - 1M users

- Autoscaling on the API and agent-worker tiers with queue-depth and latency signals.
- A cache tier for the read-heavy catalog projections.
- Per-tenant rate and cost ceilings, with billing-grade usage records.
- Regional capacity plan and a documented capacity model per 100k users.

Exit: the same load test scaled by replica count, with unit cost per active user
recorded. This is the phase where sharding is *considered*, not before.

## 5. Capacity model and budgets

Planning numbers from the blueprint, to be replaced by measurement in P0:

- 1M registered, 10% DAU = ~100k DAU; ~5% peak concurrency = ~5k learners.
- ~10 requests per active learner per minute = ~800 req/s before caching.
- A 2 vCPU instance handles a few hundred req/s for this workload: plan 4-8 replicas.

Budgets to accept, and to fail a phase over:

| path | budget |
|---|---|
| catalog / lesson / progress reads | p95 < 300 ms at 30 rps per instance |
| search | p95 < 500 ms and a constant number of SQL statements per search, independent of enrollment size (was 106 at 100 courses, now 7; the ≤4 target applies once FTS lands in P1) |
| sign-up / verification request | p95 < 400 ms, mail send never in the path |
| agent turn | queue wait < 30 s; user-visible first token streamed; caps enforced |
| database | connections < 80% of pool at peak; no query over 200 ms unindexed |
| provider outage | lessons and quizzes keep p95; agent reports `degraded` |
| restore | recorded RTO/RPO met in a rehearsal, not on paper |

## 6. Owner decisions

| # | Decision | Default I recommend | Why it is not mine |
|---|---|---|---|
| 1 | Managed data services or self-hosted | **Decided 2026-11-21 (owner): managed from P1.** Postgres, Redis and object storage move to managed services at the 10k tier; the beta box stays self-hosted | Recurring cost |
| 2 | Cloud provider | Whatever gives managed Postgres + Redis + object storage + CDN in one region | Contract, residency, cost |
| 3 | Search engine timing | Postgres FTS in P0; OpenSearch only at P2 if FTS misses budget | Cost and a new component |
| 4 | RTO / RPO for beta | RTO 4 h, RPO 15 min | Business tolerance |
| 5 | Does a search engine or queue count as the charter's "fourth service" | No - infrastructure behind an interface, not a product service; record the decision | Charter interpretation |

### What decision 1 commits the code to

Managed from P1 is only cheap if the seams stay standard, so these become review rules,
not preferences:

- standard drivers and wire protocols only (Postgres, Redis, S3 API); no provider-only
  SDKs in the app, no provider-only query features in migrations;
- all endpoints from configuration, so the beta-to-managed move is an env change plus a
  data migration - the monolith already carried a `scale` profile that refuses Compose
  service names, and the same guard belongs in the three-service stack;
- migrations run by the deploy, not by a person on a laptop, and backups come from the
  provider's point-in-time recovery;
- one documented export path (`pg_dump`, bucket sync) for the day a provider is wrong.

## 7. Deliberately deferred

- **Sharding Postgres.** Not before P3; the pooler and replicas carry a long way.
- **Kubernetes.** Replica sets on one orchestrator are enough; k8s adds a control plane
  nobody operates yet.
- **Kafka or a queue product.** `SKIP LOCKED` + leases works to 100k; revisit in P2.
- **Microservice split.** The three services are already the right seams; splitting the
  API further would move the scaling problem, not solve it.
- **Multi-region.** A solved single-region problem is worth more than a distributed one.

## 8. What I would do first

One item, in this order, because it converts judgment into evidence:

1. `scale-baseline-p0` - the search defect is measured and fixed (`a735dff`: 106 -> 7
   statements, regression test in place). What remains for this item: mail out of the
   request path, OTel with the section 5 alerts, and the FTS projection when the accessible
   page stops being the bound.

Everything else in P0/P1 is implementation detail behind those interfaces.
