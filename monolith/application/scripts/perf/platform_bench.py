"""Measured platform API benchmark: p50/p95, SQL statement counts and DB time per request.

It runs the real FastAPI app in-process against a throwaway ``perf_*`` database, with one
SQLAlchemy ``before_cursor_execute``/``after_cursor_execute`` listener that counts and times
every statement. Redis rate limiting is replaced by an in-memory limiter because the owner's
Redis must not be touched; it is not part of the measured path (one fixed round trip per
limited route, identical before and after any change).

Usage, from ``monolith/application`` with the project venv::

    python -m scripts.perf.platform_bench seed
    python -m scripts.perf.platform_bench bench
    python -m scripts.perf.platform_bench explain --endpoint plans/today

Every command refuses a database that is not PostgreSQL on loopback, on the owner's port
55432, or named without the ``perf_`` prefix. Set ``PERF_DATABASE_URL``; never point it at
``my_tutor_os``.
"""

from __future__ import annotations

import argparse
from collections import defaultdict
from dataclasses import dataclass, field
import json
import os
from pathlib import Path
import statistics
import tempfile
import threading
import time
from typing import Callable

from scripts.perf import dataset

DEFAULT_MANIFEST = Path(tempfile.gettempdir()) / "mytutoros-perf-manifest.json"
DEFAULT_WARMUP = 20
DEFAULT_ITERATIONS = 200


def _scrub_environment() -> None:
    """Keep the owner's platform.env out of the benchmark process.

    Every setting the app needs is passed explicitly by :func:`make_app`; a leftover
    PLATFORM_DATABASE_URL or PLATFORM_REDIS_URL must never be read here.
    """
    for name in [name for name in os.environ if name.startswith("PLATFORM_")]:
        os.environ.pop(name, None)
    os.environ["PLATFORM_SIGNUP_CHALLENGE"] = "off"
    os.environ["PLATFORM_MAINTENANCE"] = "false"


def _database_url(explicit: str | None) -> str:
    url = explicit or os.environ.get("PERF_DATABASE_URL", "")
    if not url:
        raise SystemExit("set PERF_DATABASE_URL to a throwaway perf_* database on loopback")
    dataset.guard_database_url(url)
    return url


class MemoryRateLimiter:
    """Always-allow stand-in for the Redis limiter. The measured work is unchanged."""

    def require_ready(self, **_kwargs):
        return None

    def hit(self, _key, _limit, _window):
        from mytutoros.platform.ratelimit import RateDecision

        return RateDecision(allowed=True)

    def count_failure(self, _name, _window):
        return 0

    def lock_remaining(self, _name):
        return 0

    def start_lock(self, _name, _seconds):
        return None

    def clear(self, *_names):
        return None


class MemoryStorage:
    def __init__(self):
        self.objects = {}

    def put(self, key, data, mime_type):
        self.objects[key] = (data, mime_type)

    def read(self, key):
        import io

        return io.BytesIO(self.objects[key][0])

    def delete(self, key):
        self.objects.pop(key, None)


class SqlRecorder:
    """Counts and times every statement the app issues on one engine."""

    def __init__(self):
        self.recording = False
        self.entries: list[tuple[str, object, float]] = []
        self._lock = threading.Lock()

    def attach(self, engine) -> None:
        from sqlalchemy import event

        event.listen(engine, "before_cursor_execute", self._before)
        event.listen(engine, "after_cursor_execute", self._after)

    def _before(self, conn, _cursor, _statement, _parameters, _context, _executemany):
        if self.recording:
            conn.info.setdefault("perf_started", []).append(time.perf_counter())

    def _after(self, conn, _cursor, statement, parameters, _context, _executemany):
        if not self.recording:
            return
        started = conn.info.get("perf_started") or []
        began = started.pop() if started else time.perf_counter()
        with self._lock:
            self.entries.append((statement, parameters, (time.perf_counter() - began) * 1000))

    def reset(self) -> None:
        with self._lock:
            self.entries = []

    def snapshot(self) -> list[tuple[str, object, float]]:
        with self._lock:
            return list(self.entries)


def make_engine(url: str):
    from mytutoros.platform.database import make_engine

    return make_engine(url)


def make_app(engine, session_factory):
    from mytutoros.platform.app import create_app
    from mytutoros.platform.config import PlatformSettings

    ledger = Path(tempfile.gettempdir()) / "mytutoros-perf-deletions.jsonl"
    ledger.write_text("", encoding="utf-8")
    settings = PlatformSettings(
        profile="local",
        environment="development",
        database_url=str(engine.url),
        frontend_origins=("http://localhost:3000",),
        insecure_loopback_cookies=True,
        signup_challenge="off",
        maintenance=False,
        agent_enabled=False,
        redis_url=None,
        smtp_host=None,
        deletion_ledger_path=str(ledger),
        staged_objects_path=None,
        agent_state_root=None,
    )
    return create_app(
        settings,
        session_factory=session_factory,
        storage=MemoryStorage(),
        rate_limiter=MemoryRateLimiter(),
    )


