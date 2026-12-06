"""A quiz card and its verdicts as a turn stores them, and as the lesson thread read hands them back.

The card is the ``quiz.present`` payload and the verdicts are the ``quiz.grade`` payload; neither
carries an answer key. These pin the stored shape: what the write path admits, what the read
returns, and that nothing outside the wire shape reaches a client.
"""

import copy

import pytest

from mytutoros.platform.agent.conversations import _turn_extras
from mytutoros.platform.agent.policy import validate_output
from mytutoros.platform.agent.quiz_turns import stored_quiz, stored_quiz_result
from mytutoros.platform.errors import PlatformError

ENROLLMENT = "5f0c6a3e-1b7d-4c1e-9a55-2d8f0e7b6a10"
LESSON = "0c9e1a4b-7d2f-4e3a-8b6c-3f5a2d1e9c77"
BLOCK = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d"

CARD = {
    "type": "quiz",
    "quiz_id": "quiz-1",
    "title": "Quick check: Angles",
    "lesson_ref": {"enrollment_id": ENROLLMENT, "lesson_id": LESSON},
    "questions": [
        {
            "id": "qa",
            "kind": "choice",
            "prompt": "Which pair is complementary?",
            "options": [{"id": "o1", "text": "45 and 45"}, {"id": "o2", "text": "60 and 120"}],
            "source_block_id": BLOCK,
        },
        {
            "id": "qb",
            "kind": "short",
            "prompt": "What do supplementary angles add to?",
            "source_block_id": BLOCK,
        },
    ],
}

RESULT = {
    "type": "quiz_result",
    "quiz_id": "quiz-1",
    "title": "Quick check: Angles",
    "results": [
        {
            "question_id": "qa",
            "verdict": "correct",
            "feedback": "Complementary pairs total 90.",
            "recorded": True,
            "pointer": {"lesson_id": LESSON, "block_id": BLOCK, "quote": "Two angles add to 90."},
        }
    ],
    "summary": {"total": 1, "correct": 1, "partial": 0, "incorrect": 0, "score": 1.0},
}


def _with_answer_keys(card):
    """The card with an answer key tucked into a question and into an option."""
    smuggled = copy.deepcopy(card)
    smuggled["questions"][0]["answer_key"] = {"choice_id": "o1"}
    smuggled["questions"][0]["options"][0]["correct"] = True
    return smuggled


def test_a_card_keeps_only_the_wire_shape_and_drops_an_answer_key():
    kept = stored_quiz(_with_answer_keys(CARD))
    assert kept == CARD
    assert "answer_key" not in kept["questions"][0]
    assert "correct" not in kept["questions"][0]["options"][0]


def test_a_payload_outside_the_wire_shape_is_not_stored():
    assert stored_quiz({key: value for key, value in CARD.items() if key != "lesson_ref"}) is None
    blank_question_id = {**CARD, "questions": [{**CARD["questions"][1], "id": " "}]}
    assert stored_quiz(blank_question_id) is None
    option_without_id = {
        **CARD,
        "questions": [{**CARD["questions"][0], "options": [{"text": "45"}]}],
    }
    assert stored_quiz(option_without_id) is None
    assert stored_quiz({**CARD, "type": "quiz_result"}) is None
    assert stored_quiz_result({**RESULT, "results": [{"question_id": "qa"}]}) is None


def test_the_write_path_admits_the_quiz_keys_only_on_the_chats_that_hold_the_quiz_tools():
    # A card alone is the turn's content, as an ask_user card is.
    assert validate_output("learner_chat", {"text": "", "quiz": CARD})["quiz"] == CARD
    stored = validate_output("home_chat", {"text": "Checked.", "quiz_results": [RESULT]})
    assert stored["quiz_results"] == [RESULT]
    for task_type in ("builder_chat", "recommend"):
        with pytest.raises(PlatformError):
            validate_output(task_type, {"text": "Here.", "quiz": CARD})
    with pytest.raises(PlatformError):
        validate_output("learner_chat", {"text": "Here.", "quiz": _with_answer_keys(CARD)})
    # Without a card or a verdict, a turn with no text is still refused.
    with pytest.raises(PlatformError):
        validate_output("learner_chat", {"text": ""})


def test_the_thread_read_hands_back_the_stored_shape_and_nothing_else():
    # A row whose card carries an answer key returns the card without it; a verdict that does not
    # hold its shape is left out, and the card alone is what comes back.
    malformed = {"type": "quiz_result"}
    smuggled = {"text": "Here.", "quiz": _with_answer_keys(CARD), "quiz_results": [malformed]}
    assert _turn_extras(smuggled) == {"quiz": CARD}
    assert _turn_extras({"text": "Checked.", "quiz": CARD, "quiz_results": [RESULT]}) == {
        "quiz": CARD,
        "quiz_results": [RESULT],
    }
    assert _turn_extras({"text": "Plain."}) == {}
