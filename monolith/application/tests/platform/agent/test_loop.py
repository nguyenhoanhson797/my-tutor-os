from uuid import UUID, uuid4

import pytest

from mytutoros.platform.agent.loop import (
    COURSE_ACTION_BY_TASK_TYPE,
    PLATFORM_TOOL_ALLOWLIST,
    Budget,
    BudgetExhausted,
    authorize_course,
    authorize_tool_call,
    bind_arguments,
    check_course_binding,
    scoped_tool_registry,
    settle,
    task_actor,
)
from mytutoros.platform.errors import PlatformError

ACTOR = object()
COURSE = "course-1"


class _Tool:
    def __init__(self, name):
        self.name = name


def test_tool_outside_the_allowlist_is_refused():
    assert authorize_tool_call("learner_chat", "web_search") is False
    assert authorize_tool_call("learner_chat", "lesson.read") is True


def test_write_tools_only_for_write_task_types():
    assert authorize_tool_call("learner_chat", "propose.add_block") is False
    assert authorize_tool_call("assist_block", "propose.add_block") is True


def test_assist_block_gets_only_the_two_propose_tools():
    assert PLATFORM_TOOL_ALLOWLIST["assist_block"] == frozenset(
        {"propose.add_block", "propose.update_block"}
    )


def test_builder_chat_has_the_exact_allowlist():
    assert PLATFORM_TOOL_ALLOWLIST["builder_chat"] == frozenset(
        {
            "outline.read",
            "lesson.read",
            "propose.update_course",
            "propose.update_module",
            "propose.update_lesson",
            "propose.add_module",
            "propose.add_lesson",
            "propose.add_block",
            "propose.update_block",
            "propose.move",
            "propose.remove",
            "quiz.generate",
            "ask_user",
        }
    )


def test_assist_quiz_has_the_exact_allowlist():
    assert PLATFORM_TOOL_ALLOWLIST["assist_quiz"] == frozenset(
        {"outline.read", "lesson.read", "propose.add_block", "quiz.generate"}
    )


def test_registry_lists_and_exposes_only_allowlisted_tools():
    registry = scoped_tool_registry([_Tool("lesson.read"), _Tool("web_search")], "learner_chat")

    assert registry.list_tools() == ["lesson.read"]
    assert registry.get("web_search") is None
    assert registry.get("lesson.read") is not None


def test_ask_user_only_for_builder_chat():
    assert authorize_tool_call("builder_chat", "ask_user") is True
    for task_type in ("assist_block", "assist_quiz", "assist_explain", "learner_chat", "recommend"):
        assert authorize_tool_call(task_type, "ask_user") is False


def test_quiz_generate_only_for_builder_chat_and_assist_quiz():
    assert authorize_tool_call("builder_chat", "quiz.generate") is True
    assert authorize_tool_call("assist_quiz", "quiz.generate") is True
    for task_type in ("assist_block", "assist_explain", "learner_chat", "recommend"):
        assert authorize_tool_call(task_type, "quiz.generate") is False


def test_read_only_types_get_read_tools_only():
    assert PLATFORM_TOOL_ALLOWLIST["assist_explain"] == frozenset({"outline.read", "lesson.read"})
    # A recommendation reads the plan to pick a next lesson; it never reports a record or grades.
    assert PLATFORM_TOOL_ALLOWLIST["recommend"] == frozenset(
        {"outline.read", "lesson.read", "plan.today"}
    )
    # The lesson chat also stages what the learner states; the tool never writes by itself, and
    # lesson.search is a read inside the same authorized lesson. Its own job - grade one answer,
    # find the next practice step, record a finished one - is the teach half of the mode split.
    assert PLATFORM_TOOL_ALLOWLIST["learner_chat"] == frozenset(
        {
            "outline.read",
            "lesson.read",
            "lesson.search",
            "memory.remember",
            "quiz.check",
            "quiz.present",
            "quiz.grade",
            "practice.next",
            "progress.mark",
            # A2UI surfaces: the tool validates an operation list against the shipped catalog
            # and returns a payload. It writes, calls and stores nothing (replay is Lin's,
            # later), so it is a read tool; the flag above decides whether it is mounted.
            "ui.render",
        }
    )
    # Home chat reads the learner's own record and today's plan. Its one write is course.start,
    # which only creates the learner's own enrollment, never a course edit; the quiz card is the
    # same one learner mode shows, since a learner asks for practice here too.
    assert PLATFORM_TOOL_ALLOWLIST["home_chat"] == frozenset(
        {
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
            # Same read-only A2UI surface tool as the lesson chat: validated output, no write.
            "ui.render",
        }
    )


