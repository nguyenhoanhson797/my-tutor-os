"""The course build on PostgreSQL: who may start it, what it writes, and that a retry is idempotent.

Runs on the throwaway Postgres lane (port 55432) through the planner fixtures. Nothing here calls a
model: the build's commits are exercised directly, and the job is only queued.
"""

from contextlib import contextmanager
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import course_build as cb
from mytutoros.platform.agent import creation
from mytutoros.platform.agent.adapters import AgentContextAdapter
from mytutoros.platform.agent.call_guard import JobScope
from mytutoros.platform.agent.events import AgentEvent
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.models import Job
from tests.platform.agent.test_course_build import ScriptedClient, act, call, delegate, reply
from tests.platform.agent.test_tasks import prepare

RICH = {"type": "rich_text", "data": {"markdown": "A variable names a value, such as `x = 3`."}}
TRUE_FALSE = {
    "type": "quiz.true_false",
    "data": {
        "prompt": "Does `x = 3` store 3 in x?",
        "answer": {"value": True},
        "explanation": "Yes: `=` assigns the value on the right to the name on the left.",
    },
}


def _course(session, actor, lessons=("Variables", "Loops")):
    payload = creation.build_course_payload(
        {
            "title": "Python from Zero",
            "summary": "A first course.",
            "audience": "Adults new to the subject",
            "level": "beginner",
            "outline": [{"title": "Basics", "lessons": list(lessons)}],
        }
    )
    return courses.create_course(session, actor, payload)


def _lease(task):
    return SimpleNamespace(
        job_id=task.job_id,
        resource=SimpleNamespace(id=task.id),
        payload={"task_type": cb.TASK_TYPE, "inputs": dict(task.inputs)},
    )


def _lesson_blocks(session, course_id):
    session.expire_all()
    record = session.scalar(select(CourseDraft).where(CourseDraft.id == course_id))
    return record.revision, {
        lesson["id"]: [block["type"] for block in lesson["blocks"]]
        for module in record.content["modules"]
        for lesson in module["lessons"]
    }


def test_start_queues_one_build_task_and_job_for_the_course(planner_db):
    session, actor, _, _, _ = prepare(planner_db)
    course = _course(session, actor)
    view = cb.start_build(session, actor, UUID(course["id"]), f"build-{uuid4()}")
    assert view["task_type"] == cb.TASK_TYPE
    assert view["state"] == "queued"
    task = session.get(AgentTask, UUID(view["id"]))
    assert task.inputs == {"course_id": course["id"]}
    job = session.get(Job, task.job_id)
    assert job.kind == cb.JOB_KIND


def test_a_retry_with_the_same_key_returns_the_same_build(planner_db):
    session, actor, _, _, _ = prepare(planner_db)
    course = _course(session, actor)
    key = f"build-{uuid4()}"
    first = cb.start_build(session, actor, UUID(course["id"]), key)
    again = cb.start_build(session, actor, UUID(course["id"]), key)
    assert first["id"] == again["id"]
    assert session.query(AgentTask).filter(AgentTask.task_type == cb.TASK_TYPE).count() == 1


def test_a_second_build_for_the_same_course_is_refused_while_one_runs(planner_db):
    session, actor, _, _, _ = prepare(planner_db)
    course = _course(session, actor)
    cb.start_build(session, actor, UUID(course["id"]), f"build-{uuid4()}")
    with pytest.raises(PlatformError) as refused:
        cb.start_build(session, actor, UUID(course["id"]), f"build-{uuid4()}")
    assert refused.value.code == "conflict"
    assert session.query(AgentTask).filter(AgentTask.task_type == cb.TASK_TYPE).count() == 1


def test_only_the_creator_can_start_a_build(planner_db):
    session, actor, outsider, _, _ = prepare(planner_db)
    course = _course(session, actor)
    with pytest.raises(PlatformError) as refused:
        cb.start_build(session, outsider, UUID(course["id"]), f"build-{uuid4()}")
    assert refused.value.code in {"not_found", "forbidden"}
    assert session.query(AgentTask).filter(AgentTask.task_type == cb.TASK_TYPE).count() == 0


def test_a_build_is_refused_when_the_engine_cannot_serve_it(planner_db, monkeypatch):
    from mytutoros.platform.agent import deepagents_runner

    session, actor, _, _, _ = prepare(planner_db)
    course = _course(session, actor)
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "deepagents")
    monkeypatch.delenv("PLATFORM_AGENT_DEEPAGENTS_TASKS", raising=False)
    monkeypatch.setattr(deepagents_runner, "deepagents_installed", lambda: False)
    with pytest.raises(PlatformError) as refused:
        cb.start_build(session, actor, UUID(course["id"]), f"build-{uuid4()}")
    assert refused.value.code == "agent_engine_unavailable"
    assert refused.value.status_code == 503
    assert refused.value.details == {"reason": "not_installed"}
    # No build is queued: no task and no job row exists, so nothing can spend or fail a lesson.
    assert session.query(AgentTask).filter(AgentTask.task_type == cb.TASK_TYPE).count() == 0
    assert session.query(Job).filter(Job.kind == cb.JOB_KIND).count() == 0


