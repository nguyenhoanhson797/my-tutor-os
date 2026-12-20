"""The chat quiz tools: the card carries no key, a foreign quiz is refused, grading is fixed.

The database path is exercised in ``test_learner_quiz_db.py``; these tests pin the tool contract:
what the model may send, what the card may contain, and the fixed words of a refusal.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json

from mytutoros.platform.agent.tools import learner_service
from mytutoros.platform.agent.tools.learner import QuizGradeTool, QuizPresentTool
from mytutoros.platform.errors import PlatformError

CARD = {
    "type": "quiz",
    "quiz_id": "quiz-1",
    "title": "Quick check: Variables",
    "lesson_ref": {"enrollment_id": "enrollment-1", "lesson_id": "lesson-1"},
    "questions": [
        {
            "id": "block-1",
            "kind": "choice",
            "prompt": "Which line assigns a value?",
            "options": [{"id": "a", "text": "x = 3"}, {"id": "b", "text": "x == 3"}],
            "source_block_id": "block-1",
        }
    ],
}
CONTEXT = {"lesson": {"id": "lesson-1"}, "progress": {"id": "enrollment-1"}}


def _run(tool, **kwargs):
    return asyncio.run(tool.execute(**kwargs))


def _serialized(result):
    return json.dumps(dataclasses.asdict(result), default=str)


def _access(returns=None, error=None, calls=None):
    def call(method, **kwargs):
        if calls is not None:
            calls.append((method, kwargs))
        if error is not None:
            raise error
        return returns

    return call


def test_present_returns_the_card_and_emits_it_once():
    events = []
    calls = []
    result = _run(
        QuizPresentTool(
            CONTEXT, _access(CARD, calls=calls), emit=lambda kind, body: events.append((kind, body))
        ),
        count=3,
    )
    assert result.success is True
    assert json.loads(result.content) == CARD
    assert events == [("quiz", CARD)]
    method, kwargs = calls[0]
    assert method == "present_quiz"
    assert kwargs["enrollment_id"] == "enrollment-1"
    assert kwargs["lesson_id"] == "lesson-1"
    assert kwargs["count"] == 3


def test_the_card_never_carries_an_answer_key():
    # The service strips keys; the tool must not add one back from the raw question.
    result = _run(QuizPresentTool(CONTEXT, _access(CARD)))
    body = json.loads(result.content)
    assert "key" not in json.dumps(body)
    assert body["questions"][0]["id"] == "block-1"


def test_a_foreign_or_unknown_quiz_is_refused_with_fixed_words():
    result = _run(
        QuizGradeTool(CONTEXT, _access(error=PlatformError("not_found"))),
        quiz_id="quiz-from-someone-else",
        answers=[{"question_id": "block-1", "choice_id": "a"}],
    )
    assert result.success is False
    assert result.content == "That is not available to this learner."
    assert "quiz-from-someone-else" not in _serialized(result)


def test_grading_returns_verdicts_and_pointers():
    graded = {
        "quiz_id": "quiz-1",
        "title": "Quick check: Variables",
        "results": [
            {
                "question_id": "block-1",
                "verdict": "correct",
                "feedback": "Correct",
                "recorded": True,
                "pointer": {"lesson_id": "lesson-1", "block_id": "block-1", "quote": "x = 3"},
            }
        ],
        "summary": {"total": 1, "correct": 1, "partial": 0, "incorrect": 0, "score": 1.0},
    }
    calls = []
    events = []
    result = _run(
        QuizGradeTool(
            CONTEXT,
            _access(graded, calls=calls),
            emit=lambda kind, body: events.append((kind, body)),
        ),
        quiz_id="quiz-1",
        answers=[{"question_id": "block-1", "choice_id": "a"}],
    )
    assert result.success is True
    assert json.loads(result.content)["summary"]["score"] == 1.0
    assert calls[0][0] == "grade_quiz"
    # The card renders its verdicts from the event, not from the model's prose.
    assert events and events[0][0] == "quiz_result"
    assert events[0][1]["type"] == "quiz_result"
    assert events[0][1]["summary"]["score"] == 1.0


def test_an_empty_submission_is_refused_before_the_service():
    calls = []
    result = _run(QuizGradeTool(CONTEXT, _access({}, calls=calls)), quiz_id="quiz-1", answers="a")
    assert result.success is False
    assert calls == []


def test_verdicts_grade_choice_by_key_and_short_by_accepted_spelling():
    choice = {"kind": "choice", "key": {"choice_id": "b"}}
    assert learner_service._verdict(choice, {"choice_id": "b"}) == "correct"
    assert learner_service._verdict(choice, {"choice_id": "a"}) == "incorrect"
    assert learner_service._verdict(choice, {}) == "incorrect"
    short = {"kind": "short", "key": {"accepted": ["Chlorophyll"]}}
    assert learner_service._verdict(short, {"text": "  chlorophyll "}) == "correct"
    assert learner_service._verdict(short, {"text": "chlorophyll molecules"}) == "partial"
    assert learner_service._verdict(short, {"text": "water"}) == "incorrect"


def test_a_passage_becomes_a_fill_in_the_blank_with_its_source():
    block = {
        "id": "block-9",
        "type": "rich_text",
        "data": {
            "markdown": (
                "Chlorophyll is the green pigment inside chloroplasts, and it absorbs red and "
                "blue light so the plant can make sugar from water and carbon dioxide."
            )
        },
    }
    question = learner_service._generated_question(block, 0)
    assert question is not None
    assert question["kind"] == "short"
    assert question["source_block_id"] == "block-9"
    assert question["block_type"] is None
    assert "____" in question["prompt"]
    assert question["key"]["accepted"]
