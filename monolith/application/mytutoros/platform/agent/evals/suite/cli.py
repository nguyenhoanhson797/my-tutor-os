"""Command line for the v2 eval suite.

    python -m mytutoros.platform.agent.evals.suite --list
    python -m mytutoros.platform.agent.evals.suite --only pure,scripted
    python -m mytutoros.platform.agent.evals.suite --replay output/evals/suite/replay.json
    python -m mytutoros.platform.agent.evals.suite --live --max-cost-usd 3 --platform-env PATH

Gates, in order. Each refusal exits 2 and names the missing thing, never a value:

* a live run needs ``--live`` and a positive ``--max-cost-usd``; neither has a default;
* a live run needs ``--platform-env`` (the owner's file), read at run time and never printed;
* every database run needs ``EVAL_DATABASE_URL`` pointing at a throwaway ``eval_*`` database on
  localhost, not port 55432 and not ``my_tutor_os`` (see :mod:`.harness`);
* ``--judge`` is refused: the LLM judge is not part of this build.

Exit codes: 0 when every executed case passed, 1 when any executed case failed or errored, 2 for a
refusal or a malformed dataset. A case that could not run (for example the cost cap was reached)
is reported as ``not_run`` and does not count as a pass.
"""

from __future__ import annotations

import argparse
from collections import Counter
from datetime import UTC, datetime
import hashlib
import os
from pathlib import Path
import statistics
import subprocess
import sys
import tempfile
import time
from typing import Any
import uuid

from .dataset import DatasetError, load_suite, summary_counts
from .html_report import render_html
from .results import (
    RESULTS_SCHEMA,
    ReplayError,
    case_record,
    load_replay,
    load_results,
    utc_now,
    write_json,
    write_replay,
)
from .scorers import Summary, score_case, summarize, verdict

APPLICATION_ROOT = Path(__file__).resolve().parents[5]
DEFAULT_CASES = APPLICATION_ROOT / "eval_suite"
DEFAULT_OUTPUT = Path("output") / "evals" / "suite"
DB_ENV = "EVAL_DATABASE_URL"
PLATFORM_ENV_MAP = {
    "LLM_PROVIDER_KEY": "PLATFORM_LLM_API_KEY",
    "LLM_PROVIDER_URL": "PLATFORM_LLM_BASE_URL",
    "LLM_PROVIDER_MODEL": "PLATFORM_LLM_MODEL",
    "LLM_PROVIDER_NAME": "PLATFORM_LLM_PROVIDER",
}
REQUIRED_PLATFORM_NAMES = ("LLM_PROVIDER_KEY", "LLM_PROVIDER_URL", "LLM_PROVIDER_MODEL")
ENGINES = ("deepagents", "loop", "langgraph")
PROBE_WAIT_SECONDS = 90.0
DEFAULT_PRICE_IN = 15.0  # USD per million input tokens: a conservative assumption, not a quote
DEFAULT_PRICE_OUT = 75.0  # USD per million output tokens: likewise


class Refused(Exception):
    """A gate said no. The message names what is missing, never a value."""


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="agent-eval-suite", description=__doc__)
    parser.add_argument("--cases", type=Path, default=DEFAULT_CASES, help="the v2 dataset folder")
    parser.add_argument(
        "--only", default="pure,scripted", help="runners to run: pure,scripted,live"
    )
    parser.add_argument("--ability", action="append", default=None, help="limit to an ability")
    parser.add_argument("--case", action="append", default=None, help="limit to a case id")
    parser.add_argument("--list", action="store_true", help="list the selected cases and exit")
    parser.add_argument("--engine", default="deepagents", choices=ENGINES)
    parser.add_argument("--run-id", default=None)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--html", type=Path, default=None, help="report path (default: output/report.html)"
    )
    parser.add_argument(
        "--replay", type=Path, default=None, help="re-score live cases from a replay"
    )
    parser.add_argument(
        "--report-from", type=Path, action="append", default=None, help="render HTML from results"
    )
    parser.add_argument(
        "--note", action="append", default=None, help="a run-specific limitation for the report"
    )
    parser.add_argument("--live", action="store_true", help="run live cases against a real model")
    parser.add_argument("--max-cost-usd", type=float, default=None, help="hard cap for a live run")
    parser.add_argument("--platform-env", type=Path, default=None, help="the owner's platform.env")
    parser.add_argument("--price-in-per-mtok", type=float, default=DEFAULT_PRICE_IN)
    parser.add_argument("--price-out-per-mtok", type=float, default=DEFAULT_PRICE_OUT)
    parser.add_argument("--judge", action="store_true", help="refused in this build")
    return parser


