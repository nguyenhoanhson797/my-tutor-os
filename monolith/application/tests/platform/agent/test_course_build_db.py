"""The course build on PostgreSQL: who may start it, what it writes, and that a retry is idempotent.

Runs on the throwaway Postgres lane (port 55432) through the planner fixtures. Nothing here calls a
model: the build's commits are exercised directly, and the job is only queued.
"""

from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import course_build as cb
from mytutoros.platform.agent import creation
from mytutoros.platform.agent.adapters import AgentContextAdapter
from mytutoros.platform.agent.call_guard import JobScope
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.models import Job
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
