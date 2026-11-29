"""Task types, contexts and per-type budgets for Phase 4 (Task 4.3)."""

import asyncio
import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import run_limits
from mytutoros.platform.agent.adapters import AgentContextAdapter
from mytutoros.platform.agent.loop import (
    PLATFORM_TOOL_ALLOWLIST,
    Budget,
    authorize_tool_call,
    budget_for,
)
from mytutoros.platform.agent.policy import (
    LEARNER_TASK_TYPES,
    TOOL_TASK_TYPES,
    WRITE_TASK_TYPES,
    TaskInputs,
    validate_output,
)
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError

ACTOR = object()
COURSE = uuid4()
TASK = {
    "task_type": "builder_chat",
    "course_id": COURSE,
    "user_id": ACTOR,
    "tenant_id": ACTOR,
    "inputs": {},
}


@pytest.fixture(autouse=True)
def _agent_tables(request):
    """The builder adapter reads prior turns from the task table."""
    if "planner_db" in request.fixturenames:
        session = request.getfixturevalue("planner_db")[0]
        from mytutoros.platform.agent.models import AgentTask

        AgentTask.__table__.create(session.connection(), checkfirst=True)


EXPECTED_ALLOWLISTS = {
    # The course build's lesson agents run through the same host as the chat agents. They are not
    # chat tool task types (they never run the chat loop), so they are listed here on their own.
    "course_build": {"build.stage_blocks", "build.read_lesson", "build.submit_review"},
    "builder_chat": {
        "outline.read",
        "lesson.read",
        "propose.add_module",
        "propose.add_lesson",
        "propose.add_block",
        "propose.update_block",
        "propose.update_course",
        "propose.update_lesson",
        "propose.update_module",
        "propose.move",
        "propose.remove",
        "quiz.generate",
        "ask_user",
    },
    "assist_block": {"propose.add_block", "propose.update_block"},
    "assist_quiz": {"outline.read", "lesson.read", "propose.add_block", "quiz.generate"},
    "assist_explain": {"outline.read", "lesson.read"},
    "learner_chat": {
        "outline.read",
        "lesson.read",
        "lesson.search",
        "memory.remember",
        "quiz.check",
        "quiz.present",
        "quiz.grade",
        "practice.next",
        "progress.mark",
        "ui.render",
    },
    "recommend": {"outline.read", "lesson.read", "plan.today"},
    "home_chat": {
        "outline.read",
        "lesson.read",
        "memory.remember",
        "progress.read",
        "plan.today",
        "courses.available",
        "course.start",
        "app.open",
        "quiz.present",
        "quiz.grade",
        "ui.render",
    },
}


def test_every_tool_task_type_has_exactly_its_allowlist():
    assert set(PLATFORM_TOOL_ALLOWLIST) == set(TOOL_TASK_TYPES) | {"course_build"}
    for task_type, tools in EXPECTED_ALLOWLISTS.items():
        assert PLATFORM_TOOL_ALLOWLIST[task_type] == frozenset(tools)
        for tool in tools:
            assert authorize_tool_call(task_type, tool) is True
        assert authorize_tool_call(task_type, "web_search") is False
        assert authorize_tool_call(task_type, "exec") is False


def test_write_and_learner_sets_are_pinned():
    assert WRITE_TASK_TYPES == {"builder_chat", "assist_block", "assist_quiz"}
    assert LEARNER_TASK_TYPES == {"learner_chat", "recommend", "home_chat"}


def test_each_task_type_gets_an_independent_plan_budget():
    for task_type in TOOL_TASK_TYPES:
        budget = budget_for(task_type)
        kind = run_limits.kind_for(task_type)
        expected = run_limits.DEFAULTS[kind]
        assert (budget.tool_calls, budget.seconds, budget.tokens) == (
            expected.max_tool_calls,
            expected.seconds,
            expected.max_total_tokens,
        )
        assert budget.exhausted is False
    first, second = budget_for("builder_chat"), budget_for("builder_chat")
    first.spend_tool_call()
    assert second.used_tool_calls == 0
    assert budget_for("unknown").tool_calls == 40
    # A build turn drafts a course patch and a quiz, so it gets more room than a chat turn.
    build = run_limits.defaults_for("builder_chat")
    chat = run_limits.defaults_for("home_chat")
    assert build.max_output_tokens > chat.max_output_tokens
    assert build.seconds > chat.seconds