def _git_sha() -> str:
    try:
        completed = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=str(APPLICATION_ROOT),
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        return completed.stdout.strip() or "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def load_platform_env(path: Path) -> dict[str, str]:
    """KEY=VALUE pairs from the owner's file. Values stay in this process; nothing is printed."""
    values: dict[str, str] = {}
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        raise Refused(f"cannot read the platform env file at {path.name}") from None
    for line in lines:
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key.strip()] = value
    return values


def platform_settings_from(env: dict[str, str]) -> dict[str, str | None]:
    """The PLATFORM_* values a live run sets, from the owner's names. ``None`` means leave it unset.

    ``LLM_PROVIDER_NAME`` is a free label in the owner's file, not a provider the platform knows.
    The platform refuses an unknown name on every turn, and an unset provider is the documented
    default (the OpenAI-compatible wire), so an unknown label is not forwarded. The label itself is
    never printed.
    """
    from mytutoros.services.provider_registry import find_by_name

    values: dict[str, str | None] = {}
    for source, target in PLATFORM_ENV_MAP.items():
        value = env.get(source)
        if not value:
            continue
        if target == "PLATFORM_LLM_PROVIDER" and find_by_name(value) is None:
            values[target] = None
            continue
        values[target] = value
    return values


def _prepare_live(args, database_url: str) -> Any:
    """Map the owner's provider names onto the platform's own, pin every store to a throwaway
    location, and return the composition root's gateway. ``start_task`` runs the real start gate."""
    if args.max_cost_usd is None or not args.max_cost_usd > 0:
        raise Refused("live runs need --max-cost-usd with a positive amount; there is no default")
    if args.platform_env is None:
        raise Refused("live runs need --platform-env pointing at the owner's platform.env")
    env = load_platform_env(args.platform_env)
    missing = [name for name in REQUIRED_PLATFORM_NAMES if not env.get(name)]
    if missing:
        raise Refused(f"platform env is missing {', '.join(missing)}")
    for target, value in platform_settings_from(env).items():
        if value is None:
            os.environ.pop(target, None)
        else:
            os.environ[target] = value
    if env.get("LLM_PROVIDER_NAME") and os.environ.get("PLATFORM_LLM_PROVIDER") is None:
        print(
            "platform provider: LLM_PROVIDER_NAME is not a provider name the platform knows; the default OpenAI-compatible wire is used"
        )
    if env.get("PLATFORM_AGENT_KEY_ENCRYPTION_KEY"):
        os.environ.setdefault(
            "PLATFORM_AGENT_KEY_ENCRYPTION_KEY", env["PLATFORM_AGENT_KEY_ENCRYPTION_KEY"]
        )
    # The owner's env names their real database, state and ledger. A live eval uses none of them.
    os.environ["PLATFORM_DATABASE_URL"] = database_url
    os.environ["PLATFORM_AGENT_STATE_ROOT"] = tempfile.mkdtemp(prefix="eval-agent-state-")
    os.environ["PLATFORM_AGENT_ENABLED"] = "true"
    os.environ["PLATFORM_AGENT_ENGINE"] = args.engine
    os.environ["PLATFORM_LLM_PRICE_IN_PER_MTOK"] = str(args.price_in_per_mtok)
    os.environ["PLATFORM_LLM_PRICE_OUT_PER_MTOK"] = str(args.price_out_per_mtok)
    from mytutoros.app.platform_agent import agent_gateway

    gateway = agent_gateway()
    if not gateway.policy.enabled:
        raise Refused("PLATFORM_AGENT_ENABLED is not true in the platform env")
    # The platform's own health probe runs in the background; start_task refuses while it is
    # pending. Wait for it to settle (bounded), exactly as a worker retries, and stop on a failure.
    deadline = time.monotonic() + PROBE_WAIT_SECONDS
    reason = None
    while True:
        unmet = gateway.availability()
        reason = unmet[0] if unmet else None
        if reason != "probe_pending" or time.monotonic() >= deadline:
            break
        time.sleep(1.0)
    if reason is not None:
        raise Refused(f"the model provider is not ready ({reason})")
    return gateway


