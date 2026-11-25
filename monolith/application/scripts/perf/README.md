# Platform performance harness

Measured numbers for the FastAPI + SQLAlchemy platform API, so a change can be argued with
p50/p95, SQL statement count and database time per request instead of a feeling.

Everything runs against a **throwaway** PostgreSQL database created for the run. The harness
refuses any URL that is not PostgreSQL on loopback, not the owner's local port `55432`, or not
named `perf_*`; in particular it refuses `my_tutor_os`. Never point `PERF_DATABASE_URL` at the
owner's running database.

## What is measured

`bench` issues each request through the real app (FastAPI `TestClient`, in-process) and records,
for every request: wall time, the number of SQL statements and the time the driver spent executing
them. It prints p50/p95 over `--iterations` requests after `--warmup` unmeasured ones (defaults:
200 and 20) plus the SQL count, DB time and response size.

The recorded endpoints cover one signed-in learner's home page and one author's editor:

| target | route |
| --- | --- |
| health | `GET /api/v1/health` (harness overhead baseline) |
| auth/session | `GET /api/v1/auth/session` |
| ui/context | `GET /api/v1/ui/context` |
| agent/status | `GET /api/v1/agent/status` |
| courses | `GET /api/v1/courses?limit=25` |
| courses/accessible | `GET /api/v1/courses/accessible?limit=100` |
| course | `GET /api/v1/courses/{id}` |
| lesson | `GET /api/v1/enrollments/{id}/lessons/{lesson_id}` |
| block save | `POST /api/v1/courses/{id}/ops` (one `update_course` op) |
| plans/today | `GET /api/v1/plans/today` |
| goals | `GET /api/v1/goals?limit=100` |
| me/streak | `GET /api/v1/me/streak` |
| enrollments?summary | `GET /api/v1/enrollments?summary=true&limit=100` |
| releases/{id} | `GET /api/v1/releases/{id}` |
| mastery/topics | `GET /api/v1/mastery/topics` |
| recommendations | `GET /api/v1/recommendations` |
| learning-profile | `GET /api/v1/learning-profile` |
| catalog/listings | `GET /api/v1/catalog/listings?limit=100` |
| home fan-out release[i] | `GET /api/v1/releases/{id}` for each of the learner's six enrolled releases |

The last group is the fan-out `/learn/today` performs: one release read per enrolled course.

## The dataset

`seed` replaces the database's content and writes a manifest with the ids the benchmark needs.
The dataset is deterministic (ids come from `uuid5` over a fixed namespace, content from a fixed
PRNG seed), so before and after numbers are measured on the same rows:

- 50 learners in 50 personal tenants, 12 of them also authors, plus one organization.
- 300 authored drafts across the 12 authors, 3–5 modules and 3–5 lessons each, 6–7 blocks per
  lesson (rich text, callouts, a graded quiz, flashcards or a reflection, code). Average draft
  jsonb is about 27 kB, which matches a text-heavy authored course.
- 180 published courses, each with 1–3 releases (immutable snapshots with answer keys moved to
  `platform_release_answers`).
- 400 enrollments (8 per learner, always in another author's course), each with a user-scoped
  grant, lesson progress, quiz attempts, mastery evidence and a 45-day activity log.
- 2 goals, 1 accepted plan with today's items and a learning profile per learner, 20
  notifications per learner, and 3 agent jobs/tasks for the signed-in learner.
- `ANALYZE` runs at the end of the seed: a freshly loaded dataset has no planner statistics and
  every number would be a plan artefact.

## Run it

From `monolith/application`, with the project venv:

```powershell
# once, on the free eval Postgres port (55433); never on 55432 / my_tutor_os
$env:PERF_DATABASE_URL = 'postgresql+psycopg://USER:PASS@127.0.0.1:55433/perf_<name>_<date>'
$env:PLATFORM_DATABASE_URL = $env:PERF_DATABASE_URL
python -m alembic -c alembic.ini upgrade head

python -m scripts.perf.platform_bench seed            # writes %TEMP%/mytutoros-perf-manifest.json
python -m scripts.perf.platform_bench bench --json before.json
python -m scripts.perf.platform_bench explain --endpoint goals --top 3
```

`bench` starts one uvicorn-free process and no servers; stop nothing afterwards. Create the
database with `CREATE DATABASE perf_<name>_<date>` and drop it when the pass is done.

## Reading the numbers

- **Wall time is the noisiest** column: this host runs several agent processes and Docker.
  Compare p50 between two runs of the same seed and treat differences under roughly 10% as noise;
  SQL counts and DB time are stable and are the better signal for a code change.
- `bench` uses the app's own engine, built by `make_engine`, so the pool is the product default:
  `QueuePool(size=5, max_overflow=10, pool_pre_ping=True)`. The report prints it.
- Redis rate limiting is replaced by an always-allow in-memory limiter: the owner's Redis must not
  be written. One rate-limiter call is a fixed cost outside the measured path.
- The in-process `TestClient` adds a few milliseconds of ASGI/client overhead per request; the
  `health` row is that floor. It is the same floor before and after a change.
- `block save` writes and commits, so its wall time also includes PostgreSQL's commit fsync on
  this machine's Docker volume. Read endpoints do not.

## PostgreSQL settings

Server settings are owned by tutor-devops, not this harness. On a 16 GB host with the database in
Docker the defaults (`shared_buffers=128MB`, `work_mem=4MB`) are generous enough for these query
shapes; the measured wins below are query/index changes, not server tuning. Any recommendation to
raise `shared_buffers` or `work_mem` belongs in a doc/PR body for tutor-devops; `fsync` stays on.
