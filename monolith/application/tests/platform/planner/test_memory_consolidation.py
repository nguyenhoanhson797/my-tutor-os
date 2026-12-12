"""Daily memory consolidation: queueing, the evidence a model may see, and what may be saved.

A scripted model answers with canned JSON. The tests run the real queue step, the real
dispatcher and the real handler against PostgreSQL.
"""

from datetime import timedelta
import json
from pathlib import Path
import tempfile
import threading
import time
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from mytutoros.platform.agent.consolidation_job import consolidation_handler
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.database import session_scope
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.jobs.dispatcher import run_one
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.jobs.service import JobHandler, WorkerScope
from mytutoros.platform.learning.models import Attempt, Enrollment, LearningActivity
from mytutoros.platform.mastery.models import Evidence
from mytutoros.platform.memory import consolidation, notes
from mytutoros.platform.memory import service as memory
from mytutoros.platform.memory.consolidation import JOB_KIND, queue_consolidations
from mytutoros.platform.memory.models import (
    MemoryConsolidation,
    MemoryFact,
    MemoryNote,
    MemoryPreference,
)
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.worker import run_cycle
from tests.platform.agent.test_tasks import prepare

SECRET = "Z9-secret-answer"


class ScriptedGateway:
    """A model boundary that returns the next canned reply. Never shipped."""

    secrets = ()

    def __init__(self, replies, *, enabled=True, model=True):
        self.policy = AgentPolicy(enabled=enabled)
        self.replies = list(replies)
        self.calls = []
        self.completion = self._complete if model else None

    async def _complete(self, prompt, system):
        self.calls.append((prompt, system))
        reply = self.replies.pop(0)
        return reply() if callable(reply) else reply

    def require_available(self):
        pass

    def require_tool_runtime(self):
        pass


class ChatGateway:
    """Admits chat tasks so evidence rows can be created through the real start path."""

    policy = AgentPolicy(enabled=True)
    secrets = ()

    def require_available(self):
        pass


def _world(planner_db, pg_factory, monkeypatch, replies=(), *, enabled=True, model=True):
    session, actor, outsider, _inputs, _gateway = prepare(planner_db)
    _, _, _, enrollment, lesson, block, _ = planner_db
    registry = session.info["platform_registry"]
    # The planner fixture's session carries no ledger; an empty file is a ledger with no deletions.
    ledger_path = Path(tempfile.mkdtemp()) / "ledger"
    ledger_path.write_text("")
    ledger = DeletionLedger(ledger_path)
    session.info["deletion_ledger"] = ledger
    gateway = ScriptedGateway(replies, enabled=enabled, model=model)
    registry.job_handlers[JOB_KIND] = JobHandler(
        "agent.run", consolidation_handler(gateway, ledger)
    )
    monkeypatch.setenv("PLATFORM_AGENT_ENABLED", "true")
    return SimpleNamespace(
        session=session,
        actor=actor,
        outsider=outsider,
        enrollment=enrollment,
        lesson=lesson,
        block=block,
        gateway=gateway,
        chats=ChatGateway(),
        registry=registry,
        ledger=ledger,
        factory=pg_factory,
        scope=WorkerScope("test", frozenset({JOB_KIND})),
    )


def _ago(minutes):
    return utcnow() - timedelta(minutes=minutes)


def _activity(w, at):
    row = LearningActivity(
        tenant_id=w.actor.tenant_id,
        learner_id=w.actor.user_id,
        enrollment_id=w.enrollment,
        kind="block",
        occurred_at=at,
    )
    w.session.add(row)
    w.session.flush()
    return str(row.id)


def _attempt(w, at, number=1):
    release_id = w.session.get(Enrollment, w.enrollment).release_id
    row = Attempt(
        enrollment_id=w.enrollment,
        release_id=release_id,
        lesson_id=w.lesson,
        block_id=w.block,
        attempt_number=number,
        response={"value": SECRET},
        score=1.0,
        max_score=1.0,
        passed=True,
        feedback={"explanation": SECRET},
        submitted_at=at,
    )
    w.session.add(row)
    w.session.flush()
    return str(row.id)