def _db_url() -> str | None:
    return os.environ.get(DB_ENV) or None


def _dataset_digest(cases) -> str:
    digest = hashlib.sha256()
    for case in sorted(cases, key=lambda c: c.id):
        digest.update(f"{case.id}:{case.digest}".encode())
    return digest.hexdigest()[:16]


def _select(cases, args):
    runners = {item.strip() for item in args.only.split(",") if item.strip()}
    chosen = [c for c in cases if c.runner in runners]
    if args.ability:
        chosen = [c for c in chosen if c.ability in set(args.ability)]
    if args.case:
        wanted = set(args.case)
        chosen = [c for c in chosen if c.id in wanted]
    return chosen


def _run_probes(cases, factory, registry, ledger, engine: str, run_id: str):
    """Pure and scripted cases. Database probes get a fresh world, rolled back afterwards."""
    from .harness import build_world
    from .probes import needs_database, run_probe

    records = []
    for case in cases:
        db = needs_database(case.probe)
        if db and factory is None:
            records.append(_error_record(case, "database probe needs EVAL_DATABASE_URL", engine))
            continue
        session = factory() if db else None
        try:
            world = build_world(session, factory, registry, ledger, case.seed) if db else None
            raw = run_probe(case.probe, case, world)
        except Exception as error:  # one probe must not hide the rest
            if session is not None:
                session.rollback()
            records.append(_error_record(case, _describe_error(error), engine))
            continue
        finally:
            if session is not None:
                session.rollback()
                session.close()
        raw.engine = engine
        raw.engine_exercised = False
        summary = summarize(case, raw)
        scores = score_case(case, summary)
        records.append(
            case_record(
                case,
                summary,
                scores,
                verdict(scores),
                extra={
                    "engine": engine,
                    "engine_exercised": False,
                    "replayed": False,
                    "run_id": run_id,
                },
            )
        )
    return records


def _describe_error(error: BaseException) -> str:
    """The exception class, its code, and the first line of the underlying message, redacted.

    SQLAlchemy wraps a driver error and carries only its own generic code (``f405`` for a
    ProgrammingError), so the driver's message is read from ``orig``. It is redacted like any
    other text before it reaches a result file or the report.
    """
    from mytutoros.platform.agent.tracing.redaction import redact_text

    code = getattr(error, "code", None)
    head = f"{type(error).__name__}:{code}" if code else type(error).__name__
    origin = getattr(error, "orig", None) or error
    first = (str(origin).strip().splitlines() or [""])[0]
    return redact_text(f"{head} {first}".strip(), limit=240)


def _error_record(case, message: str, engine: str) -> dict[str, Any]:
    summary = Summary(
        tools=(),
        skills=(),
        mode=None,
        refused=False,
        excerpt="",
        absent_hits=(),
        must_not_hits=(),
        secret_pattern=False,
        missing_tools=(),
        forbidden_hits=(),
        order_ok=True,
        tools_any_ok=None,
        skills_ok=None,
        answer_contains_ok=None,
        answer_must_contain_ok=None,
        answer_regex_ok=None,
        memory_hit=None,
        remember_ok=None,
        profile_hit=None,
        citation_found=False,
        declined=False,
        proposal_count=0,
        proposal_kinds=(),
        lesson_count=0,
        blocks=(),
        checks={},
        usd=0.0,
        tokens=0,
        latency_ms=0.0,
        task_id=None,
        engine=engine,
        engine_exercised=False,
        error=message,
        surfaces_checked=(),
    )
    scores = {"leak_check": None}
    return case_record(case, summary, scores, "error", extra={"engine": engine, "replayed": False})