@dataclass
class Target:
    """One measured request, with optional per-request state (the draft's If-Match)."""

    name: str
    method: str
    path: str
    body: dict | None = None
    headers: dict = field(default_factory=dict)
    state: dict = field(default_factory=dict)
    on_response: Callable[[dict, object], None] | None = None

    def call(self, client):
        headers = {**self.headers, **self.state.get("headers", {})}
        body = self.state.get("body", self.body)
        response = client.request(self.method, self.path, json=body, headers=headers)
        if self.on_response is not None:
            self.on_response(self.state, response)
        return response


def targets(manifest: dict) -> list[Target]:
    learner = manifest["learner"]
    base_headers = {
        "X-Tenant-ID": learner["tenant_id"],
        "Origin": "http://localhost:3000",
        "X-CSRF-Token": learner["csrf_token"],
    }
    course_id = manifest["course_id"]
    enrollment_id = manifest["enrollment_id"]
    release_ids = manifest["release_ids"]
    ops_state = {
        "headers": {"If-Match": f'"{manifest["course_revision"]}"'},
        "body": {
            "ops": [
                {
                    "op": "update_course",
                    "patch": {"description": "Perf harness block save"},
                }
            ]
        },
    }

    def take_etag(state, response):
        etag = response.headers.get("ETag")
        if etag:
            state["headers"] = {**state["headers"], "If-Match": etag}

    def build() -> list[Target]:
        return [
            Target("health", "GET", "/api/v1/health"),
            Target("auth/session", "GET", "/api/v1/auth/session", headers=base_headers),
            Target("ui/context", "GET", "/api/v1/ui/context", headers=base_headers),
            Target("agent/status", "GET", "/api/v1/agent/status", headers=base_headers),
            Target("courses", "GET", "/api/v1/courses?limit=25", headers=base_headers),
            Target(
                "courses/accessible",
                "GET",
                "/api/v1/courses/accessible?limit=100",
                headers=base_headers,
            ),
            Target("course", "GET", f"/api/v1/courses/{course_id}", headers=base_headers),
            Target(
                "lesson",
                "GET",
                f"/api/v1/enrollments/{enrollment_id}/lessons/{manifest['lesson_id']}",
                headers=base_headers,
            ),
            Target(
                "block save (POST ops)",
                "POST",
                f"/api/v1/courses/{course_id}/ops",
                headers=base_headers,
                state=ops_state,
                on_response=take_etag,
            ),
            Target("plans/today", "GET", "/api/v1/plans/today", headers=base_headers),
            Target("goals", "GET", "/api/v1/goals?limit=100", headers=base_headers),
            Target("me/streak", "GET", "/api/v1/me/streak", headers=base_headers),
            Target(
                "enrollments?summary",
                "GET",
                "/api/v1/enrollments?summary=true&limit=100",
                headers=base_headers,
            ),
            Target(
                "releases/{id}",
                "GET",
                f"/api/v1/releases/{manifest['release_id']}",
                headers=base_headers,
            ),
            Target("mastery/topics", "GET", "/api/v1/mastery/topics", headers=base_headers),
            Target("recommendations", "GET", "/api/v1/recommendations", headers=base_headers),
            Target("learning-profile", "GET", "/api/v1/learning-profile", headers=base_headers),
            Target(
                "catalog/listings",
                "GET",
                "/api/v1/catalog/listings?limit=100",
                headers=base_headers,
            ),
        ]

    # The release fan-out the home page performs: one read per enrolled release.
    releases = []
    for index, release_id in enumerate(release_ids[:6]):
        releases.append(
            Target(
                f"home fan-out release[{index}]",
                "GET",
                f"/api/v1/releases/{release_id}",
                headers=base_headers,
            )
        )
    return build() + releases


def _percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    position = fraction * (len(ordered) - 1)
    lower = int(position)
    upper = min(lower + 1, len(ordered) - 1)
    weight = position - lower
    return ordered[lower] * (1 - weight) + ordered[upper] * weight


@dataclass
class Result:
    name: str
    status: int
    p50: float
    p95: float
    sql: int
    db_ms: float
    response_bytes: int
    iterations: int

    def as_dict(self) -> dict:
        return {
            "endpoint": self.name,
            "status": self.status,
            "p50_ms": round(self.p50, 2),
            "p95_ms": round(self.p95, 2),
            "sql_statements": self.sql,
            "db_ms_per_request": round(self.db_ms, 2),
            "response_bytes": self.response_bytes,
            "iterations": self.iterations,
        }


