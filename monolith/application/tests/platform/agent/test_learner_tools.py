"""The learner tools without a database: shapes, fixed messages, and the key never leaving.

``quiz.check`` is the one tool that sees a key, so these tests are adversarial: the fake access
callable raises errors whose text contains the correct option, and every serialized field of the
result is searched for it. A tool that echoed an exception message would fail here.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json

import pytest

from mytutoros.platform.agent.tools.learner import (
    PlanTodayTool,
    PracticeNextTool,
    ProgressMarkTool,
    ProgressReadTool,
    QuizCheckTool,
)
from mytutoros.platform.errors import PlatformError

# Text that must never appear in a quiz.check result: the correct option, its id, the key field.
OPTION_TEXT = "Carbon dioxide is released"
OPTION_ID = "option-b-mitochondria"
CONTEXT = {"lesson": {"id": "lesson-1"}, "progress": {"id": "enrollment-1"}}


def _run(tool, **kwargs):
    return asyncio.run(tool.execute(**kwargs))


def _serialized(result):
    """Every field the loop could forward: content, sources, metadata, and the class name."""
    return json.dumps(dataclasses.asdict(result), default=str)


def _access(returns=None, error=None, calls=None):
    def call(method, **kwargs):
        if calls is not None:
            calls.append((method, kwargs))
        if error is not None:
            raise error
        return returns

    return call


def test_quiz_check_reports_correct_and_incorrect_only():
    for correct in (True, False):
        result = _run(
            QuizCheckTool(
                CONTEXT,
                _access(
                    returns={"correct": correct, "feedback": "Correct" if correct else "Try again"}
                ),
            ),
            block_id="block-1",
            response={"option_id": OPTION_ID},
        )
        payload = json.loads(result.content)
        assert payload == {"correct": correct, "feedback": "Correct" if correct else "Try again"}
        assert result.success is True
        assert OPTION_TEXT not in _serialized(result)


@pytest.mark.parametrize(
    "error",
    [
        PlatformError("validation_error", f"Expected {OPTION_ID} ({OPTION_TEXT})"),
        PlatformError("not_found", OPTION_TEXT),
        PlatformError("conflict", OPTION_TEXT),
        RuntimeError(OPTION_TEXT),
    ],
)
def test_quiz_check_never_leaks_on_an_error_path(error):
    # The fake error is deliberately adversarial: its message names the correct option.
    result = _run(
        QuizCheckTool(CONTEXT, _access(error=error)),
        block_id="block-1",
        response={"option_id": OPTION_ID},
    )
    assert result.success is False
    written = _serialized(result)
    for forbidden in (OPTION_TEXT, OPTION_ID, "option_id"):
        assert forbidden not in written


@pytest.mark.parametrize(
    "kwargs",
    [
        {"block_id": "", "response": {"option_id": "a"}},
        {"block_id": "block-1", "response": ["option_id"]},
        {"block_id": "block-1"},
        {"response": {"option_id": "a"}},
    ],
)
def test_quiz_check_refuses_an_invalid_submission_shape_without_reading_the_key(kwargs):
    calls = []
    result = _run(QuizCheckTool(CONTEXT, _access(returns={}, calls=calls)), **kwargs)
    assert result.success is False
    assert calls == []  # a shape error never reaches the grading service
    for forbidden in (OPTION_TEXT, OPTION_ID, "option_id"):
        assert forbidden not in _serialized(result)


def test_quiz_check_has_no_lesson_or_enrollment_argument():
    # The lesson is the turn's own lesson, not something the model can point at.
    schema = QuizCheckTool(CONTEXT).get_definition().raw_parameters
    assert set(schema["properties"]) == {"block_id", "response"}


def test_progress_read_and_plan_today_return_the_service_data():
    progress = {"enrollments": [{"enrollment_id": "e1", "percent": 40.0, "scores": []}]}
    result = _run(ProgressReadTool(CONTEXT, _access(returns=progress)))
    assert json.loads(result.content) == progress

    plan = {"steps": [{"kind": "lesson", "lesson_id": "lesson-1", "title": "Lesson"}]}
    result = _run(PlanTodayTool(CONTEXT, _access(returns=plan)))
    assert json.loads(result.content) == plan


def test_progress_read_names_no_other_enrollment():
    # The tool passes only its own argument and the thread's enrollment to the service, and the
    # service resolves it under the task's actor; nothing else can be selected from arguments.
    calls = []
    _run(ProgressReadTool(CONTEXT, _access(returns={"enrollments": []}, calls=calls)))
    assert calls == [("read_progress", {"enrollment_id": "enrollment-1"})]


def test_progress_read_hides_a_not_found_as_a_refusal():
    result = _run(ProgressReadTool(CONTEXT, _access(error=PlatformError("not_found"))))
    assert result.success is False
    assert "not available to this learner" in result.content


def test_practice_next_uses_the_thread_enrollment_and_is_read_only():
    calls = []
    result = _run(
        PracticeNextTool(
            CONTEXT, _access(returns={"kind": "review", "lesson_id": "lesson-1"}, calls=calls)
        )
    )
    assert result.success is True
    assert calls == [("next_practice", {"enrollment_id": "enrollment-1"})]


def test_practice_next_without_an_enrollment_refuses_without_calling_the_service():
    calls = []
    result = _run(PracticeNextTool({}, _access(returns={}, calls=calls)), enrollment_id="")
    assert result.success is False
    assert calls == []


def test_progress_mark_requires_block_ids_and_marks_only_after_them():
    calls = []
    tool = ProgressMarkTool(
        CONTEXT, _access(returns={"enrollment_id": "enrollment-1"}, calls=calls)
    )
    assert _run(tool, block_ids=[]).success is False
    assert _run(tool, block_ids="block-1").success is False
    assert calls == []
    result = _run(tool, block_ids=["block-1"])
    assert result.success is True
    assert calls == [
        (
            "mark_step",
            {
                "enrollment_id": "enrollment-1",
                "lesson_id": "lesson-1",
                "block_ids": ["block-1"],
                "resume_block_id": None,
            },
        )
    ]


def test_progress_mark_explains_a_conflict_without_writing():
    result = _run(
        ProgressMarkTool(CONTEXT, _access(error=PlatformError("conflict"))),
        block_ids=["block-1"],
    )
    assert result.success is False
    assert "needs a correct answer first" in result.content


@pytest.mark.parametrize(
    "tool",
    [
        ProgressReadTool(CONTEXT),
        PlanTodayTool(CONTEXT),
        QuizCheckTool(CONTEXT),
        PracticeNextTool(CONTEXT),
        ProgressMarkTool(CONTEXT),
    ],
)
def test_every_learner_tool_is_unavailable_without_the_injected_access(tool):
    kwargs = {"block_id": "block-1", "response": {"value": True}, "block_ids": ["block-1"]}
    result = _run(tool, **kwargs)
    assert result.success is False
    assert result.content


def test_learner_tool_names_match_the_built_tools():
    from mytutoros.platform.agent.tools import build_agent_tools
    from mytutoros.platform.agent.tools.learner import LEARNER_TOOL_NAMES

    built = {tool.name for tool in build_agent_tools("learner_chat", context=CONTEXT)}
    # The three read/grade tools and the card pair. The manual list beside it is no longer the
    # guard against a grant with no factory: test_tool_allowlist_parity.py asserts that against
    # PLATFORM_TOOL_ALLOWLIST itself, which is where quiz.present/quiz.grade were being dropped.
    assert LEARNER_TOOL_NAMES & built == {
        "quiz.check",
        "quiz.present",
        "quiz.grade",
        "practice.next",
        "progress.mark",
    }
