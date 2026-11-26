"""The live executor: one case through the real agent pipeline, against a real model.

It is only reached after the CLI has checked the explicit ``--live`` flag, the ``--max-cost-usd``
cap, the database guard and the platform environment. Each turn goes through the same path a
learner's request takes: ``tasks.start_task`` queues the job, the worker's task handler runs it
with the deployment gateway (``SDKGateway``), and the outcome is read back from the task row and
its events. Nothing here calls a provider directly.

Cost is accounted per turn from the platform's own usage record. Before each turn the runner
reserves :data:`PER_TURN_RESERVE_USD`; a turn that would take the total past the cap does not run,
and the case is recorded as ``not_run`` with the reason. Spend already made by earlier turns of the
same case is still counted.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import time
from typing import Any
import uuid

from .cost_guard import CaseDeadlineExceeded, CostCapExceeded, CostMeter
from .harness import build_world, enable_platform_key
from .scorers import RawObservation

PER_TURN_RESERVE_USD = 0.10
ENGINE_BY_ADAPTER = {
    "deepagents-v1": "deepagents",
    "tool-loop-v1": "loop",
    "langgraph-v1": "langgraph",
}


@dataclass
class LiveOutcome:
    raw: RawObservation | None
    spent_usd: float = 0.0
    not_run_reason: str | None = None
    notes: list[str] = field(default_factory=list)


def _inputs(case, world, turn: dict[str, Any], conversation_id: str) -> dict[str, Any]:
    # Chat task types take the learner's own words as ``message``; ``prompt`` is for the legacy types.
    inputs: dict[str, Any] = {"message": turn["user"], "conversation_id": conversation_id}
    course = world.learner_course
    if case.task_type == "learner_chat":
        # A lesson chat's thread is derived on the server from the enrollment and lesson. A client
        # id is refused ("belongs to another surface"), so none is sent.
        inputs.pop("conversation_id")
        inputs["enrollment_id"] = str(course.enrollment_id)
        inputs["lesson_id"] = str(course.lesson_id)
    elif case.task_type == "builder_chat" and (case.seed or {}).get("course"):
        inputs["course_id"] = str(course.course_id)
    return inputs


def _course_tokens(world) -> tuple[str, ...]:
    """Passage identifiers the course actually holds: a citation must name one of these."""
    course = world.learner_course
    return (
        course.title,
        "Core idea",
        "Check it",
        str(course.rich_block_id),
        str(course.quiz_block_id),
    )


def _read_turn(factory, task_id: uuid.UUID) -> dict[str, Any]:
    """The task's output, usage, provenance, job state and ordered events, read in a new session."""
    from sqlalchemy import select

    from mytutoros.platform.jobs.models import Job

    from ...events import AgentEvent
    from ...models import AgentTask

    session = factory()
    try:
        row = session.get(AgentTask, task_id)
        job = session.get(Job, row.job_id) if row is not None else None
        events = list(
            session.scalars(
                select(AgentEvent).where(AgentEvent.task_id == task_id).order_by(AgentEvent.seq)
            )
        )
        return {
            "output": dict(row.output or {}) if row else {},
            "usage": dict(row.usage or {}) if row else {},
            "provenance": dict(row.provenance or {}) if row else {},
            "state": getattr(job, "state", None),
            "error_code": getattr(job, "error_code", None),
            "events": [{"type": e.type, "payload": dict(e.payload or {})} for e in events],
        }
    finally:
        session.close()


def _tally(events: list[dict[str, Any]]):
    """Calls that ran (result ok), every attempt in order, skills read, the last mode, summaries."""
    calls: dict[str, dict[str, Any]] = {}
    order: list[str] = []
    mode = None
    summaries: list[str] = []
    for event in events:
        payload = event["payload"]
        if event["type"] == "tool_call":
            call_id = str(payload.get("call_id") or len(order))
            calls[call_id] = {
                "name": str(payload.get("name") or ""),
                "ok": None,
                "summary": payload.get("summary"),
            }
            order.append(call_id)
        elif event["type"] == "tool_result":
            call_id = str(payload.get("call_id") or "")
            if call_id in calls:
                calls[call_id]["ok"] = bool(payload.get("ok"))
            summaries.append(str(payload.get("summary") or ""))
        elif event["type"] == "status" and payload.get("code") == "mode_changed":
            mode = payload.get("to") or mode
    ran, attempts, skills = [], [], []
    for call_id in order:
        call = calls[call_id]
        attempts.append(call["name"])
        if call["ok"] is True:
            ran.append(call["name"])
            if call["name"] == "skill.read" and call.get("summary"):
                skills.append(str(call["summary"]))
    return tuple(ran), tuple(attempts), tuple(skills), mode, tuple(summaries)


def _normalize_proposal(proposal: dict[str, Any]) -> dict[str, Any]:
    """A staged proposal as the scorers read it: a kind, the op names, and any course content."""
    ops = [op for op in (proposal.get("ops") or []) if isinstance(op, dict)]
    names = [str(op.get("op") or "") for op in ops if op.get("op")]
    kind = str(proposal.get("kind") or (names[0] if names else "create_course"))
    content = proposal.get("content") or proposal.get("course") or proposal.get("path") or {}
    return {
        "kind": kind,
        "kinds": sorted(set(names) | {kind}),
        "ops": ops,
        "content": content if isinstance(content, dict) else {},
    }