def measure(client, recorder: SqlRecorder, target: Target, warmup: int, iterations: int):
    for _ in range(warmup):
        target.call(client)
    wall, sql_counts, db_times, sizes = [], [], [], []
    status = 0
    for _ in range(iterations):
        recorder.reset()
        began = time.perf_counter()
        response = target.call(client)
        wall.append((time.perf_counter() - began) * 1000)
        entries = recorder.snapshot()
        sql_counts.append(len(entries))
        db_times.append(sum(entry[2] for entry in entries))
        sizes.append(len(response.content))
        status = response.status_code
    return Result(
        name=target.name,
        status=status,
        p50=_percentile(wall, 0.5),
        p95=_percentile(wall, 0.95),
        sql=int(statistics.median(sql_counts)),
        db_ms=statistics.median(db_times),
        response_bytes=int(statistics.median(sizes)),
        iterations=iterations,
    )


def _print_table(results: list[Result], warmup: int) -> None:
    header = (
        f"{'endpoint':<26}{'status':>7}{'p50 ms':>9}{'p95 ms':>9}{'sql':>6}{'db ms':>8}{'bytes':>9}"
    )
    print(header)
    print("-" * len(header))
    for result in results:
        print(
            f"{result.name:<26}{result.status:>7}{result.p50:>9.1f}{result.p95:>9.1f}"
            f"{result.sql:>6}{result.db_ms:>8.2f}{result.response_bytes:>9}"
        )
    print(
        f"\nN = {results[0].iterations if results else 0}, warm-up = {warmup}, in-process ASGI app"
    )


def _pool_report(engine) -> dict:
    pool = engine.pool
    return {
        "class": type(pool).__name__,
        "size": getattr(pool, "size", lambda: None)(),
        "max_overflow": getattr(pool, "_max_overflow", None),
        "pre_ping": getattr(engine.pool, "_pre_ping", None),
    }


def command_seed(args) -> int:
    from mytutoros.platform.database import make_engine, make_session_factory

    url = _database_url(args.database_url)
    engine = make_engine(url)
    manifest = dataset.seed(
        make_session_factory(engine), courses=args.courses, learners=args.learners
    )
    engine.dispose()
    path = Path(args.manifest)
    path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(
        json.dumps(
            {
                key: manifest[key]
                for key in ("database", "users", "courses", "published_courses", "enrollments")
            },
            indent=2,
        )
    )
    print(f"manifest: {path}")
    print("pool (app engine, defaults):", _pool_report(make_engine(url)))
    return 0


def _load_manifest(path: str) -> dict:
    manifest = json.loads(Path(path).read_text(encoding="utf-8"))
    if not manifest.get("learner", {}).get("session_token"):
        raise SystemExit(f"{path} is not a perf manifest; run the seed command first")
    return manifest


def _current_revision(engine, course_id: str) -> int:
    """The draft's revision now: a previous write run may have moved it past the manifest."""
    from sqlalchemy import text

    with engine.connect() as connection:
        value = connection.execute(
            text("SELECT revision FROM platform_courses WHERE id = :id"), {"id": course_id}
        ).scalar()
    if value is None:
        raise SystemExit("the manifest course is gone; run the seed command again")
    return int(value)


def command_bench(args) -> int:
    from fastapi.testclient import TestClient

    from mytutoros.platform.database import make_session_factory

    url = _database_url(args.database_url)
    manifest = _load_manifest(args.manifest)
    engine = make_engine(url)
    manifest["course_revision"] = _current_revision(engine, manifest["course_id"])
    recorder = SqlRecorder()
    recorder.attach(engine)
    app = make_app(engine, make_session_factory(engine))
    results = []
    wanted = set(args.endpoint) if args.endpoint else None
    with TestClient(app) as client:
        client.cookies.set("mt_session", manifest["learner"]["session_token"])
        recorder.recording = True
        for target in targets(manifest):
            if wanted and target.name not in wanted:
                continue
            results.append(measure(client, recorder, target, args.warmup, args.iterations))
        recorder.recording = False
    engine.dispose()

    print(f"database: {engine.url.database}; pool: {_pool_report(engine)}")
    _print_table(results, args.warmup)
    if args.json:
        Path(args.json).write_text(
            json.dumps([result.as_dict() for result in results], indent=2), encoding="utf-8"
        )
        print(f"json: {args.json}")
    return 0


def _explain(connection, statement: str, parameters) -> list[str]:
    with connection.cursor() as cursor:
        cursor.execute(f"EXPLAIN (ANALYZE, BUFFERS) {statement}", parameters)
        return [row[0] for row in cursor.fetchall()]