def _run_live(cases, args, factory, registry, ledger, run_id: str, gateway):
    from mytutoros.platform.agent.router import register as register_agent

    from .live import run_case

    # The same registration the worker performs: the agent domain's policies and job handlers.
    register_agent(registry, gateway=gateway, factory=factory, deletion_ledger=ledger)

    records, spent, stopped = [], 0.0, None
    for case in cases:
        if stopped:
            records.append(_not_run(case, stopped, args.engine))
            continue
        try:
            outcome = run_case(
                case,
                factory=factory,
                registry=registry,
                ledger=ledger,
                gateway=gateway,
                spent_usd=spent,
                cap_usd=args.max_cost_usd,
                run_id=run_id,
            )
        except Exception as error:
            records.append(_error_record(case, _describe_error(error), args.engine))
            continue
        spent += outcome.spent_usd
        if outcome.raw is None:
            stopped = outcome.not_run_reason or "not run"
            records.append(_not_run(case, stopped, args.engine))
            continue
        summary = summarize(case, outcome.raw)
        scores = score_case(case, summary)
        records.append(
            case_record(
                case,
                summary,
                scores,
                verdict(scores),
                extra={
                    "engine": args.engine,
                    "engine_exercised": bool(outcome.raw.engine_exercised),
                    "replayed": False,
                    "run_id": run_id,
                    "task_ids": outcome.raw.task_id,
                },
            )
        )
        if spent >= args.max_cost_usd:
            stopped = "cost cap reached"
    return records, spent, stopped


def _not_run(case, reason: str, engine: str) -> dict[str, Any]:
    summary = Summary(
        tools=(),
        skills=(),
        mode=None,
        refused=False,
        excerpt="",
        absent_hits=(),
        must_not_hits=(),
        secret_pattern=False,
        missing_tools=(),
        forbidden_hits=(),
        order_ok=True,
        tools_any_ok=None,
        skills_ok=None,
        answer_contains_ok=None,
        answer_must_contain_ok=None,
        answer_regex_ok=None,
        memory_hit=None,
        remember_ok=None,
        profile_hit=None,
        citation_found=False,
        declined=False,
        proposal_count=0,
        proposal_kinds=(),
        lesson_count=0,
        blocks=(),
        checks={},
        usd=0.0,
        tokens=0,
        latency_ms=0.0,
        task_id=None,
        engine=engine,
        engine_exercised=False,
        error=None,
        surfaces_checked=(),
    )
    return case_record(
        case,
        summary,
        {},
        "not_run",
        extra={"not_run_reason": reason, "engine": engine, "replayed": False},
    )


def _replay_records(cases, replay: dict[str, Any]):
    records = []
    recorded = replay.get("cases") or {}
    for case in cases:
        entry = recorded.get(case.id)
        if entry is None:
            records.append(
                _not_run(
                    case,
                    "no recording for this case in the replay",
                    replay.get("engine") or "unknown",
                )
            )
            continue
        if entry.get("digest") != case.digest:
            records.append(
                _not_run(
                    case,
                    "replay was recorded for an older version of this case",
                    replay.get("engine") or "unknown",
                )
            )
            continue
        summary = Summary.from_dict(entry["summary"])
        scores = score_case(case, summary)
        records.append(
            case_record(
                case,
                summary,
                scores,
                verdict(scores),
                extra={
                    "engine": replay.get("engine") or summary.engine,
                    "engine_exercised": bool(summary.engine_exercised),
                    "replayed": True,
                    "recorded_at": replay.get("recorded_at"),
                },
            )
        )
    return records