def test_the_build_task_is_served_only_to_the_courses_editors(planner_db):
    session, actor, outsider, _, _ = prepare(planner_db)
    course = _course(session, actor)
    view = cb.start_build(session, actor, UUID(course["id"]), f"build-{uuid4()}")
    task = session.get(AgentTask, UUID(view["id"]))
    context, _ = AgentContextAdapter().build(session, actor, cb.TASK_TYPE, task.inputs)
    assert context == {"course_id": course["id"]}
    with pytest.raises(PlatformError):
        AgentContextAdapter().build(session, outsider, cb.TASK_TYPE, task.inputs)


def test_accept_starts_the_build_and_the_course_stays_when_it_cannot(planner_db, monkeypatch):
    session, actor, _, _, _ = prepare(planner_db)
    course = _course(session, actor)
    started = cb.start_build_for_accept(session, actor, UUID(course["id"]), uuid4())
    assert started["state"] == "queued" and started["task_id"]

    def refused(*_args, **_kwargs):
        raise PlatformError("rate_limited", "Daily assistance limit reached")

    monkeypatch.setattr(cb, "start_build", refused)
    other = _course(session, actor, lessons=("Only",))
    reported = cb.start_build_for_accept(session, actor, UUID(other["id"]), uuid4())
    assert reported == {"error": "rate_limited"}
    assert session.get(CourseDraft, UUID(other["id"])) is not None


def test_the_latest_build_is_the_creators_and_nobody_elses(planner_db):
    session, actor, outsider, _, _ = prepare(planner_db)
    course = _course(session, actor)
    assert cb.latest_build(session, actor, UUID(course["id"])) is None
    view = cb.start_build(session, actor, UUID(course["id"]), f"build-{uuid4()}")
    assert cb.latest_build(session, actor, UUID(course["id"]))["id"] == view["id"]
    with pytest.raises(PlatformError):
        cb.latest_build(session, outsider, UUID(course["id"]))


