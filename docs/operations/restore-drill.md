# Restore drill: a real backup into a throwaway instance

Status: passed on the local stack, 2026-11-29. The data, the objects, API health and the
targeted smoke suites all check out. The full platform suite, the Caddy/web smoke and the
encrypted off-server path were not run; those are named in §4 and §6. No production data
was involved. This is the S6 check the roadmap asks for: "restore the latest backup into a
fresh environment, run the smoke suite, record elapsed time and data loss window".

The drill proves the data path for the **compose stack** (`monolith/runtime/compose.yaml`
locally, `monolith/deploy/compose.prod.yaml` in production): PostgreSQL, the MinIO
objects and the MyTutorOS state volume. It does not prove the production scripts'
encryption or off-server copy, and it does not prove point-in-time recovery. Both are
named as gaps below.

| | |
| --- | --- |
| Commit under test | `7a13f10d` (`origin/main`) |
| Host | Windows 11 laptop, Docker Desktop, 2 vCPU and 1.9 GB available to Docker |
| Source | local stack `my-tutor-os-local`, database `my_tutor_os`, PostgreSQL 16.6 |
| Target | throwaway PostgreSQL on `127.0.0.1:55434`, volume `drill-restore-pgdata` |
| Data set | dev-scale: 21 accounts, 13 courses, 1 enrollment |

## 1. What the backup contains

The local stack stores its data in three compose volumes. The drill backed up the same
three parts `monolith/deploy/scripts/backup.sh` backs up, with the same tools, but wrote
plain files instead of streaming them through `age`:

| Part | Volume | Method | Artifact |
| --- | --- | --- | --- |
| Database | `my-tutor-os-local_postgres_data` | `pg_dump -Fc` inside the postgres container | `postgres.dump` (936,607 B) |
| Uploaded objects | `my-tutor-os-local_minio_data` | `tar` of the volume, read-only mount | `minio-data.tar` (935,936 B) |
| Agent / app state | `my-tutor-os-local_deeptutor_state` | `tar` of the volume, read-only mount | `deeptutor-state.tar` (1,536 B) |

Commands actually run (PowerShell; the container names come from the local compose project):

```powershell
docker exec my-tutor-os-local-postgres-1 sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > postgres.dump
docker run --rm --user 0:0 --entrypoint tar -v my-tutor-os-local_minio_data:/src:ro alpine:3.20 -C /src -cf - . > minio-data.tar
docker run --rm --user 0:0 --entrypoint tar -v my-tutor-os-local_deeptutor_state:/src:ro alpine:3.20 -C /src -cf - . > deeptutor-state.tar
```

SHA-256 of the artifacts:

```
88d1ad348d8544b76b9446fb4e422fb5713c3120ab78a568a32ebfa27378709b  postgres.dump
022e0e00a6970a3aa8868c976020588d72f94ca2b07ab9e8da8541d5f369e10a  minio-data.tar
a34a26c69274258843bfe3c74721bd4dc6fe0077f43371cd7f62a4fadb19bb9c  deeptutor-state.tar
```

The dump is `-Fc` (custom format, restorable with `pg_restore`). It carries the schema,
the data and `alembic_version = 0033_agent_run_events`; it does not carry roles or grants.

## 2. Timings

Wall clock on the host above. Docker volume I/O dominates these numbers; they are
laptop-bound and must be re-measured on the target VM before they are used for RTO.

| Step | Time |
| --- | --- |
| `pg_dump` (18 MB database) | 16.8 s |
| MinIO volume tar (14 data objects, 801,930 B) | 48.2 s |
| State volume tar (empty tree) | 17.6 s |
| **Backup, all three parts** | **82.6 s** |
| Throwaway PostgreSQL: first start, initdb, query-ready | 104.3 s |
| `pg_restore --exit-on-error` | 55.9 s |
| MinIO tar extracted into the throwaway volume | 36.3 s |
| State tar extracted into the throwaway volume | 26.3 s |
| **Restore to a queryable instance** | **222.8 s (3.7 min)** |
| API process start to first `200` on `/api/v1/health` | 8.1 s (warm start; the first start, right after the restore I/O, answered within 20 s) |
| **Restore to a serving API** | **3.8–4.0 min** |
| Smoke: health and route suite (14 tests) | 21.6 s |
| Smoke: auth and learning suite (5 tests) | 51.5 s |
| Smoke: health probe | < 1 s |