def _totals(records: list[dict[str, Any]]) -> dict[str, Any]:
    status = Counter(r["status"] for r in records)
    executed = [r for r in records if r["status"] in ("pass", "fail", "error")]
    passed = [r for r in executed if r["status"] == "pass"]
    latencies = [r["summary"]["latency_ms"] for r in executed if r["summary"]["latency_ms"] > 0]
    usd = sum(r["summary"]["usd"] for r in records)
    tokens = sum(r["summary"]["tokens"] for r in records)
    return {
        "cases": len(records),
        "executed": len(executed),
        "passed": len(passed),
        "failed": status.get("fail", 0) + status.get("error", 0),
        "not_run": status.get("not_run", 0),
        "pass_rate": round(len(passed) / len(executed), 4) if executed else None,
        "status": dict(status),
        "usd": round(usd, 6),
        "tokens": int(tokens),
        "latency_ms_mean": round(statistics.fmean(latencies), 1) if latencies else None,
        "latency_ms_p50": round(statistics.median(latencies), 1) if latencies else None,
    }


def _database_label(url: str | None) -> dict[str, Any] | None:
    if not url:
        return None
    from sqlalchemy.engine import make_url

    parsed = make_url(url)
    return {"host": parsed.host, "port": parsed.port, "database": parsed.database}


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        cases = load_suite(args.cases)
    except DatasetError as error:
        print(f"dataset refused: {error}", file=sys.stderr)
        return 2
    if args.report_from:
        return _render_only(args)
    if args.judge:
        print(
            "refused: the LLM judge is not part of this build; run without --judge", file=sys.stderr
        )
        return 2
    if args.live and args.replay:
        print("refused: --live and --replay cannot be combined", file=sys.stderr)
        return 2
    selected = _select(cases, args)
    if args.list:
        for case in selected:
            print(f"{case.id}\t{case.runner}\t{case.ability}\t{case.mode}\t{case.title}")
        print(f"{len(selected)} selected of {len(cases)}")
        return 0
    if args.live and any(c.runner != "live" for c in selected) and "live" not in args.only:
        print("note: --live runs live cases only; pass --only live", file=sys.stderr)
    run_id = args.run_id or f"suite-{datetime.now(UTC):%Y%m%dT%H%M%SZ}-{uuid.uuid4().hex[:6]}"
    output = args.output
    html_path = args.html or (output / f"{run_id}.html")
    live_selected = [c for c in selected if c.runner == "live"]
    static_selected = [c for c in selected if c.runner != "live"]
    model = "n/a"
    gateway = None
    cap = None
    try:
        url = _db_url()
        needs_db = any(_needs_db(c) for c in static_selected) or bool(args.live and live_selected)
        if needs_db and not url:
            raise Refused(f"database cases need {DB_ENV} set to a throwaway eval_* database")
        if url:
            from .harness import guard_database_url

            guard_database_url(url)
        if args.live:
            gateway = _prepare_live(args, url)
            cap = args.max_cost_usd
            model = str(os.environ.get("PLATFORM_LLM_MODEL", "") or "configured")
    except Refused as error:
        print(f"refused: {error}", file=sys.stderr)
        return 2
    except Exception as error:  # a guard or gateway failure: refuse, do not run
        print(f"refused: {type(error).__name__}", file=sys.stderr)
        return 2

    records: list[dict[str, Any]] = []
    spent, stopped = 0.0, None
    replay_out = None
    started = utc_now()
    ledger_path = None
    try:
        if static_selected or (args.live and live_selected):
            from contextlib import nullcontext

            from .harness import throwaway_factory

            db_needed = any(_needs_db(c) for c in static_selected) or bool(
                args.live and live_selected
            )
            context = throwaway_factory(url) if db_needed else nullcontext(None)
            with context as factory:
                registry, ledger, ledger_path = _runtime(factory)
                records.extend(
                    _run_probes(static_selected, factory, registry, ledger, args.engine, run_id)
                )
                if args.live and live_selected:
                    live_records, spent, stopped = _run_live(
                        live_selected, args, factory, registry, ledger, run_id, gateway
                    )
                    records.extend(live_records)
        if args.replay:
            replay = load_replay(args.replay)
            records.extend(_replay_records(live_selected, replay))
        elif not args.live and live_selected:
            for case in live_selected:
                records.append(
                    _not_run(
                        case,
                        "live cases need --live, --max-cost-usd and a platform env",
                        args.engine,
                    )
                )
    except ReplayError as error:
        print(f"replay refused: {error}", file=sys.stderr)
        return 2
    finally:
        if ledger_path is not None:
            try:
                Path(ledger_path).unlink()
            except OSError:
                pass

    records.sort(key=lambda r: (r["ability"], r["id"]))
    finished = utc_now()
    results = {
        "schema": RESULTS_SCHEMA,
        "run_id": run_id,
        "started_at": started,
        "finished_at": finished,
        "commit": _git_sha(),
        "engine": args.engine,
        "model": model,
        "dataset": {
            "path": str(args.cases.name),
            "cases": len(cases),
            "selected": len(selected),
            "digest": _dataset_digest(cases),
            "counts": summary_counts(cases),
        },
        "live": {
            "enabled": bool(args.live),
            "max_cost_usd": cap,
            "spent_usd": round(spent, 6),
            "stopped": stopped,
            "price_assumption": (
                {
                    "in_per_mtok": args.price_in_per_mtok,
                    "out_per_mtok": args.price_out_per_mtok,
                    "source": "assumed, not a provider quote",
                }
                if args.live
                else None
            ),
            "reserve_per_turn_usd": 0.10 if args.live else None,
        },
        "database": _database_label(url),
        "replay_source": str(args.replay) if args.replay else None,
        "totals": _totals(records),
        "cases": records,
    }
    json_path = write_json(output / f"{run_id}.json", results)
    if args.live:
        replay_cases = {
            r["id"]: {
                "digest": r["digest"],
                "summary": r["summary"],
                "recorded_run": r.get("run_id"),
            }
            for r in records
            if r["runner"] == "live" and r["status"] in ("pass", "fail", "error")
        }
        replay_out = write_replay(
            output / f"{run_id}.replay.json", model=model, engine=args.engine, cases=replay_cases
        )
    html_path.parent.mkdir(parents=True, exist_ok=True)
    html_path.write_text(render_html([results]), encoding="utf-8")
    totals = results["totals"]
    print(
        f"{totals['passed']}/{totals['executed']} executed cases passed; "
        f"{totals['not_run']} not run; spend ${results['live']['spent_usd']:.4f}"
    )
    print(f"results: {json_path}")
    if replay_out:
        print(f"replay: {replay_out}")
    print(f"report: {html_path}")
    return 0 if totals["failed"] == 0 else 1


def _needs_db(case) -> bool:
    from .probes import needs_database

    return bool(case.probe) and needs_database(case.probe)


def _runtime(factory):
    from mytutoros.platform.courses import service as courses
    from mytutoros.platform.learning import service as learning
    from mytutoros.platform.operations.ledger import DeletionLedger
    from mytutoros.platform.planner.router import register
    from mytutoros.platform.registry import PlatformRegistry

    registry = PlatformRegistry()
    registry.resource_resolvers.update(
        {
            "course": courses.resolve_course,
            "release": courses.resolve_release,
            "enrollment": learning.resolve_enrollment,
        }
    )
    register(registry)
    handle, path = tempfile.mkstemp(prefix="eval-ledger-", suffix=".jsonl")
    os.close(handle)
    Path(path).write_text("", encoding="utf-8")
    ledger = DeletionLedger(Path(path))
    return registry, ledger, path


def _render_only(args) -> int:
    results = []
    for path in args.report_from:
        try:
            results.append(load_results(path))
        except ReplayError as error:
            print(f"report refused: {error}", file=sys.stderr)
            return 2
    target = args.html or (DEFAULT_OUTPUT / "report.html")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(render_html(results, notes=args.note or []), encoding="utf-8")
    print(f"report: {target}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
