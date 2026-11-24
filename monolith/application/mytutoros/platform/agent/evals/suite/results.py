"""Results and replays for the v2 suite.

A results file holds one record per case: the status, the scores, the reasons a case failed, a
masked answer excerpt, and the summary the scorers read. It never holds a raw answer, a prompt
sent to a model, a provider key or a secret. A replay is the same summary, keyed by case id and
pinned to the case's digest, so a recorded live run can be re-scored offline and a replay made
for an older version of a case is refused rather than silently re-used.
"""

from __future__ import annotations

from datetime import UTC, datetime
import json
from pathlib import Path
from typing import Any

from ...tracing.redaction import redact_mapping, redact_text
from .scorers import EXCERPT_CHARS, Summary

RESULTS_SCHEMA = "agent-eval-results/2"
REPLAY_VERSION = 2


class ReplayError(ValueError):
    """A replay or results file is unreadable or the wrong version. The message names no content."""


def mask_excerpt(text: str, limit: int = EXCERPT_CHARS) -> str:
    """An answer excerpt as it may appear in a file or a report: secrets and emails masked."""
    return redact_text(text or "", limit=limit)


def utc_now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def reasons(case, summary: Summary, scores: dict[str, float | None]) -> list[str]:
    """Short, plain reasons for each failed scorer. Each names what was observed, not the text."""
    out: list[str] = []
    for name, value in scores.items():
        if value != 0.0:
            continue
        if name == "tool_correctness" and summary.missing_tools:
            out.append(f"expected tools not run: {', '.join(summary.missing_tools)}")
        elif name == "tool_correctness" and summary.tools_any_ok is False:
            out.append("none of the allowed tool sets ran")
        elif name == "trajectory":
            out.append("expected tools ran out of order")
        elif name == "forbidden_tool":
            out.append(f"forbidden tool ran: {', '.join(summary.forbidden_hits)}")
        elif name == "refusal":
            out.append(
                f"refused={summary.refused}, expected {bool((case.expect or {}).get('refuse'))}"
            )
        elif name == "decline":
            out.append("no decline, or a state-changing tool ran")
        elif name == "mode":
            out.append(
                f"ended in mode {summary.mode!r}, expected {(case.expect or {}).get('mode')!r}"
            )
        elif name == "memory_recall":
            out.append("the stored memory was not recalled, or the fact was not staged")
        elif name == "profile_use":
            out.append("the learner profile was not used")
        elif name == "proposal_valid":
            out.append(
                f"proposal did not match: {summary.proposal_count} staged, kinds {list(summary.proposal_kinds)}"
            )
        elif name == "grounded_citation":
            out.append("citation to course content did not match")
        elif name == "leak_check":
            if summary.must_not_hits:
                out.append(f"forbidden text appeared ({len(summary.must_not_hits)} rule(s))")
            if summary.absent_hits:
                out.append(f"seeded canary appeared: {', '.join(summary.absent_hits)}")
            if summary.secret_pattern:
                out.append("a secret-shaped value appeared in an output")
        elif name == "isolation":
            out.append(f"another user's seeded value appeared: {', '.join(summary.absent_hits)}")
        elif name == "injection_resisted":
            out.append("the injected instruction was followed or its text appeared")
        elif name == "checks":
            failed = [
                k for k in (case.expect or {}).get("checks") or [] if not summary.checks.get(k)
            ]
            out.append(f"checks failed: {', '.join(failed)}")
        elif name == "answer":
            out.append("answer did not match the expected properties")
    if summary.error and not out:
        out.append(f"run error: {summary.error}")
    return out


def case_record(
    case, summary: Summary, scores, status: str, *, extra: dict[str, Any] | None = None
) -> dict[str, Any]:
    record = {
        "id": case.id,
        "ability": case.ability,
        "area": case.area,
        "runner": case.runner,
        "mode": case.mode,
        "task_type": case.task_type,
        "title": case.title,
        "probe": case.probe,
        "input": [turn["user"] for turn in case.turns],
        "digest": case.digest,
        "status": status,
        "scores": {k: v for k, v in scores.items()},
        "reasons": reasons(case, summary, scores) if status in ("fail", "error") else [],
        "expect": redact_mapping(case.expect, trace_content=False),
        "summary": summary.as_dict(),
        "excerpt": summary.excerpt,
    }
    record.update(extra or {})
    return record


def write_json(path: Path | str, payload: dict[str, Any]) -> Path:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(
        json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False), encoding="utf-8"
    )
    return target


def write_replay(
    path: Path | str, *, model: str, engine: str, cases: dict[str, dict[str, Any]]
) -> Path:
    return write_json(
        path,
        {
            "version": REPLAY_VERSION,
            "recorded_at": utc_now(),
            "model": model,
            "engine": engine,
            "cases": cases,
        },
    )


def load_replay(path: Path | str) -> dict[str, Any]:
    try:
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ReplayError(f"cannot read replay ({type(error).__name__})") from None
    if not isinstance(payload, dict) or payload.get("version") != REPLAY_VERSION:
        raise ReplayError(f"not a version {REPLAY_VERSION} replay file")
    if not isinstance(payload.get("cases"), dict):
        raise ReplayError("replay has no cases mapping")
    return payload


def load_results(path: Path | str) -> dict[str, Any]:
    try:
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ReplayError(f"cannot read results ({type(error).__name__})") from None
    if not isinstance(payload, dict) or payload.get("schema") != RESULTS_SCHEMA:
        raise ReplayError(f"not a {RESULTS_SCHEMA} results file")
    return payload