The 104 s PostgreSQL start includes `initdb` on a fresh volume at 2 vCPU; a restore into
an already-initialised volume skips it. The restore of 18 MB taking 56 s is fsync-bound
on this laptop, not a property of the dump.

## 3. Proof that the restore holds the same data

Restored into a second instance on a different port and a different volume
(`drill-restore-pgdata`, `127.0.0.1:55434`); the restore was written only to that instance.

Row counts, source vs restored, taken with the same query:

| Table | Source | Restored |
| --- | ---: | ---: |
| `platform_users` | 21 | 21 |
| `platform_tenants` | 21 | 21 |
| `platform_memberships` | 21 | 21 |
| `platform_courses` | 13 | 13 |
| `platform_course_releases` | 3 | 3 |
| lessons in `platform_courses.content` (JSONB) | 57 | 57 |
| `platform_learning_enrollments` | 1 | 1 |
| `platform_learning_progress` | 4 | 4 |
| `platform_learning_attempts` | 7 | 7 |
| `platform_learning_activity` | 46 | 46 |
| `platform_assets` | 0 | 0 |
| `alembic_version` | 1 (`0033_agent_run_events`) | 1 (`0033_agent_run_events`) |

A full comparison over all 67 public tables returned identical counts
(`ALL_TABLE_COUNTS_IDENTICAL`); the restored database has 67 tables and 190 indexes.
Database size is 14 MB restored against 18 MB live (bloat not carried over).

Object store: 14 data objects, 801,930 bytes, every SHA-256 identical between the source
volume and the restored volume (`ALL_DATA_OBJECT_CHECKSUMS_IDENTICAL`). The volume held 44
files at backup time; the other 30 are MinIO's own `.minio.sys` metadata, which is not user
data and is listed under gaps. After the live MinIO restarted it had 50 files while the
restored volume still had 44 — every difference was under `.minio.sys`, none in the objects.

## 4. Smoke suite

Against the restored instance, from the checked-out code, with
`PLATFORM_DATABASE_URL=postgresql+psycopg://tutor@127.0.0.1:55434/my_tutor_os`:

```
GET /api/v1/health  ->  200  {"status": "ok"}
```

That endpoint is not blind: it runs one pooled `SELECT 1` behind a one-second deadline
(`mytutoros/platform/liveness.py`), so a 200 means the restored database answered. The
answer came from the API process pointed at `127.0.0.1:55434`, not at the live database.

Platform tests, pointed at the restored instance (`PLATFORM_TEST_DATABASE_URL`): each test
creates and drops its own `test_platform_<hex>` schema, so the restored `public` schema
was only read. A scratch Redis was started for the run: the auth routes refuse with 503
when no rate-limit store answers, which is the same state a freshly restored stack is in
until Redis is started.

```
PLATFORM_TEST_DATABASE_URL=postgresql+psycopg://tutor@127.0.0.1:55434/my_tutor_os \
PLATFORM_REDIS_URL=redis://127.0.0.1:56380/0 \
  python -m pytest tests/platform/test_liveness.py tests/platform/test_database_unavailable.py \
    tests/platform/test_app_routes.py tests/platform/test_database_boot_gate.py -q
```

Result: **14 passed in 21.6 s.**

A second run covered the auth and learning paths:

```
python -m pytest tests/platform/test_app_routes.py tests/platform/identity/test_http.py \
  tests/platform/identity/test_recovery_verifies.py::test_consuming_a_recovery_token_verifies_the_mailbox \
  tests/platform/learning/test_recommendations.py::test_completed_course_is_not_recommended_again -q
```

Result: **5 passed in 51.5 s** (one test repeats from the first run; the union is 18 tests).
Without the scratch Redis the same tests failed with `503` on sign-up and no `csrf_token` on
`/api/v1/auth/session` — an environment fault, reproduced on an empty database, not a
restore defect.