def test_course_action_by_task_type():
    for task_type in ("builder_chat", "assist_block", "assist_quiz"):
        assert COURSE_ACTION_BY_TASK_TYPE[task_type] == "course.edit"
    for task_type in ("assist_explain", "learner_chat", "recommend"):
        assert COURSE_ACTION_BY_TASK_TYPE[task_type] == "course.read"


def test_model_supplied_actor_and_course_are_overwritten_by_binding():
    args = {"lesson_id": "lesson-1", "_actor": "attacker", "course_id": "other-course"}

    bound = bind_arguments(args, actor=ACTOR, course_id=COURSE)

    assert bound["_actor"] is ACTOR
    assert bound["course_id"] == COURSE
    assert bound["lesson_id"] == "lesson-1"


def test_cross_tenant_course_maps_to_not_found():
    def refuse(actor, course_id):
        raise PlatformError("not_found")

    with pytest.raises(PlatformError) as caught:
        check_course_binding(ACTOR, COURSE, refuse)

    assert caught.value.code == "not_found"


def test_no_session_refuses_with_not_found():
    with pytest.raises(PlatformError) as caught:
        authorize_course(None, ACTOR, COURSE, "builder_chat")

    assert caught.value.code == "not_found"


def test_any_authorize_exception_maps_to_not_found(monkeypatch):
    def boom(session, actor, course_id, action):
        raise RuntimeError("database detail that must not leak")

    monkeypatch.setattr(
        "mytutoros.platform.courses.service.authorize_course_action", boom, raising=False
    )

    with pytest.raises(PlatformError) as caught:
        authorize_course(object(), ACTOR, COURSE, "builder_chat")

    assert caught.value.code == "not_found"


def test_unknown_task_type_maps_to_not_found(monkeypatch):
    def allow(session, actor, course_id, action):
        return None

    monkeypatch.setattr(
        "mytutoros.platform.courses.service.authorize_course_action", allow, raising=False
    )

    with pytest.raises(PlatformError) as caught:
        authorize_course(object(), ACTOR, COURSE, "tutor")

    assert caught.value.code == "not_found"


def test_budget_exhaustion_ends_with_error_and_no_partial_proposal():
    budget = Budget(tool_calls=2)
    budget.spend_tool_call()
    budget.spend_tool_call()

    with pytest.raises(BudgetExhausted):
        budget.spend_tool_call()

    outcome = settle(budget, proposal={"text": "half-written answer"})

    assert outcome.status == "error"
    assert outcome.code == "budget_exhausted"
    assert outcome.proposal is None
    assert outcome.events[-1]["type"] == "error"


def test_budget_defaults_are_pinned():
    budget = Budget()

    assert (budget.tool_calls, budget.seconds, budget.tokens) == (40, 180, 60000)
    assert budget.exhausted is False


def test_a_full_tool_budget_still_completes():
    budget = Budget(tool_calls=40)
    for _ in range(40):
        budget.spend_tool_call()

    outcome = settle(budget, proposal={"text": "done"})

    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "done"}


def test_zero_tool_budget_allows_a_task_with_no_calls():
    outcome = settle(Budget(tool_calls=0), proposal={"text": "done"})

    assert outcome.status == "ok"


def test_tokens_exactly_at_the_cap_still_complete():
    outcome = settle(Budget(tokens=60000), proposal={"text": "answer"}, tokens_used=60000)

    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "answer"}


def test_an_exhausted_token_budget_never_releases_a_proposal():
    budget = Budget(tokens=60000)
    budget.exhausted = True

    outcome = settle(budget, proposal={"text": "answer"}, tokens_used=60000)

    assert outcome.status == "error"
    assert outcome.code == "budget_exhausted"
    assert outcome.proposal is None


def test_task_actor_uses_row_tenant_before_legacy_tenant(monkeypatch):
    captured = {}

    def actor_for_user(session, user_id, tenant_id, session_id):
        captured.update({"user_id": user_id, "tenant_id": tenant_id, "session_id": session_id})
        return "actor"

    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", actor_for_user)
    row_tenant, legacy_tenant = uuid4(), uuid4()

    assert (
        task_actor(
            object(),
            {
                "user_id": uuid4(),
                "tenant_id": row_tenant,
                "actor_tenant_id": legacy_tenant,
                "actor_session_id": uuid4(),
            },
        )
        == "actor"
    )
    assert captured["tenant_id"] == row_tenant


def test_task_actor_falls_back_to_a_zero_session_id(monkeypatch):
    captured = {}

    def actor_for_user(session, user_id, tenant_id, session_id):
        captured.update({"session_id": session_id})
        return "actor"

    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", actor_for_user)

    assert task_actor(object(), {"user_id": uuid4(), "tenant_id": uuid4()}) == "actor"
    assert captured["session_id"] == UUID(int=0)
