import pytest

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.learning.grading import grade_response, upgrade_mapping


@pytest.mark.parametrize(
    "kind,key,response,passed",
    [
        ("quiz.single_choice", {"option_id": "a"}, {"option_id": "a"}, True),
        ("quiz.single_choice", {"option_id": "a"}, {"option_id": "b"}, False),
        ("quiz.multiple_choice", {"option_ids": ["a", "b"]}, {"option_ids": ["b", "a"]}, True),
        ("quiz.multiple_choice", {"option_ids": ["a", "b"]}, {"option_ids": ["a"]}, False),
        ("quiz.true_false", {"value": False}, {"value": False}, True),
        (
            "quiz.fill_blank",
            {
                "accepted": ["HTTP protocol"],
                "case_sensitive": False,
                "trim": True,
                "collapse_whitespace": True,
            },
            {"text": "  http  PROTOCOL  "},
            True,
        ),
        (
            "quiz.fill_blank",
            {
                "accepted": ["HTTP"],
                "case_sensitive": True,
                "trim": False,
                "collapse_whitespace": False,
            },
            {"text": "http"},
            False,
        ),
    ],
)
def test_objective_grading_is_deterministic(kind, key, response, passed):
    block = {"type": kind, "data": {"answer": key, "options": [{"id": "a"}, {"id": "b"}]}}
    assert grade_response(block, response) == {
        "score": float(passed),
        "max_score": 1.0,
        "passed": passed,
    }


@pytest.mark.parametrize(
    "response", [{"value": "false"}, {"value": 0}, {"value": False, "answer": True}]
)
def test_invalid_responses_cannot_coerce_or_inject_keys(response):
    with pytest.raises(PlatformError) as exc:
        grade_response({"type": "quiz.true_false", "data": {"answer": {"value": False}}}, response)
    assert exc.value.code == "validation_error"


def test_duplicate_or_nonexistent_options_are_rejected():
    block = {
        "type": "quiz.multiple_choice",
        "data": {"answer": {"option_ids": ["a"]}, "options": [{"id": "a"}]},
    }
    for response in ({"option_ids": ["a", "a"]}, {"option_ids": ["z"]}):
        with pytest.raises(PlatformError):
            grade_response(block, response)


def test_upgrade_does_not_carry_changed_assessment_completion():
    old = {
        "id": "old",
        "type": "quiz.true_false",
        "data": {"prompt": "P", "answer": {"value": True}},
    }
    new = {**old, "id": "new", "data": {"prompt": "P", "answer": {"value": False}}}
    assert upgrade_mapping([old], [new], {"old": "new"}, ["old"])["carried_block_ids"] == []
    new["data"] = old["data"]
    assert upgrade_mapping([old], [new], {"old": "new"}, ["old"])["carried_block_ids"] == ["new"]


def test_upgrade_mapping_rejects_foreign_or_colliding_blocks():
    blocks = [
        {"id": "a", "type": "rich_text", "data": {"markdown": "A"}},
        {"id": "b", "type": "rich_text", "data": {"markdown": "A"}},
    ]
    for mapping in ({"unknown": "a"}, {"a": "missing"}, {"a": "a", "b": "a"}):
        with pytest.raises(PlatformError):
            upgrade_mapping(blocks, blocks, mapping, [])


def test_collapse_whitespace_does_not_implicitly_enable_trimming():
    block = {
        "type": "quiz.fill_blank",
        "data": {
            "answer": {
                "accepted": ["HTTP"],
                "trim": False,
                "collapse_whitespace": True,
                "case_sensitive": True,
            }
        },
    }
    assert grade_response(block, {"text": " HTTP "})["passed"] is False
