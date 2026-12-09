"""The quiz card a turn presented and the verdicts it gave, as the turn stores them.

``quiz.present`` and ``quiz.grade`` each put their payload on the turn's event log. The same
payloads are kept on the turn's own output, so the lesson thread read hands the card back without
replaying the log. The card goes on the turn that presented it; the verdicts go on the turn that
graded it::

    {
      "quiz": {                                # on the presenting turn
        "type": "quiz", "quiz_id": "...", "title": "...",
        "lesson_ref": {"enrollment_id": "...", "lesson_id": "..."},
        "questions": [{"id", "kind", "prompt", "source_block_id", "options"?}]
      },
      "quiz_results": [{...}, ...]             # on the turn that graded it
    }

Only this wire shape is kept. A card never carries an answer key, and nothing outside the shape is
copied: a payload that does not match is dropped, and a read keeps only the fields the shape names.
"""

from typing import Any

#: The key a turn stores its presented card under, and the field the thread reads return it as.
QUIZ_KEY = "quiz"
#: The key a turn stores the verdicts it gave under, and the field the thread reads return them as.
RESULTS_KEY = "quiz_results"

#: The most questions one card carries; ``quiz.present`` caps a card at this many.
MAX_QUESTIONS = 8
#: The most verdict payloads one turn stores.
MAX_QUIZ_RESULTS = 16

_KINDS = frozenset({"choice", "short"})
_VERDICTS = frozenset({"correct", "partial", "incorrect"})
_SUMMARY_KEYS = ("total", "correct", "partial", "incorrect", "score")


def _text(value: Any) -> bool:
    """A string with something in it. Identifiers and prompts go through this."""
    return isinstance(value, str) and value.strip() != ""


def _one_of(value: Any, choices: frozenset) -> bool:
    return isinstance(value, str) and value in choices


def _number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _question(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict) or not _one_of(raw.get("kind"), _KINDS):
        return None
    if not all(_text(raw.get(key)) for key in ("id", "prompt", "source_block_id")):
        return None
    question = {key: raw[key] for key in ("id", "kind", "prompt", "source_block_id")}
    if raw["kind"] == "short":
        return question
    options = raw.get("options")
    if not isinstance(options, list) or not options:
        return None
    kept = []
    for option in options:
        if (
            not isinstance(option, dict)
            or not _text(option.get("id"))
            or not isinstance(option.get("text"), str)
        ):
            return None
        kept.append({"id": option["id"], "text": option["text"]})
    return {**question, "options": kept}


def stored_quiz(payload: Any) -> dict[str, Any] | None:
    """The card in its stored form, or ``None`` when the payload is not a card of the wire shape."""
    if not isinstance(payload, dict) or payload.get("type") != "quiz":
        return None
    ref = payload.get("lesson_ref")
    questions = payload.get("questions")
    if not (
        _text(payload.get("quiz_id"))
        and isinstance(payload.get("title"), str)
        and isinstance(ref, dict)
        and _text(ref.get("enrollment_id"))
        and _text(ref.get("lesson_id"))
        and isinstance(questions, list)
        and 0 < len(questions) <= MAX_QUESTIONS
    ):
        return None
    cards = [_question(item) for item in questions]
    if any(card is None for card in cards):
        return None
    return {
        "type": "quiz",
        "quiz_id": payload["quiz_id"],
        "title": payload["title"],
        "lesson_ref": {"enrollment_id": ref["enrollment_id"], "lesson_id": ref["lesson_id"]},
        "questions": cards,
    }


def _verdict(raw: Any) -> dict[str, Any] | None:
    pointer = raw.get("pointer") if isinstance(raw, dict) else None
    if not isinstance(pointer, dict):
        return None
    if not (
        _text(raw.get("question_id"))
        and _one_of(raw.get("verdict"), _VERDICTS)
        and isinstance(raw.get("feedback"), str)
        and isinstance(raw.get("recorded"), bool)
        and _text(pointer.get("lesson_id"))
        and _text(pointer.get("block_id"))
        and isinstance(pointer.get("quote"), str)
    ):
        return None
    return {
        "question_id": raw["question_id"],
        "verdict": raw["verdict"],
        "feedback": raw["feedback"],
        "recorded": raw["recorded"],
        "pointer": {
            "lesson_id": pointer["lesson_id"],
            "block_id": pointer["block_id"],
            "quote": pointer["quote"],
        },
    }


def stored_quiz_result(payload: Any) -> dict[str, Any] | None:
    """The grade in its stored form, or ``None`` when the payload is not a grade of the wire shape."""
    if not isinstance(payload, dict) or payload.get("type") != "quiz_result":
        return None
    results = payload.get("results")
    summary = payload.get("summary")
    if not (
        _text(payload.get("quiz_id"))
        and isinstance(payload.get("title"), str)
        and isinstance(results, list)
        and isinstance(summary, dict)
        and all(_number(summary.get(key)) for key in _SUMMARY_KEYS)
    ):
        return None
    verdicts = [_verdict(item) for item in results]
    if any(verdict is None for verdict in verdicts):
        return None
    return {
        "type": "quiz_result",
        "quiz_id": payload["quiz_id"],
        "title": payload["title"],
        "results": verdicts,
        "summary": {key: summary[key] for key in _SUMMARY_KEYS},
    }


def stored_quiz_results(items: Any) -> list[dict[str, Any]]:
    """The grades a turn stored that still have the wire shape. Anything else is dropped."""
    if not isinstance(items, list):
        return []
    stored = (stored_quiz_result(item) for item in items[:MAX_QUIZ_RESULTS])
    return [result for result in stored if result is not None]


def stored_from_log(events: list[tuple[str, Any]]) -> dict[str, Any]:
    """The card and verdicts a turn's event log carries, in the shape the turn would have stored.

    A turn stored before it kept its card on its own output has the card only in its log: the
    ``quiz`` event, and one ``quiz_result`` event per grade. This folds the log the way the write
    path does while the turn runs: the last valid card stands, and verdicts are kept in order up to
    ``MAX_QUIZ_RESULTS``. A payload that is not of the wire shape is dropped, as it is on write.
    """
    card = None
    verdicts: list[dict[str, Any]] = []
    for event_type, payload in events:
        if event_type == "quiz":
            kept = stored_quiz(payload)
            if kept is not None:
                card = kept
        elif event_type == "quiz_result" and len(verdicts) < MAX_QUIZ_RESULTS:
            verdict = stored_quiz_result(payload)
            if verdict is not None:
                verdicts.append(verdict)
    stored: dict[str, Any] = {}
    if card is not None:
        stored[QUIZ_KEY] = card
    if verdicts:
        stored[RESULTS_KEY] = verdicts
    return stored


def valid_quiz(value: Any) -> bool:
    """True when a stored card is exactly what :func:`stored_quiz` keeps: no extra key, no gap."""
    return stored_quiz(value) == value


def valid_quiz_results(value: Any) -> bool:
    """True when every stored grade is exactly what :func:`stored_quiz_result` keeps, and no more."""
    return (
        isinstance(value, list)
        and 0 < len(value) <= MAX_QUIZ_RESULTS
        and stored_quiz_results(value) == value
    )


__all__ = [
    "MAX_QUESTIONS",
    "MAX_QUIZ_RESULTS",
    "QUIZ_KEY",
    "RESULTS_KEY",
    "stored_from_log",
    "stored_quiz",
    "stored_quiz_result",
    "stored_quiz_results",
    "valid_quiz",
    "valid_quiz_results",
]