def test_new_task_output_schemas():
    assert validate_output("learner_chat", {"text": "Because."}) == {"text": "Because."}
    assert validate_output("recommend", {"text": "Try lesson 2."})["text"] == "Try lesson 2."
    proposal = {
        "id": str(uuid4()),
        "course_id": str(COURSE),
        "base_revision": 1,
        "ops": [{"op": "remove_block", "id": str(uuid4())}],
        "summary": "One change",
        "status": "pending",
        "created_at": "2026-11-02T00:00:00+00:00",
    }
    assert (
        validate_output("builder_chat", {"text": "", "proposal": proposal})["proposal"] == proposal
    )
    with pytest.raises(PlatformError):
        validate_output("learner_chat", {"text": ""})
    with pytest.raises(PlatformError):
        validate_output("builder_chat", {"text": "", "proposal": {"base_revision": 1}})


def test_write_task_output_is_not_capped_by_the_message_size_limit():
    large = {
        "id": str(uuid4()),
        "course_id": str(COURSE),
        "base_revision": 1,
        "ops": [
            {
                "op": "add_block",
                "lesson_id": str(uuid4()),
                "block": {
                    "id": str(uuid4()),
                    "type": "rich_text",
                    "schemaVersion": 1,
                    "data": {"markdown": "x" * 1200},
                },
                "index": 1,
            }
            for _ in range(40)
        ],
        "summary": "Many changes",
        "status": "pending",
        "created_at": "2026-11-02T00:00:00+00:00",
    }
    output = {"text": "", "proposal": large}
    # This is a realistic 40-call proposal; the old aggregate cap rejected it after
    # the provider had already been paid for it.
    assert len(json.dumps(output)) > 32000
    assert validate_output("builder_chat", output)["proposal"] == large
    # Message-shaped tasks keep the aggregate guard.
    with pytest.raises(PlatformError):
        validate_output("tutor", {"text": "x" * 33000})


def _course_id(session, actor):
    return session.scalar(select(CourseDraft.id).where(CourseDraft.owner_id == actor.user_id))


def test_builder_chat_context_is_creator_owned_and_versioned(planner_db):
    session, actor, _, *_ = planner_db
    context, resource = AgentContextAdapter().build(
        session,
        actor,
        "builder_chat",
        {
            "course_id": str(_course_id(session, actor)),
            "message": "Add a summary lesson",
            "conversation_id": str(uuid4()),
        },
    )
    assert resource == ("course", _course_id(session, actor))
    assert context["revision"] == 1
    assert context["course"]["title"] == "Course"
    assert context["message"] == "Add a summary lesson"
    assert context["conversation"] == []


def test_assist_block_and_explain_focus_only_the_named_block(planner_db):
    session, actor, _, _, lesson, block, _ = planner_db
    course_id = _course_id(session, actor)
    context, _ = AgentContextAdapter().build(
        session,
        actor,
        "assist_block",
        {"course_id": str(course_id), "block_id": str(block), "action": "simplify"},
    )
    assert context["focus"]["block"]["id"] == str(block)
    assert context["focus"]["lesson_id"] == str(lesson)
    assert context["action"] == "simplify"
    explain, _ = AgentContextAdapter().build(
        session,
        actor,
        "assist_explain",
        {"course_id": str(course_id), "block_id": str(block)},
    )
    assert explain["focus"]["block"]["id"] == str(block)


def test_assist_quiz_context_carries_the_lesson_and_count(planner_db):
    session, actor, _, _, lesson, _, _ = planner_db
    context, _ = AgentContextAdapter().build(
        session,
        actor,
        "assist_quiz",
        {"course_id": str(_course_id(session, actor)), "lesson_id": str(lesson), "count": 3},
    )
    assert context["focus"]["lesson"]["id"] == str(lesson)
    assert context["count"] == 3