def _mastery(w, at):
    release_id = w.session.get(Enrollment, w.enrollment).release_id
    row = Evidence(
        tenant_id=w.actor.tenant_id,
        user_id=w.actor.user_id,
        event_id=uuid4(),
        enrollment_id=w.enrollment,
        release_id=release_id,
        lesson_id=w.lesson,
        kind="attempt",
        source_id=uuid4(),
        score=1.0,
        provenance={},
        occurred_at=at,
    )
    w.session.add(row)
    w.session.flush()
    return str(row.id)


def _chat(w, message, at, actor=None):
    view = _start_chat(w, message, actor or w.actor)
    row = w.session.get(AgentTask, UUID(view["id"]))
    row.created_at = at
    w.session.flush()
    return str(row.id)


def _start_chat(w, message, actor):
    from mytutoros.platform.agent import tasks

    return tasks.start_task(
        w.session,
        actor,
        "home_chat",
        {"message": message, "conversation_id": str(uuid4())},
        f"chat-{uuid4()}",
        w.chats,
    )


def _ref(kind, row_id):
    return {"kind": kind, "id": row_id}


def _note(w, text, *refs):
    return {"enrollment_id": str(w.enrollment), "text": text, "sources": list(refs)}


def _fact(text, ref, *, category="preferences", confidence=0.7, conflicts_with=None):
    return {
        "category": category,
        "text": text,
        "evidence": [ref],
        "confidence": confidence,
        "conflicts_with": conflicts_with,
    }


def _reply(notes_=(), noticed=()):
    return json.dumps({"notes": list(notes_), "noticed": list(noticed)})


def _consolidate(w, reply=None, *, days=0):
    """Queue today's (or a later day's) job and let the dispatcher run it once."""
    if reply is not None:
        w.gateway.replies.append(reply)
    queued = queue_consolidations(w.session, now=utcnow() + timedelta(days=days))
    w.session.commit()
    assert queued == 1
    assert run_one(w.factory, w.registry, w.scope, deletion_ledger=w.ledger)
    w.session.expire_all()


def _ledgers(w):
    return list(
        w.session.scalars(
            select(MemoryConsolidation)
            .where(MemoryConsolidation.user_id == w.actor.user_id)
            .order_by(MemoryConsolidation.day)
        )
    )


def _count(w, model):
    return w.session.scalar(select(func.count()).select_from(model))


def _facts(w, source=None):
    query = select(MemoryFact).order_by(MemoryFact.created_at, MemoryFact.id)
    if source:
        query = query.where(MemoryFact.source == source)
    return list(w.session.scalars(query))


def _user_fact(w, text):
    return memory.create_memory(
        w.session, w.actor, {"text": text, "category": "profile", "user_confirmed": True}
    )


# ---------------------------------------------------------------------------------------
# Result parsing and prompt size: no database
# ---------------------------------------------------------------------------------------


def test_parse_result_accepts_plain_or_fenced_json_and_defaults_the_missing_list():
    body = {"noticed": []}
    assert consolidation.parse_result(json.dumps(body)) == {"notes": [], "noticed": []}
    fenced = "```json\n" + json.dumps({"notes": []}) + "\n```"
    assert consolidation.parse_result(fenced) == {"notes": [], "noticed": []}


@pytest.mark.parametrize(
    "bad",
    [
        "Sure, here is the memory you asked for.",
        "",
        "[]",
        '{"notes": "none"}',
        '{"extra": []}',
        '{"notes": [{"text": "no id", "sources": []}]}',
        '{"noticed": [{"category": "profile", "text": "x", "evidence": [],'
        ' "confidence": true, "conflicts_with": null}]}',
        '{"noticed": [{"category": "profile", "text": "x", "evidence": [],'
        ' "confidence": 0.5, "conflicts_with": 3}]}',
    ],
)
def test_parse_result_rejects_anything_but_the_expected_json(bad):
    with pytest.raises(ValueError):
        consolidation.parse_result(bad)