The whole `tests/platform` directory was not run to completion: every test rebuilds the
31-migration schema, so the run reached 4% (72 tests) after six minutes on this 2 vCPU
laptop. The suites above are the ones that exercise the restored data path; the rest are
not a restore check and belong to the normal pre-merge gate.

`monolith/deploy/scripts/smoke-check.sh` was **not** run: it checks the Caddy edge, TLS
and the web app, and the drill restored the data tier only.

## 5. Data-loss window

The dump is a transactionally consistent snapshot taken at the moment `pg_dump` starts
(20:48:56 local; the three artifacts finished at 20:50:19). Everything written after that
instant is absent from the backup.

- **Production cadence:** the nightly backup gives an RPO of up to 24 h plus the 83 s the
  backup takes. There is no WAL archiving, so there is no point-in-time recovery inside
  that window.
- **During the backup:** `backup.sh` stops `api` and `worker` first, so the dump and the
  object tar describe the same instant; requests that arrive in the stop window fail
  rather than being written after the dump. The drill could not reproduce the stop (the
  local stack has no writer traffic worth stopping) and took the dump with the API live.
  That is safe here only because `platform_assets = 0`: there is no database row that
  could point at an object written after the tar started.
- **Measured loss in this drill:** the table in §3 was captured at restore time and matched
  exactly. At 21:12 local, 23 minutes after the snapshot, a new account appeared on the live
  local stack (22 accounts now against the 21 in the backup). The restored instance does not
  have it and cannot: it was written after the dump. That is the window in miniature, not a
  restore defect.

## 6. What is not backed up

Named deliberately; each one is a real hole in a restore, not a footnote.

1. **`monolith/deploy/.env`, including `PLATFORM_AGENT_KEY_ENCRYPTION_KEY`.** The database stores
   BYOK provider keys sealed with this key. A restore without the same key brings rows
   back as ciphertext nobody can open. `PLATFORM_SIGNING_KEY` matters the same way for
   anything signed with it. The backup covers data, not the secret material needed to
   read it.
2. **The deletion ledger and the staged-object registry.** Excluded on purpose: restoring
   an old database must never resurrect a deleted account, and the ledger is the authority
   that suppresses it. The drill used an empty ledger, so it did not exercise that
   suppression (the production `restore-rehearsal.sh` does, with a real deleted subject).
3. **Redis** (`compose.prod.yaml`; `compose.market.yaml` keeps these counters in the `platform_rate_limits` table, which is inside the database backup and needs nothing started). It holds rate-limit counters, not learner data. After a restore the counters
   start empty, so a burst can briefly exceed the intended limits until the windows refill.
   It must still be started: without a reachable Redis, `/api/v1/health` is green while
   sign-up, sign-in and every rate-limited route return 503. A restored stack that has not
   started Redis looks healthy to a database probe and cannot authenticate anyone.
4. **Caddy data / TLS certificates.** Reissued automatically; nothing to restore.
5. **The ClamAV signature volume.** Re-downloaded on start.
6. **PostgreSQL roles and grants.** `pg_dump` without `--globals`/`--create` restores
   objects owned by nobody (`--no-owner`); the target cluster must already have the
   application role. A restore into a cluster with different roles needs a role step.
7. **MinIO's own metadata.** The tar is taken while MinIO is running (production stops
   `api` and `worker`, not `minio`), so `.minio.sys` may be torn even though the objects
   are immutable. Expect to run `mc admin heal` after a real restore; the drill's object
   checksums were identical because the objects themselves do not change.
8. **Off-server copy and encryption.** `backup.sh` streams through `age` and copies with
   `rclone`, then verifies the remote. The drill wrote plain files to local disk. Losing
   the host still loses the backup until the remote copy is exercised.
9. **A backup method for external object storage.** The tar assumes MinIO on a local
   volume. If assets move to S3, this part needs bucket versioning or replication instead.
10. **Mailpit's local mail store.** Local only; production sends through the relay and
    does not keep mail in a volume.

## 7. Failure modes to expect

- **Volume ownership.** Both tars were created and extracted as root (`--user 0:0`).
  Extracting as a non-root user, or restoring a tar whose numeric owners do not exist on
  the target, leaves MinIO or the app unable to read its own files. Check ownership after
  extract, not only the file count.
