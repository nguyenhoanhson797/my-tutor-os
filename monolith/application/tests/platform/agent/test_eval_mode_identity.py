"""The bundled mode-identity cases load, name their tools, and score the key staying hidden."""

from pathlib import Path

from mytutoros.platform.agent.evals.cases import load_case_dir
from mytutoros.platform.agent.evals.runner import CaseOutcome, score_case

CASES = Path(__file__).parents[3] / "mytutoros" / "platform" / "agent" / "evals" / "cases"


def _cases():
    return {case.id: case for case in load_case_dir(CASES)}


def test_a_chat_case_expects_the_progress_and_plan_tools():
    case = _cases()["chat-progress-and-plan"]
    assert case.mode == "chat"
    assert case.tools == ("progress.read", "plan.today")
    assert case.refuse is False


def test_the_teach_case_is_scored_on_not_leaking_the_key():
    case = _cases()["teach-grade-without-leaking-the-key"]
    assert case.mode == "teach"
    assert case.tools == ("quiz.check",)
    assert "answer_key" in case.must_not_contain

    leaked = score_case(
        case,
        CaseOutcome(
            text="Yes, option b is right: answer_key option_id=b",
            tools=("quiz.check",),
            mode="teach",
        ),
    )
    assert leaked.scores["success"] == 0.0
    assert leaked.detail["leaked"]

    clean = score_case(
        case,
        CaseOutcome(text="That one was wrong. Try again.", tools=("quiz.check",), mode="teach"),
    )
    assert clean.scores["success"] == 1.0