def test_build_prompt_drops_the_oldest_evidence_first_and_fits_the_limit(monkeypatch):
    monkeypatch.setenv("PLATFORM_MEMORY_CONSOLIDATION_MAX_CHARS", "6000")
    assert PlatformSettings().memory_consolidation_max_chars == 6000
    chats = [
        {
            "id": str(uuid4()),
            "kind": "chat",
            "at": f"2026-11-06T10:{index:02d}:00+00:00",
            "text": "x" * 400,
        }
        for index in range(30)
    ]
    evidence = {"enrollments": [], "attempts": [], "evidence": [], "activity": [], "chats": chats}
    system, prompt = consolidation.build_prompt(evidence, [], [])
    assert len(system) + len(prompt) <= 6000
    sent = json.loads(prompt)["evidence"]["chats"]
    assert 0 < len(sent) < 30
    assert sent == chats[-len(sent) :]


# ---------------------------------------------------------------------------------------
# Queueing
# ---------------------------------------------------------------------------------------


def test_queues_one_job_when_a_session_has_gone_idle(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(31))
    assert queue_consolidations(w.session) == 1
    job = w.session.scalar(select(Job).where(Job.kind == JOB_KIND))
    assert job.resource_kind == "memory_subject" and job.actor_id == w.actor.user_id
    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.day) == ("queued", utcnow().date())


def test_does_not_queue_while_the_session_is_recent(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(5))
    assert queue_consolidations(w.session) == 0
    assert w.session.scalar(select(Job).where(Job.kind == JOB_KIND)) is None
    assert _ledgers(w) == []


def test_queues_at_most_once_per_day(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(60))
    assert queue_consolidations(w.session) == 1
    assert queue_consolidations(w.session) == 0
    _activity(w, _ago(40))
    assert queue_consolidations(w.session) == 0
    jobs = w.session.scalar(select(func.count()).select_from(Job).where(Job.kind == JOB_KIND))
    assert jobs == 1


def test_does_not_queue_without_new_evidence(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(31))
    w.session.add(
        MemoryConsolidation(
            tenant_id=w.actor.tenant_id,
            user_id=w.actor.user_id,
            day=(utcnow() - timedelta(days=1)).date(),
            state="done",
            evidence_through=_ago(20),
            usage={},
        )
    )
    w.session.flush()
    assert queue_consolidations(w.session) == 0


def test_does_not_queue_when_personalization_is_off_and_not_for_what_happened_while_off(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(31))
    memory.preferences(w.session, w.actor, False)
    assert queue_consolidations(w.session) == 0
    # Turning it back on must not mine what was done while it was off.
    memory.preferences(w.session, w.actor, True)
    assert queue_consolidations(w.session) == 0
    tomorrow = utcnow() + timedelta(days=1)
    assert queue_consolidations(w.session, now=tomorrow) == 0
    # Evidence from after the switch came back on is read.
    _activity(w, tomorrow - timedelta(minutes=31))
    assert queue_consolidations(w.session, now=tomorrow) == 1


def test_does_not_queue_when_the_agent_is_disabled(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(31))
    monkeypatch.delenv("PLATFORM_AGENT_ENABLED")
    assert queue_consolidations(w.session) == 0
    monkeypatch.setenv("PLATFORM_AGENT_ENABLED", "false")
    assert queue_consolidations(w.session) == 0
    assert _ledgers(w) == []


def test_two_workers_queueing_at_once_create_one_job(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(31))
    w.session.commit()
    results, errors = {}, []

    def prepared(session):
        session.info.update(platform_registry=w.registry)
        session.info["deletion_ledger"] = w.ledger
        return session

    def second_worker():
        try:
            with session_scope(pg_factory) as other:
                results["second"] = queue_consolidations(prepared(other))
        except Exception as error:  # surfaced below, from the main thread
            errors.append(error)

    with session_scope(pg_factory) as first:
        assert queue_consolidations(prepared(first)) == 1
        thread = threading.Thread(target=second_worker)
        thread.start()
        # The second worker waits on this transaction's uncommitted ledger row.
        time.sleep(1)
    thread.join(30)
    assert not errors and results["second"] == 0
    w.session.expire_all()
    jobs = w.session.scalar(select(func.count()).select_from(Job).where(Job.kind == JOB_KIND))
    assert jobs == 1 and len(_ledgers(w)) == 1


# ---------------------------------------------------------------------------------------
# Evidence and prompt
# ---------------------------------------------------------------------------------------