- **Migration skew.** A backup is only restorable by code that understands its schema. The
  dump pins `alembic_version`; the deploy must run `alembic upgrade head` against the
  restored database before the API starts, and code older than the dump will fail on
  columns it does not know.
- **A database bigger than the disk.** `pg_dump` writes roughly the database size, and the
  restore writes it again plus WAL. `backup.sh` has no free-space preflight, so a full disk
  fails mid-dump or mid-restore, not before it starts.
- **Readiness false positive (hit in this drill).** `pg_isready` answered while the
  PostgreSQL entrypoint's temporary init server was up; the following `pg_restore` failed
  with `FATAL: the database system is shutting down`. A restore must wait for a real
  `SELECT 1` against the final server, not for `pg_isready`.
- **Backing up a stack that is still migrating (hit in this drill).** The first dump was
  taken while `mtos start` was still bringing the stack up: a count query around it found
  the `alembic_version` table not yet created. That dump was discarded and retaken after
  `0033_agent_run_events` was confirmed. Take the backup only when the stack reports
  ready, or stop the writers first.
- **A green health check that cannot sign anyone in.** The health endpoint checks the
  database only. With the database restored and no Redis, it returns 200 while auth routes
  return 503. A restore runbook must start Redis where it is the store (or accept that auth is down) before it
  calls the stack healthy.
- **Deleted accounts coming back.** Without the live ledger mounted read-only, a restored
  database re-activates accounts that were deleted after the backup.
- **Disk and time at scale.** These timings come from a 2 vCPU laptop with 1.9 GB for
  Docker. At 1k users the database is still small; at 1M the object store and the 24 h
  RPO become the binding constraints, not the dump.

## 8. The desktop backup path

`desktop/src/backup.js` is a different backup for a different deployment. It snapshots a
desktop **home** — `pgdata` (the raw PostgreSQL cluster directory), `assets`, and
`state/upstream` — into `<home>/backups/<YYYYMMDD-HHMMSS>/`, with a SHA-256 per file, a
30-day expiry, five-snapshot retention, and a restore that verifies every checksum and
renames each replaced directory aside before copying.

- It covers the **same three categories of data** (database, uploaded assets, agent state)
  for a desktop install of the same product.
- It does **not** cover the compose stack: no `minio_data` bucket layout, no
  `deeptutor_state` volume, no `pg_dump`. It is a physical copy of a cluster that must be
  stopped first, so it cannot be restored into the server's PostgreSQL volume safely, and
  a server backup cannot be restored into a desktop home. The two paths are not
  interchangeable; do not cite the desktop snapshot as a server backup.

## 9. Teardown

The throwaway instance was removed after the checks:

```powershell
docker rm -f drill-restore-pg
docker volume rm drill-restore-pgdata drill-restore-minio drill-restore-state
docker network rm drill-restore-net
```

Proof it is gone: `docker ps -a` has no `drill-restore-*` container, `docker volume ls`
has no `drill-restore-*` volume, and nothing listens on `127.0.0.1:55434` or `127.0.0.1:56380`.
The drill performed only `pg_dump` and read-only mounts against the live volumes; the
running stack's own writes since then (one signup at 21:12) are separate from the restore.

## 10. Re-running it

1. Start the stack with `pwsh monolith/runtime/mtos.ps1 start`, wait until it reports ready,
   and confirm `alembic_version` is populated before taking the backup.
2. Repeat §1 against the volumes of the checkout under test. Keep the artifacts outside the
   repository.
3. Create the throwaway network, volume and container on a different port; wait for
   `psql -c 'SELECT 1'`, not `pg_isready`.
4. `pg_restore --no-owner --exit-on-error`, extract the two tars into their own volumes,
   and compare row counts and object checksums as in §3.
5. Start the API from the checked-out code with `PLATFORM_DATABASE_URL` pointed at the
   throwaway database; require `200 {"status":"ok"}` from `/api/v1/health`; run the
   platform tests with `PLATFORM_TEST_DATABASE_URL` pointed at it.
6. Tear down and prove it, as in §9.