def test_learner_chat_context_never_contains_answer_keys(planner_db):
    session, actor, _, enrollment, lesson, _, _ = planner_db
    context, _ = AgentContextAdapter().build(
        session,
        actor,
        "learner_chat",
        {
            "enrollment_id": str(enrollment),
            "lesson_id": str(lesson),
            "message": "Why is this true?",
        },
    )
    assert context["lesson"]["id"] == str(lesson)
    assert context["message"] == "Why is this true?"
    for block in context["lesson"]["blocks"]:
        assert "answer" not in block.get("data", {})
        assert "explanation" not in block.get("data", {})
    assert context["progress"]["id"] == str(enrollment)


def test_recommend_context_uses_actor_rows_without_answers(planner_db):
    session, actor, _, enrollment, *_ = planner_db
    context, _ = AgentContextAdapter().build(
        session, actor, "recommend", {"enrollment_id": str(enrollment)}
    )
    assert [item["enrollment_id"] for item in context["enrollments"]] == [str(enrollment)]
    assert "lessons" in context["enrollments"][0]
    assert "blocks" not in context["enrollments"][0]
    assert "goals" in context


def test_cross_tenant_builder_context_is_not_found(planner_db):
    session, actor, outsider, *_ = planner_db
    with pytest.raises(PlatformError) as caught:
        AgentContextAdapter().build(
            session,
            outsider,
            "builder_chat",
            {"course_id": str(_course_id(session, actor)), "message": "hi"},
        )
    assert caught.value.code == "not_found"


@pytest.mark.parametrize("task_type", sorted(TOOL_TASK_TYPES))
def test_missing_provider_is_provider_unavailable_for_every_type(monkeypatch, task_type):
    from mytutoros.services.llm import LLMConfigError

    monkeypatch.setattr(agent_loop, "task_actor", lambda session, task: ACTOR)
    monkeypatch.setattr(agent_loop, "resolve_course_id", lambda s, a, t: (COURSE, True))
    monkeypatch.setattr(agent_loop, "authorize_task_scope", lambda *a, **k: None)
    for name in ("PLATFORM_LLM_BASE_URL", "PLATFORM_LLM_MODEL", "PLATFORM_LLM_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(
        "mytutoros.services.llm.get_llm_config",
        lambda: (_ for _ in ()).throw(LLMConfigError("missing")),
    )

    task = {**TASK, "task_type": task_type, "inputs": {}}
    outcome = asyncio.run(agent_loop.run_platform_agent(task, [], Budget(), session=object()))

    assert outcome.status == "error"
    assert outcome.code == "provider_unavailable"
    assert outcome.proposal is None


def test_recommend_without_course_or_enrollment_needs_no_course_gate(monkeypatch):
    from mytutoros.services.llm import LLMConfigError

    monkeypatch.setattr(agent_loop, "task_actor", lambda session, task: ACTOR)
    for name in ("PLATFORM_LLM_BASE_URL", "PLATFORM_LLM_MODEL", "PLATFORM_LLM_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(
        "mytutoros.services.llm.get_llm_config",
        lambda: (_ for _ in ()).throw(LLMConfigError("missing")),
    )
    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            {"task_type": "recommend", "user_id": ACTOR, "tenant_id": ACTOR, "inputs": {}},
            [],
            Budget(),
            session=object(),
        )
    )
    assert outcome.code == "provider_unavailable"


def test_inputs_accept_phase_four_fields():
    value = TaskInputs(
        course_id=uuid4(),
        message="hi",
        block_id=uuid4(),
        conversation_id=uuid4(),
        action="expand",
        count=4,
        types=["quiz.true_false"],
    )
    assert isinstance(value.course_id, UUID)
    assert value.count == 4
    with pytest.raises(Exception):
        TaskInputs(action="delete")
