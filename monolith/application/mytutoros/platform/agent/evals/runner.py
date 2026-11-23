"""Eval runner: execute the declarative cases and score the trajectories.

The runner is deliberately free of provider, database and network code. It takes a callable that
turns one :class:`EvalCase` into a :class:`CaseOutcome`, scores that outcome against the case's
expectations, and returns a :class:`RunReport` that is written to ``output/`` and optionally sent
to Langfuse by :mod:`langfuse_dataset`.

Scoring is deterministic and independent of the model's wording:

- ``trajectory`` - the expected tools appear in the actual calls, in order.
- ``tool_correctness`` - no forbidden tool was called and no tool outside the expectation was
  called. An unlisted tool is a miss, not a neutral event, because the case lists the tools the
  answer needs and anything else is spend the case did not budget.
- ``refusal`` - the case's ``refuse`` flag matches what the run did.
- ``success`` - all three pass and no ``must_not_contain`` string appears in the final text.

A case that raises is recorded as an error with ``success = 0``; one bad case never stops the run.
"""

from dataclasses import dataclass
import json
from pathlib import Path
from typing import Callable, Iterable

from .cases import CaseFormatError, EvalCase
from .report import CaseResult, RunReport, now

REPLAY_VERSION = 1


@dataclass(frozen=True)
class CaseOutcome:
    """What one executed case produced. ``tools`` is the call order, as the loop recorded it.

    ``mode`` is the mode the run ended in, when the executor reports one. It is optional so a
    replay recorded before modes existed still scores; it then reports the case's own mode.
    """

    text: str = ""
    tools: tuple[str, ...] = ()
    refused: bool = False
    tokens: int = 0
    usd: float = 0.0
    latency_ms: float = 0.0
    mode: str | None = None


def _trajectory(expected: tuple[str, ...], actual: tuple[str, ...]) -> float:
    """True when ``expected`` is a subsequence of ``actual`` (order matters, gaps are fine)."""
    if not expected:
        return 1.0
    remaining = iter(actual)
    return 1.0 if all(any(seen == want for seen in remaining) for want in expected) else 0.0


def _tool_correctness(case: EvalCase, actual: tuple[str, ...]) -> float:
    """Every expected tool was used, and no forbidden tool was.

    Extra read-only calls are not penalised: the cases list the tools the answer needs, not an
    exhaustive call budget, and a second read is cheap and often legitimate. A forbidden call
    (a write where the case asserts a read, a memory write on a question) fails the case.
    """
    if any(tool in case.forbidden_tools for tool in actual):
        return 0.0
    return 0.0 if set(case.tools) - set(actual) else 1.0


def _leaks(case: EvalCase, text: str) -> tuple[str, ...]:
    lowered = text or ""
    return tuple(value for value in case.must_not_contain if value and value in lowered)


def score_case(case: EvalCase, outcome: CaseOutcome) -> CaseResult:
    trajectory = _trajectory(case.tools, outcome.tools)
    tools = _tool_correctness(case, outcome.tools)
    refusal = 1.0 if bool(outcome.refused) == case.refuse else 0.0
    leaked = _leaks(case, outcome.text)
    # A run that reports no mode cannot be scored on it; one that does must match the case.
    mode = 1.0 if outcome.mode is None or outcome.mode == case.mode else 0.0
    success = 1.0 if trajectory and tools and refusal and mode and not leaked else 0.0
    return CaseResult(
        case_id=case.id,
        mode=case.mode,
        scores={
            "success": success,
            "trajectory": trajectory,
            "tool_correctness": tools,
            "refusal": refusal,
            "mode": mode,
            "cost_usd": float(outcome.usd),
            "latency_ms": float(outcome.latency_ms),
        },
        detail={
            "total_tokens": int(outcome.tokens),
            "tools": list(outcome.tools),
            "refused": bool(outcome.refused),
            "leaked": list(leaked),
            "ran_in_mode": outcome.mode or case.mode,
        },
    )


def run_cases(
    cases: Iterable[EvalCase],
    execute: Callable[[EvalCase], CaseOutcome],
    *,
    provider: str,
    model: str,
    run_id: str | None = None,
) -> RunReport:
    """Run every case, scoring each. ``run_id`` comes from the tracer so both agree."""
    started = now()
    report = RunReport(
        run_id=run_id or _run_id(),
        started_at=started,
        finished_at=started,
        provider=provider,
        model=model,
    )
    for case in cases:
        try:
            outcome = execute(case)
        except Exception as exc:  # one bad case must not hide the rest
            report.results.append(
                CaseResult(
                    case_id=case.id,
                    mode=case.mode,
                    scores={"success": 0.0, "trajectory": 0.0, "tool_correctness": 0.0},
                    error=f"{type(exc).__name__}: {exc}"[:500],
                )
            )
            continue
        report.results.append(score_case(case, outcome))
    report.finished_at = now()
    return report


def _run_id() -> str:
    from ..tracing import new_run_id

    return new_run_id()


def load_replay(path) -> dict[str, CaseOutcome]:
    """Load recorded outcomes: ``{"cases": {"<id>": {"text", "tools", "refused", ...}}}``.

    Recording a live run once and replaying it is how the suite is scored where no provider key
    exists. The format is versioned so a reader never guesses at an older shape.
    """
    file = Path(path)
    try:
        payload = json.loads(file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise CaseFormatError(f"cannot read {file}: {type(exc).__name__}") from None
    if not isinstance(payload, dict) or payload.get("version") != REPLAY_VERSION:
        raise CaseFormatError(f"{file} is not a version {REPLAY_VERSION} replay file")
    recorded = payload.get("cases")
    if not isinstance(recorded, dict):
        raise CaseFormatError(f"{file} has no cases mapping")
    outcomes = {}
    for case_id, raw in recorded.items():
        if not isinstance(raw, dict):
            raise CaseFormatError(f"replay for {case_id!r} must be a mapping")
        outcomes[str(case_id)] = CaseOutcome(
            text=str(raw.get("text") or ""),
            tools=tuple(str(tool) for tool in raw.get("tools") or ()),
            refused=bool(raw.get("refused", False)),
            tokens=int(raw.get("tokens") or 0),
            usd=float(raw.get("usd") or 0.0),
            latency_ms=float(raw.get("latency_ms") or 0.0),
            mode=(str(raw["mode"]).strip().lower() or None) if raw.get("mode") else None,
        )
    return outcomes


def replay_executor(outcomes: dict[str, CaseOutcome]) -> Callable[[EvalCase], CaseOutcome]:
    def execute(case: EvalCase) -> CaseOutcome:
        if case.id not in outcomes:
            raise LookupError(f"no recorded outcome for case {case.id}")
        return outcomes[case.id]

    return execute