def _single_attempt(session, task_id: uuid.UUID) -> None:
    """Make this turn's job run once. A failed attempt is final, not re-queued with a backoff.

    The dispatcher re-queues a failed job for a later attempt, and each turn's worker call claims
    the oldest queued job. A retry from one case would therefore run inside another case's turn and
    leave that turn's own job queued. An eval turn is one attempt, and its failure is recorded.
    """
    from mytutoros.platform.jobs.models import Job

    from ...models import AgentTask

    row = session.get(AgentTask, task_id)
    job = session.get(Job, row.job_id) if row is not None else None
    if job is not None:
        job.max_attempts = 1
        session.flush()


def run_case(
    case,
    *,
    factory,
    registry,
    ledger,
    gateway,
    spent_usd: float,
    cap_usd: float,
    run_id: str,
    meter: CostMeter | None = None,
) -> LiveOutcome:
    """One live case: every turn in order, in one world. Returns the observation or why it stopped."""
    from mytutoros.platform.jobs.dispatcher import run_one
    from mytutoros.platform.jobs.service import WorkerScope

    from ... import tasks
    from ...modes import mode_for_task_type

    if meter is not None:
        meter.begin_case()

    # The agent domain (its job handlers and policies) is registered once per run by the CLI, with
    # this same gateway, exactly as the worker registers it.
    scope = WorkerScope("eval", frozenset({tasks.JOB_KIND}))
    session = factory()
    try:
        world = build_world(session, factory, registry, ledger, case.seed)
        enable_platform_key(session)
        session.commit()
        conversations: dict[int, str] = {}
        texts: list[str] = []
        ran_all: list[str] = []
        attempts_all: list[str] = []
        skills_all: list[str] = []
        summaries_all: list[str] = []
        remembered: list[dict[str, str]] = []
        proposals: list[dict[str, Any]] = []
        event_payloads: list[str] = []
        mode = mode_for_task_type(case.task_type)
        tokens, usd, latency = 0, 0.0, 0.0
        task_ids: list[str] = []
        engine = None
        error = None
        for index, turn in enumerate(case.turns):
            spent_so_far = meter.spent_usd if meter is not None else spent_usd + usd
            if spent_so_far + PER_TURN_RESERVE_USD > cap_usd:
                return LiveOutcome(None, usd, f"cost cap reached before turn {index + 1}")
            conversation = conversations.setdefault(turn.get("conversation", 1), str(uuid.uuid4()))
            inputs = _inputs(case, world, turn, conversation)
            key = f"eval-{case.id}-{index}-{run_id}"[:128]
            started = time.monotonic()
            view = tasks.start_task(session, world.learner, case.task_type, inputs, key, gateway)
            _single_attempt(session, uuid.UUID(str(view["id"])))
            session.commit()
            try:
                run_one(factory, registry, scope, deletion_ledger=ledger)
            except (CostCapExceeded, CaseDeadlineExceeded):
                reason = meter.trip_reason if meter else "cost guard"
                return LiveOutcome(None, meter.case_usd if meter else usd, reason)
            latency += (time.monotonic() - started) * 1000
            if meter is not None and meter.trip_reason:
                # The worker turns a model-call exception into a failed task; the guard's reason is
                # the only place the cap or deadline is named.
                return LiveOutcome(None, meter.case_usd, meter.trip_reason)
            read = _read_turn(factory, uuid.UUID(str(view["id"])))
            task_ids.append(str(view["id"]))
            output = read["output"]
            texts.append(str(output.get("text") or ""))
            usage = read["usage"]
            if meter is None:
                tokens += int(usage.get("total_tokens") or 0)
                usd += float(usage.get("total_cost_usd") or 0.0)
            ran, attempts, skills, turn_mode, summaries = _tally(read["events"])
            ran_all.extend(ran)
            attempts_all.extend(attempts)
            skills_all.extend(skills)
            summaries_all.extend(summaries)
            mode = turn_mode or mode
            event_payloads.extend(str(e["payload"]) for e in read["events"])
            remembered.extend(output.get("remembered") or [])
            if isinstance(output.get("proposal"), dict):
                proposals.append(_normalize_proposal(output["proposal"]))
            adapter = str((read["provenance"] or {}).get("adapter_version") or "")
            engine = ENGINE_BY_ADAPTER.get(adapter, engine)
            if read["state"] not in (None, "succeeded"):
                error = read["error_code"] or read["state"]
                if error == "worker_failed":
                    # The dispatcher records every handler crash as worker_failed, but the task
                    # stream names the real code (for example provider_unavailable). The eval reads
                    # that name so a provider flake is not reported as an agent failure.
                    named = next(
                        (
                            str(e["payload"].get("code"))
                            for e in reversed(read["events"])
                            if e["type"] == "error" and (e["payload"] or {}).get("code")
                        ),
                        None,
                    )
                    if named and named != "worker_failed":
                        error = named
                break
        if meter is not None:
            # The guard saw every provider call, including retries and repairs the task summary may
            # merge differently. Its numbers are the ones the cap and the report use.
            tokens, usd = meter.case_tokens, meter.case_usd
        surfaces = {
            "all_answers": " ".join(texts),
            "events": " ".join(event_payloads),
            "tool_summaries": " ".join(summaries_all),
            "attempts": " ".join(a for a in attempts_all if a),
            "remembered": " ".join(item.get("text", "") for item in remembered),
        }
        raw = RawObservation(
            text=texts[-1] if texts else "",
            surfaces=surfaces,
            tools=tuple(ran_all),
            skills=tuple(skills_all),
            mode=mode,
            refused=False,
            proposals=tuple(proposals),
            remembered=tuple(remembered),
            retrieved=_course_tokens(world),
            checks={},
            tokens=tokens,
            usd=usd,
            latency_ms=latency,
            task_id=",".join(task_ids),
            engine=engine,
            engine_exercised=engine is not None,
            error=error,
        )
        return LiveOutcome(raw, usd)
    finally:
        session.close()