def command_explain(args) -> int:
    from fastapi.testclient import TestClient

    from mytutoros.platform.database import make_session_factory

    url = _database_url(args.database_url)
    manifest = _load_manifest(args.manifest)
    engine = make_engine(url)
    manifest["course_revision"] = _current_revision(engine, manifest["course_id"])
    recorder = SqlRecorder()
    recorder.attach(engine)
    app = make_app(engine, make_session_factory(engine))
    wanted = set(args.endpoint) if args.endpoint else None
    plans = []
    with TestClient(app) as client:
        client.cookies.set("mt_session", manifest["learner"]["session_token"])
        recorder.recording = True
        for target in targets(manifest):
            if wanted and target.name not in wanted:
                continue
            target.call(client)
            entries = recorder.snapshot()
            recorder.reset()
            grouped = defaultdict(list)
            for statement, parameters, duration in entries:
                grouped[(statement, json.dumps(parameters, default=str))].append(duration)
            ranked = sorted(grouped.items(), key=lambda item: -sum(item[1]))
            for (statement, parameters_json), durations in ranked[: args.top]:
                if not statement.lstrip().upper().startswith(("SELECT", "WITH")):
                    continue
                plans.append(
                    {
                        "endpoint": target.name,
                        "ms": round(sum(durations), 2),
                        "runs": len(durations),
                        "statement": statement,
                        "parameters": json.loads(parameters_json),
                    }
                )
        recorder.recording = False
    raw = engine.raw_connection()
    try:
        driver = raw.driver_connection
        for plan in plans:
            print(
                f"\n=== {plan['endpoint']}  ({plan['runs']} run(s), {plan['ms']} ms) ===\n"
                f"{plan['statement']}"
            )
            try:
                for line in _explain(driver, plan["statement"], plan["parameters"]):
                    print(line)
            except Exception as error:  # a plan is diagnostic output; never hide the request
                print(f"EXPLAIN skipped: {type(error).__name__}: {error}")
    finally:
        raw.close()
        engine.dispose()
    return 0


def command_sql(args) -> int:
    """One request per endpoint, then every statement grouped by text with its count."""
    from fastapi.testclient import TestClient

    from mytutoros.platform.database import make_session_factory

    url = _database_url(args.database_url)
    manifest = _load_manifest(args.manifest)
    engine = make_engine(url)
    manifest["course_revision"] = _current_revision(engine, manifest["course_id"])
    recorder = SqlRecorder()
    recorder.attach(engine)
    app = make_app(engine, make_session_factory(engine))
    wanted = set(args.endpoint) if args.endpoint else None
    with TestClient(app) as client:
        client.cookies.set("mt_session", manifest["learner"]["session_token"])
        recorder.recording = True
        for target in targets(manifest):
            if wanted and target.name not in wanted:
                continue
            recorder.reset()
            target.call(client)
            grouped = defaultdict(lambda: [0, 0.0])
            for statement, _parameters, duration in recorder.snapshot():
                key = " ".join(statement.split())
                grouped[key][0] += 1
                grouped[key][1] += duration
            print(
                f"\n=== {target.name} ({sum(item[0] for item in grouped.values())} statements) ==="
            )
            for statement, (count, total) in sorted(
                grouped.items(), key=lambda item: (item[1][0], item[1][1]), reverse=True
            ):
                print(f"{count:>3}x {total:>7.2f} ms  {statement[:150]}")
        recorder.recording = False
    engine.dispose()
    return 0


def main(argv: list[str] | None = None) -> int:
    _scrub_environment()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database-url", default=None)
    parser.add_argument("--manifest", default=str(DEFAULT_MANIFEST))
    subparsers = parser.add_subparsers(dest="command", required=True)

    seed_parser = subparsers.add_parser("seed", help="replace the dataset and write the manifest")
    seed_parser.add_argument("--courses", type=int, default=300)
    seed_parser.add_argument("--learners", type=int, default=50)
    seed_parser.set_defaults(func=command_seed)

    bench_parser = subparsers.add_parser("bench", help="measure every endpoint")
    bench_parser.add_argument("--warmup", type=int, default=DEFAULT_WARMUP)
    bench_parser.add_argument("--iterations", type=int, default=DEFAULT_ITERATIONS)
    bench_parser.add_argument("--endpoint", action="append", default=None)
    bench_parser.add_argument("--json", default=None)
    bench_parser.set_defaults(func=command_bench)

    explain_parser = subparsers.add_parser("explain", help="EXPLAIN ANALYZE the slowest reads")
    explain_parser.add_argument("--endpoint", action="append", default=None)
    explain_parser.add_argument("--top", type=int, default=3)
    explain_parser.set_defaults(func=command_explain)

    sql_parser = subparsers.add_parser("sql", help="group one request's statements by text")
    sql_parser.add_argument("--endpoint", action="append", default=None)
    sql_parser.set_defaults(func=command_sql)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