def test_a_lesson_is_committed_once_as_a_draft_revision_and_never_twice(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    course = _course(session, actor, lessons=("Variables",))
    course_id = UUID(course["id"])
    view = cb.start_build(session, actor, course_id, f"build-{uuid4()}")
    task = session.get(AgentTask, UUID(view["id"]))
    session.commit()

    handler = cb.CourseBuildHandler(
        None,
        pg_factory,
        session.info["platform_registry"],
        None,
        None,
        session.info["deletion_ledger"],
    )
    loaded = handler.load(session, _lease(task))
    assert [item.title for item in loaded.plan] == ["Variables"]
    work = loaded.plan[0]

    stage = cb.LessonStage(work.lesson_id, loaded.base)
    assert stage.stage([RICH, TRUE_FALSE])["accepted"] == 2
    draft = cb.LessonDraft(ops=list(stage.ops))

    before, _ = _lesson_blocks(session, course_id)
    assert handler._commit(loaded, JobScope(), work, draft) == "done"
    after, blocks = _lesson_blocks(session, course_id)
    assert after == before + 1
    assert blocks[work.lesson_id] == ["rich_text", "quiz.true_false"]

    # A retry of the same lesson (a resumed job, a second attempt) finds it filled and writes nothing.
    assert handler._commit(loaded, JobScope(), work, draft) == "skipped"
    again, _ = _lesson_blocks(session, course_id)
    assert again == after


def test_a_lesson_the_critic_did_not_accept_is_committed_with_its_note(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    course = _course(session, actor, lessons=("Variables",))
    course_id = UUID(course["id"])
    view = cb.start_build(session, actor, course_id, f"build-{uuid4()}")
    task = session.get(AgentTask, UUID(view["id"]))
    session.commit()

    handler = cb.CourseBuildHandler(
        None,
        pg_factory,
        session.info["platform_registry"],
        None,
        None,
        session.info["deletion_ledger"],
    )
    loaded = handler.load(session, _lease(task))
    work = loaded.plan[0]
    stage = cb.LessonStage(work.lesson_id, loaded.base)
    assert stage.stage([RICH])["accepted"] == 1
    # What author_lesson returns when the critic still says "revise": the blocks, then the
    # instructor-only note. The course operations must accept that note as a commit.
    draft = cb.LessonDraft(
        ops=[
            *stage.ops,
            cb._unreviewed_op(
                work.lesson_id,
                len(stage.ops),
                notes="The example is wrong.",
                title=cb.CHANGES_TITLE,
            ),
        ],
        reviewed=True,
        accepted=False,
        unreviewed=cb.LessonFailed(cb.REVIEW_REJECTED, tokens=1200),
    )
    assert handler._commit(loaded, JobScope(), work, draft) == "done"

    session.expire_all()
    record = session.scalar(select(CourseDraft).where(CourseDraft.id == course_id))
    lesson = next(
        item
        for module in record.content["modules"]
        for item in module["lessons"]
        if item["id"] == work.lesson_id
    )
    assert [block["type"] for block in lesson["blocks"]] == ["rich_text", "callout"]
    note = lesson["blocks"][-1]
    assert note["visibility"] == "instructor"
    assert note["data"]["title"] == "Changes requested"
    assert "The example is wrong." in note["data"]["markdown"]


def test_the_build_respects_the_course_it_names_and_no_other(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    mine = _course(session, actor, lessons=("Variables",))
    untouched = _course(session, actor, lessons=("Other",))
    session.commit()
    view = cb.start_build(session, actor, UUID(mine["id"]), f"build-{uuid4()}")
    task = session.get(AgentTask, UUID(view["id"]))
    handler = cb.CourseBuildHandler(
        None,
        pg_factory,
        session.info["platform_registry"],
        None,
        None,
        session.info["deletion_ledger"],
    )
    loaded = handler.load(session, _lease(task))
    stage = cb.LessonStage(loaded.plan[0].lesson_id, loaded.base)
    stage.stage([RICH])
    handler._commit(loaded, JobScope(), loaded.plan[0], cb.LessonDraft(ops=list(stage.ops)))
    other_revision, other_blocks = _lesson_blocks(session, UUID(untouched["id"]))
    assert other_revision == 1
    assert all(blocks == [] for blocks in other_blocks.values())


def test_accept_keeps_the_build_id_on_the_proposal_and_a_retried_accept_returns_it(planner_db):
    from copy import deepcopy

    from mytutoros.platform.agent.creation import accept_create_course

    session, actor, _, _, _ = prepare(planner_db)
    payload = creation.build_course_payload(
        {
            "title": "Python from Zero",
            "summary": "A first course.",
            "audience": "Adults new to the subject",
            "level": "beginner",
            "outline": [{"title": "Basics", "lessons": ["Variables"]}],
        }
    )
    proposal = {
        "id": str(uuid4()),
        "kind": "create_course",
        "course_id": None,
        "base_revision": 0,
        "ops": [{"op": "create_course", "course": payload}],
        "course": payload,
        "summary": "Create course Python from Zero",
        "status": "pending",
        "created_at": "2026-11-24T00:00:00+00:00",
    }
    snapshot = {}

    def sync(extra):
        snapshot.update(extra)
        return snapshot

    task = SimpleNamespace(id=uuid4())
    first = accept_create_course(session, actor, task, deepcopy(proposal), sync)
    build_id = first["build"]["task_id"]
    assert snapshot["build_task_id"] == build_id
    assert snapshot["status"] == "accepted"

    # A retried accept answers with the same build, not a new one.
    stored = {**proposal, **snapshot}
    again = accept_create_course(session, actor, task, stored, sync)
    assert again["build"] == {"task_id": build_id}


class _TraceRun:
    """The traced run's surface the build uses: generations, tool spans, and the final summary."""

    def __init__(self, kwargs):
        self.kwargs = kwargs
        self.spans: list[tuple[str, str]] = []
        self.tools: list[tuple[str, bool]] = []
        self.generations = 0
        self.finished = None

    @contextmanager
    def generation(self, *, name, model=None, input=None, metadata=None):
        self.generations += 1
        yield SimpleNamespace(update=lambda **_kwargs: None)

    def open_generation(self, *, name, model=None, input=None, metadata=None):
        self.generations += 1
        return SimpleNamespace(update=lambda **_kwargs: None, end=lambda: None)

    @contextmanager
    def span(self, *, kind, name, input=None, metadata=None):
        self.spans.append((kind, name))
        yield SimpleNamespace(update=lambda **_kwargs: None)

    def record_tool(self, name, *, refused, observation=None):
        self.tools.append((name, refused))

    def event(self, **_kwargs):
        return None

    def finish(self, **kwargs):
        self.finished = kwargs


class _TraceTracer:
    def __init__(self):
        self.runs: list[_TraceRun] = []
        self.flushed = 0

    @contextmanager
    def run(self, **kwargs):
        run = _TraceRun(kwargs)
        self.runs.append(run)
        yield run

    def flush(self):
        self.flushed += 1

    def flush_async(self):
        # Delegate synchronously: this double pins the flush count after the run.
        self.flush()


class _ScriptGateway:
    """What the build's handler reads from its gateway: a scripted model client and no secrets."""

    secrets = ()
    model = "scripted"

    def __init__(self, client):
        self.tool_client = client


def test_a_build_runs_its_lessons_through_the_host_and_is_traced_end_to_end(
    planner_db, pg_factory, monkeypatch
):
    session, actor, _, _, _ = prepare(planner_db)
    course = _course(session, actor, lessons=("Variables",))
    course_id = UUID(course["id"])
    view = cb.start_build(session, actor, course_id, f"build-{uuid4()}")
    task = session.get(AgentTask, UUID(view["id"]))
    session.commit()

    script = [
        act(delegate("lesson-writer")),
        act(call("build_stage_blocks", {"blocks": [RICH]})),
        reply("written"),
        act(delegate("quiz-author")),
        act(call("build_stage_blocks", {"blocks": [TRUE_FALSE]})),
        reply("quiz written"),
        reply("DONE"),
        # The critic is its own run now, after the orchestrator, so its verdict comes next.
        act(call("build_submit_review", {"verdict": "accept", "notes": ""})),
        reply("accepted"),
        reply("DONE"),
    ]
    tracer = _TraceTracer()
    monkeypatch.setattr(cb, "build_tracer", lambda tenant_id: tracer)

    handler = cb.CourseBuildHandler(
        _ScriptGateway(ScriptedClient(script)),
        pg_factory,
        session.info["platform_registry"],
        None,
        None,
        session.info["deletion_ledger"],
    )
    # The heartbeat needs a claimed job lease; this test runs the build body without one.
    monkeypatch.setattr(handler, "_pulse", lambda loaded, lease, scope: None)
    lease = _lease(task)
    loaded = handler.load(session, lease)
    outcome = handler.run(loaded, lease)

    assert outcome.output["lessons_done"] == 1
    assert outcome.cancelled is False
    session.expire_all()
    _, blocks = _lesson_blocks(session, course_id)
    assert blocks[loaded.plan[0].lesson_id] == ["rich_text", "quiz.true_false"]

    # One trace for the whole build; each tool call a span under it; the summary on the root.
    assert len(tracer.runs) == 1
    trace = tracer.runs[0]
    assert trace.kwargs["task_type"] == cb.TASK_TYPE
    assert trace.generations > 0
    assert ("tool_call", "build.stage_blocks") in trace.spans
    assert ("build.submit_review", False) in trace.tools
    assert trace.finished["status"] == "ok"
    assert trace.finished["metadata"]["lessons_done"] == 1
    assert tracer.flushed == 1

    # The tools' calls are narrated on the build's own stream, next to the status codes.
    names = [
        event.payload.get("name")
        for event in session.query(AgentEvent).filter(AgentEvent.task_id == task.id)
        if event.type == "tool_call"
    ]
    assert "build.stage_blocks" in names

    # The activity envelope (item 79): the build opens and closes its master span, and the
    # writer delegations nest under it with their tool calls tagged to the child span.
    from mytutoros.platform.agent.events import run_summary

    stored = (
        session.query(AgentEvent)
        .filter(AgentEvent.task_id == task.id)
        .order_by(AgentEvent.seq)
        .all()
    )
    types = [event.type for event in stored]
    assert types[0] == "run.started"
    assert types[-1] == "run.finished"
    # e1257: agent.* rows are sub-agents only — no top-level agent.started/finished, and
    # every child delegation nests under the run (parent = task id).
    assert not [
        e
        for e in stored
        if e.type in ("agent.started", "agent.finished") and e.parent_span_id is None
    ]
    children = [e for e in stored if e.type == "agent.started" and e.parent_span_id is not None]
    assert children, "the lesson writers delegated under the master span"
    assert all(str(e.parent_span_id) == str(task.id) for e in children)
    child_spans = {e.span_id for e in children}
    finished_children = [
        e for e in stored if e.type == "agent.finished" and e.parent_span_id is not None
    ]
    assert {e.span_id for e in finished_children} == child_spans
    assert any(e.type == "tool_call" and e.parent_span_id is not None for e in stored)
    summary = run_summary(session, actor, task.id)
    assert set(summary) == {"status", "total", "done", "failed", "tokens", "cost_usd"}
    assert summary["total"] == 1, "the one-lesson build counts its lesson"