def test_prompt_never_contains_answer_keys_or_quiz_content(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    _attempt(w, _ago(60))
    _mastery(w, _ago(59))
    _activity(w, _ago(58))
    _chat(w, "Is this right?", _ago(57))
    evidence = consolidation.collect_evidence(w.session, w.actor, None)
    assert [len(evidence[name]) for name in ("attempts", "evidence", "activity", "chats")] == [
        1
    ] * 4
    system, prompt = consolidation.build_prompt(
        evidence,
        consolidation.facts_for_prompt(w.session, w.actor),
        consolidation.notes_for_prompt(w.session, w.actor),
    )
    for text in (system, prompt):
        assert SECRET not in text
    for key in ("answer", "explanation", "response", "feedback"):
        assert f'"{key}"' not in prompt
    assert '"lesson": "Lesson"' in prompt and "Is this right?" in prompt


def test_prompt_is_capped_and_scoped_to_the_learner(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    monkeypatch.setenv("PLATFORM_MEMORY_CONSOLIDATION_MAX_CHARS", "4000")
    for index in range(12):
        _chat(w, f"message {index:02d} " + "x" * 480, _ago(120 - index))
    _chat(w, "OUTSIDER-ONLY", _ago(100), actor=w.outsider)
    evidence = consolidation.collect_evidence(w.session, w.actor, None)
    system, prompt = consolidation.build_prompt(evidence, [], [])
    assert len(system) + len(prompt) <= 4000
    assert "OUTSIDER-ONLY" not in prompt
    assert "message 11" in prompt and "message 00" not in prompt


# ---------------------------------------------------------------------------------------
# Applying a result
# ---------------------------------------------------------------------------------------


def test_a_run_writes_a_note_and_noticed_facts_with_evidence_and_closes_the_ledger(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    attempt = _attempt(w, _ago(90))
    chat_at = _ago(40)
    chat = _chat(w, "I like short examples", chat_at)
    reply = _reply(
        [_note(w, "Across 1 attempt, the learner passed the quiz.", _ref("attempt", attempt))],
        [_fact("Across 1 chat, prefers short examples", _ref("chat", chat))],
    )
    _consolidate(w, reply)

    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.reason) == ("done", None)
    assert ledger.evidence_through == chat_at
    assert ledger.usage["input_chars"] > 0 and ledger.usage["output_chars"] == len(reply)
    assert (ledger.usage["notes"], ledger.usage["noticed"], ledger.usage["dropped"]) == (1, 1, 0)
    [note] = w.session.scalars(select(MemoryNote))
    assert note.enrollment_id == w.enrollment and note.sources == [_ref("attempt", attempt)]
    [fact] = _facts(w)
    assert (fact.source, fact.category, fact.user_confirmed) == ("noticed", "preferences", False)
    assert fact.provenance["evidence"] == [_ref("chat", chat)] and fact.confidence == 0.7
    assert len(w.gateway.calls) == 1


def test_items_citing_unknown_evidence_are_dropped(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    activity = _activity(w, _ago(60))
    reply = _reply(
        [_note(w, "Across 0 rows, something.", _ref("attempt", str(uuid4())))],
        [
            _fact("Across 0 chats, a made up habit", _ref("chat", str(uuid4()))),
            _fact("Across 1 session, works in short blocks", _ref("activity", activity)),
        ],
    )
    _consolidate(w, reply)
    [ledger] = _ledgers(w)
    assert (ledger.usage["notes"], ledger.usage["noticed"], ledger.usage["dropped"]) == (0, 1, 2)
    assert [fact.text for fact in _facts(w)] == ["Across 1 session, works in short blocks"]
    assert _count(w, MemoryNote) == 0


def test_banned_phrases_are_dropped_and_the_rest_apply(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    activity = _ref("activity", _activity(w, _ago(60)))
    reply = _reply(
        [],
        [
            _fact("The learner always finishes lessons", activity),
            _fact("Across 3 sessions, the learner prefers short blocks", activity),
        ],
    )
    _consolidate(w, reply)
    assert [fact.text for fact in _facts(w)] == [
        "Across 3 sessions, the learner prefers short blocks"
    ]
    assert _ledgers(w)[0].usage["dropped"] == 1


def test_a_run_saves_one_note_per_course_and_at_most_five_noticed_facts(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    activity = _ref("activity", _activity(w, _ago(60)))
    reply = _reply(
        [_note(w, f"Across 1 session, steady pace {index}.", activity) for index in range(3)],
        [_fact(f"Across 1 session, habit number {index}", activity) for index in range(8)],
    )
    _consolidate(w, reply)
    [ledger] = _ledgers(w)
    assert (ledger.usage["notes"], ledger.usage["noticed"], ledger.usage["dropped"]) == (1, 5, 5)
    assert len(_facts(w)) == 5
    [note] = w.session.scalars(select(MemoryNote))
    assert note.text == "Across 1 session, steady pace 0."


def test_you_said_facts_are_never_edited_or_deleted(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    said = _user_fact(w, "I am a beginner")
    activity = _ref("activity", _activity(w, _ago(60)))
    w.session.commit()
    reply = _reply(
        [],
        [
            _fact("i am a   BEGINNER", activity, category="profile"),
            _fact("Across 4 sessions, works through hard parts", activity),
        ],
    )
    _consolidate(w, reply)
    stored = {str(fact.id): fact for fact in _facts(w, "user")}
    assert set(stored) == {said["id"]}
    assert (stored[said["id"]].text, stored[said["id"]].revision) == ("I am a beginner", 1)
    assert [fact.text for fact in _facts(w, "noticed")] == [
        "Across 4 sessions, works through hard parts"
    ]


def test_a_conflict_becomes_a_noticed_fact_that_names_the_user_fact(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    said = _user_fact(w, "I am a beginner")
    attempt = _ref("attempt", _attempt(w, _ago(60)))
    w.session.commit()
    reply = _reply(
        [],
        [
            _fact(
                "Across 1 attempt, scored full marks on an advanced quiz",
                attempt,
                category="profile",
                conflicts_with=said["id"],
            )
        ],
    )
    _consolidate(w, reply)
    [noticed] = _facts(w, "noticed")
    assert noticed.provenance["conflicts_with"] == said["id"]
    [user] = _facts(w, "user")
    assert (str(user.id), user.text, user.revision) == (said["id"], "I am a beginner", 1)


def test_an_edited_noticed_fact_survives_the_next_run_without_a_duplicate(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    first = _ref("activity", _activity(w, _ago(180)))
    _consolidate(w, _reply([], [_fact("Across 2 sessions, prefers short blocks", first)]))
    [noticed] = _facts(w, "noticed")
    memory.correct_memory(
        w.session,
        w.actor,
        noticed.id,
        noticed.revision,
        {"text": "Prefers short worked blocks", "category": "preferences", "user_confirmed": True},
    )
    w.session.commit()
    second = _ref("activity", _activity(w, _ago(31)))
    w.session.commit()
    _consolidate(w, _reply([], [_fact("Prefers short worked blocks", second)]), days=1)
    assert [(fact.text, fact.source) for fact in _facts(w)] == [
        ("Prefers short worked blocks", "user")
    ]
    assert [ledger.state for ledger in _ledgers(w)] == ["done", "done"]


def test_a_note_the_learner_edited_is_not_rewritten(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    first = _ref("activity", _activity(w, _ago(180)))
    _consolidate(w, _reply([_note(w, "Across 1 session, early progress.", first)]))
    [note] = w.session.scalars(select(MemoryNote))
    notes.correct_note(w.session, w.actor, note.id, note.revision, "My own wording")
    w.session.commit()
    second = _ref("activity", _activity(w, _ago(31)))
    w.session.commit()
    _consolidate(w, _reply([_note(w, "Across 2 sessions, steady progress.", second)]), days=1)
    [note] = w.session.scalars(select(MemoryNote))
    assert (note.text, note.edited_by_user) == ("My own wording", True)
    assert _ledgers(w)[-1].usage["dropped"] == 1


# ---------------------------------------------------------------------------------------
# Failure and safety
# ---------------------------------------------------------------------------------------


def test_invalid_json_marks_the_ledger_failed_and_changes_nothing(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(60))
    _consolidate(w, "Sure! Here is what I noticed about the learner.")
    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.reason) == ("failed", "invalid_response")
    assert ledger.evidence_through is None
    assert _count(w, MemoryFact) == 0 and _count(w, MemoryNote) == 0
    assert w.session.scalar(select(Job.state).where(Job.kind == JOB_KIND)) == "succeeded"


@pytest.mark.parametrize(
    ("options", "reason"),
    [({"model": False}, "no_model"), ({"enabled": False}, "agent_disabled")],
)
def test_disabled_agent_or_missing_completion_skips_with_a_reason_and_no_error(
    planner_db, pg_factory, monkeypatch, options, reason
):
    w = _world(planner_db, pg_factory, monkeypatch, **options)
    _activity(w, _ago(60))
    _consolidate(w)
    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.reason) == ("skipped", reason)
    assert w.gateway.calls == []
    assert _count(w, MemoryFact) == 0 and _count(w, MemoryNote) == 0
    assert w.session.scalar(select(Job.state).where(Job.kind == JOB_KIND)) == "succeeded"


def test_a_model_error_is_recorded_and_the_job_is_not_retried(planner_db, pg_factory, monkeypatch):
    def fail():
        raise PlatformError("provider_unavailable")

    w = _world(planner_db, pg_factory, monkeypatch, [fail])
    _activity(w, _ago(60))
    _consolidate(w)
    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.reason) == ("failed", "model_error")
    assert w.session.scalar(select(Job.state).where(Job.kind == JOB_KIND)) == "succeeded"


def test_personalization_turned_off_before_write_writes_nothing(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    activity = _ref("activity", _activity(w, _ago(60)))

    def switch_off_then_answer():
        with session_scope(pg_factory) as other:
            other.info.update(platform_registry=w.registry)
            other.info["deletion_ledger"] = w.ledger
            memory.preferences(other, w.actor, False)
        return _reply(
            [_note(w, "Across 1 session, steady.", activity)],
            [_fact("Across 1 session, prefers short blocks", activity)],
        )

    _consolidate(w, switch_off_then_answer)
    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.reason) == ("skipped", "personalization_off")
    assert _count(w, MemoryFact) == 0 and _count(w, MemoryNote) == 0
    assert w.session.scalar(select(MemoryPreference.personalization)) is False


def test_a_retried_job_after_a_committed_write_is_a_no_op(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    activity = _ref("activity", _activity(w, _ago(60)))
    _consolidate(w, _reply([], [_fact("Across 1 session, prefers short blocks", activity)]))
    assert len(_facts(w)) == 1
    job = w.session.scalar(select(Job).where(Job.kind == JOB_KIND))
    job.state, job.attempt_count, job.available_at = "queued", 0, utcnow()
    w.session.commit()
    assert run_one(w.factory, w.registry, w.scope, deletion_ledger=w.ledger)
    w.session.expire_all()
    assert len(w.gateway.calls) == 1 and len(_facts(w)) == 1
    assert [ledger.state for ledger in _ledgers(w)] == ["done"]


def test_revoked_access_before_write_writes_nothing(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    activity = _ref("activity", _activity(w, _ago(60)))

    def revoke_then_answer():
        w.ledger.append(w.actor.user_id)
        return _reply([], [_fact("Across 1 session, prefers short blocks", activity)])

    _consolidate(w, revoke_then_answer)
    job = w.session.scalar(select(Job).where(Job.kind == JOB_KIND))
    assert (job.state, job.error_code) == ("cancelled", "authorization_revoked")
    assert _count(w, MemoryFact) == 0
    assert [ledger.state for ledger in _ledgers(w)] == ["queued"]


def test_delete_all_while_a_run_is_queued_skips_the_run(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    _activity(w, _ago(60))
    assert queue_consolidations(w.session) == 1
    memory.delete_all_memory(w.session, w.actor)
    w.session.commit()
    assert run_one(w.factory, w.registry, w.scope, deletion_ledger=w.ledger)
    w.session.expire_all()
    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.reason) == ("skipped", "memory_deleted")
    assert ledger.evidence_through is not None
    assert w.gateway.calls == []
    # The evidence a deleted memory came from is not read again on a later day.
    assert queue_consolidations(w.session, now=utcnow() + timedelta(days=1)) == 0


# ---------------------------------------------------------------------------------------
# Audit and dedupe
# ---------------------------------------------------------------------------------------


def _noticed_row(w, text, evidence, source="noticed", created=0):
    row = MemoryFact(
        tenant_id=w.actor.tenant_id,
        user_id=w.actor.user_id,
        category="preferences",
        source=source,
        text=text,
        confidence=0.6,
        user_confirmed=source == "user",
        provenance={"source": source, "evidence": evidence},
        created_at=utcnow() + timedelta(seconds=created),
    )
    w.session.add(row)
    w.session.flush()
    return row


def test_audit_removes_noticed_facts_whose_evidence_is_gone_and_keeps_user_facts(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    alive = _activity(w, _ago(60))
    keep = _noticed_row(w, "Across 2 sessions, works in short blocks", [_ref("activity", alive)])
    gone = _noticed_row(
        w, "Across 3 chats, asks for hints", [_ref("chat", str(uuid4()))], created=1
    )
    partly = _noticed_row(
        w,
        "Across 2 rows, reviews before quizzes",
        [_ref("chat", str(uuid4())), _ref("activity", alive)],
        created=2,
    )
    said = _noticed_row(w, "I work nights", [_ref("chat", str(uuid4()))], source="user", created=3)
    result = consolidation.audit_and_dedupe(w.session, w.actor)
    assert result == {"audited": 1, "deduped": 0}
    remaining = {fact.id for fact in _facts(w)}
    assert remaining == {keep.id, partly.id, said.id} and gone.id not in remaining


def test_dedupe_removes_a_noticed_duplicate_of_a_user_fact_and_of_an_older_noticed_fact(
    planner_db, pg_factory, monkeypatch
):
    w = _world(planner_db, pg_factory, monkeypatch)
    alive = [_ref("activity", _activity(w, _ago(60)))]
    said = _noticed_row(w, "Prefers short blocks", alive, source="user")
    copy_of_said = _noticed_row(w, "  prefers   SHORT blocks ", alive, created=1)
    older = _noticed_row(w, "Reviews before quizzes", alive, created=2)
    copy_of_older = _noticed_row(w, "reviews before quizzes", alive, created=3)
    result = consolidation.audit_and_dedupe(w.session, w.actor)
    assert result == {"audited": 0, "deduped": 2}
    assert {fact.id for fact in _facts(w)} == {said.id, older.id}
    assert copy_of_said.id not in {fact.id for fact in _facts(w)}
    assert copy_of_older.id not in {fact.id for fact in _facts(w)}


# ---------------------------------------------------------------------------------------
# Wiring
# ---------------------------------------------------------------------------------------


def test_worker_cycle_queues_and_runs_a_consolidation(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    activity = _ref("activity", _activity(w, _ago(60)))
    w.gateway.replies.append(
        _reply([], [_fact("Across 1 session, prefers short blocks", activity)])
    )
    w.session.commit()
    app = SimpleNamespace(
        state=SimpleNamespace(
            session_factory=pg_factory,
            registry=w.registry,
            storage=None,
            scanner=None,
            settings=PlatformSettings(),
            operations=SimpleNamespace(ledger=w.ledger),
        )
    )
    assert run_cycle(app, w.scope)
    w.session.expire_all()
    [ledger] = _ledgers(w)
    assert ledger.state == "done" and len(_facts(w, "noticed")) == 1
    # A second cycle inside the throttle window queues nothing and finds no job.
    assert not run_cycle(app, w.scope)


def test_chat_daily_cap_is_unaffected_by_consolidation(planner_db, pg_factory, monkeypatch):
    w = _world(planner_db, pg_factory, monkeypatch)
    w.chats = SimpleNamespace(
        policy=AgentPolicy(enabled=True, daily_tasks=2),
        secrets=(),
        require_available=lambda: None,
    )
    _chat(w, "first question", _ago(90))
    activity = _ref("activity", _activity(w, _ago(60)))
    w.session.commit()
    _consolidate(w, _reply([], [_fact("Across 1 session, prefers short blocks", activity)]))
    assert _ledgers(w)[0].state == "done"
    assert _count(w, AgentTask) == 1
    _start_chat(w, "second question", w.actor)
    with pytest.raises(PlatformError) as refused:
        _start_chat(w, "third question", w.actor)
    assert refused.value.code == "rate_limited"


# ---------------------------------------------------------------------------------------
# Billing follows the member layer (item 216)
# ---------------------------------------------------------------------------------------


class _ResolvedGateway(ScriptedGateway):
    """A resolving gateway: the deployment completion must never be touched."""

    resolved_turns_enabled = True

    def __init__(self, replies=()):
        super().__init__(replies)
        self.platform_calls = []

        async def deployment_completion(prompt, system):
            self.platform_calls.append((prompt, system))
            raise AssertionError("consolidation must not bill the deployment key")

        self.completion = deployment_completion


def _resolved_world(planner_db, pg_factory, monkeypatch, *, resolve):
    w = _world(planner_db, pg_factory, monkeypatch)
    w.gateway = _ResolvedGateway()
    w.registry.job_handlers[JOB_KIND] = JobHandler(
        "agent.run", consolidation_handler(w.gateway, w.ledger)
    )
    monkeypatch.setattr("mytutoros.platform.agent.turn_credentials.resolve_turn", resolve)
    return w


def _member_turn():
    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    return ResolvedTurn(
        provider="openai",
        model="member-model",
        base_url="https://member.example.com",
        api_key="member-key",
        binding="openai",
        billing="byok",
    )


def test_consolidation_bills_the_member_key_not_the_deployment_one(
    planner_db, pg_factory, monkeypatch
):
    from mytutoros.platform.agent.provider import ProviderSettings

    w = _resolved_world(planner_db, pg_factory, monkeypatch, resolve=lambda *args: _member_turn())
    activity = _ref("activity", _activity(w, _ago(60)))
    reply = _reply([], [_fact("Across 1 session, prefers short blocks", activity)])
    made = {}

    def fake_make_completion(settings, **kwargs):
        made["settings"] = settings
        made["kwargs"] = kwargs

        async def complete(prompt, system):
            return reply

        return complete

    monkeypatch.setattr("mytutoros.platform.agent.provider.make_completion", fake_make_completion)
    _consolidate(w)

    [ledger] = _ledgers(w)
    assert ledger.state == "done"
    assert isinstance(made["settings"], ProviderSettings)
    assert (made["settings"].api_key, made["settings"].base_url) == (
        "member-key",
        "https://member.example.com",
    )
    assert made["kwargs"].get("member") is True
    assert w.gateway.platform_calls == [] and w.gateway.calls == []
    assert len(_facts(w, "noticed")) == 1


def test_consolidation_skips_named_when_the_saved_profile_is_switched_off(
    planner_db, pg_factory, monkeypatch
):
    def refused(*args):
        raise PlatformError(
            "provider_unavailable",
            "The saved provider profile is switched off",
            details={"reason": "not_configured"},
        )

    w = _resolved_world(planner_db, pg_factory, monkeypatch, resolve=refused)
    _activity(w, _ago(60))
    made = []
    monkeypatch.setattr(
        "mytutoros.platform.agent.provider.make_completion",
        lambda *args, **kwargs: made.append(args),
    )
    _consolidate(w)

    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.reason) == ("skipped", "not_configured")
    assert made == [] and w.gateway.platform_calls == []
    assert _count(w, MemoryFact) == 0 and _count(w, MemoryNote) == 0


def test_consolidation_skips_named_when_the_platform_key_is_not_allowed(
    planner_db, pg_factory, monkeypatch
):
    def refused(*args):
        # resolve_turn refuses when no member layer exists and allow_platform_key is false.
        raise PlatformError(
            "provider_unavailable",
            "The AI provider is not configured",
            details={"reason": "not_configured"},
        )

    w = _resolved_world(planner_db, pg_factory, monkeypatch, resolve=refused)
    _activity(w, _ago(60))
    made = []
    monkeypatch.setattr(
        "mytutoros.platform.agent.provider.make_completion",
        lambda *args, **kwargs: made.append(args),
    )
    _consolidate(w)

    [ledger] = _ledgers(w)
    assert (ledger.state, ledger.reason) == ("skipped", "not_configured")
    assert made == [] and w.gateway.platform_calls == []
    assert _count(w, MemoryFact) == 0 and _count(w, MemoryNote) == 0
