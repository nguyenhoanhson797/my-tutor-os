from uuid import uuid4

import pytest


def block(kind, data, **extra):
    return {"id": str(uuid4()), "type": kind, "schemaVersion": 1, "data": data, **extra}


def test_projection_removes_keys_and_instructor_blocks_without_mutation():
    from mytutoros.platform.content.registry import learner_projection

    original = [
        block(
            "quiz.true_false",
            {"prompt": "True?", "answer": {"value": True}, "explanation": "secret"},
        ),
        block("heading", {"text": "Private", "level": 2}, visibility="instructor"),
    ]
    result = learner_projection(original)
    assert len(result) == 1
    assert result[0]["data"] == {"prompt": "True?"}
    assert original[0]["data"]["answer"]["value"] is True


@pytest.mark.parametrize(
    "kind,data",
    [
        ("rich_text", {"markdown": "<img src=x onerror=alert(1)>"}),
        ("rich_text", {"markdown": "[x](javascript:alert(1))"}),
        (
            "diagram",
            {
                "source": "graph TD; click A href 'https://evil.test'",
                "format": "mermaid",
                "alt": "x",
            },
        ),
        ("video", {"url": "http://127.0.0.1/a", "title": "x"}),
        (
            "quiz.single_choice",
            {
                "prompt": "p",
                "options": [{"id": "a", "text": "A"}, {"id": "b", "text": "B"}],
                "answer": {"option_id": "missing"},
            },
        ),
    ],
)
def test_unsafe_or_inconsistent_blocks_are_rejected(kind, data):
    from mytutoros.platform.content.registry import validate_block

    with pytest.raises(ValueError):
        validate_block(block(kind, data))


def test_unknown_types_and_extra_keys_fail_closed():
    from mytutoros.platform.content.registry import validate_block

    with pytest.raises(ValueError):
        validate_block(block("html", {"html": "hello"}))
    with pytest.raises(ValueError):
        validate_block(block("heading", {"text": "Hi", "level": 2, "script": "bad"}))


@pytest.mark.parametrize(
    "kind,data",
    [
        ("heading", {"text": "HTTP", "level": 2}),
        ("rich_text", {"markdown": "**HTTP** is a protocol."}),
        ("callout", {"markdown": "Remember", "variant": "info"}),
        ("image", {"asset_id": str(uuid4()), "alt": "Diagram"}),
        ("file_embed", {"asset_id": str(uuid4()), "title": "Handout"}),
        ("video", {"url": "https://www.youtube-nocookie.com/embed/abc", "title": "HTTP"}),
        ("code", {"code": "GET / HTTP/1.1", "language": "http"}),
        ("diagram", {"source": "graph TD; A-->B", "format": "mermaid", "alt": "Request flow"}),
        (
            "quiz.single_choice",
            {
                "prompt": "Choose",
                "options": [{"id": "a", "text": "A"}, {"id": "b", "text": "B"}],
                "answer": {"option_id": "a"},
            },
        ),
        (
            "quiz.multiple_choice",
            {
                "prompt": "Choose",
                "options": [{"id": "a", "text": "A"}, {"id": "b", "text": "B"}],
                "answer": {"option_ids": ["a", "b"]},
                "scoring": "all_or_nothing",
            },
        ),
        ("quiz.true_false", {"prompt": "True?", "answer": {"value": True}}),
        (
            "quiz.fill_blank",
            {
                "prompt": "HTTP is ___",
                "answer": {
                    "accepted": ["protocol"],
                    "case_sensitive": False,
                    "trim": True,
                    "collapse_whitespace": True,
                },
            },
        ),
        ("flashcards", {"cards": [{"id": "a", "front": "HTTP", "back": "Protocol"}]}),
        ("reflection", {"prompt": "What changed?"}),
        ("divider", {}),
        ("quote", {"markdown": "Brevity is the soul of wit.", "attribution": "Shakespeare"}),
    ],
)
def test_each_supported_block_validates_author_payload(kind, data):
    from mytutoros.platform.content.registry import validate_block

    assert validate_block(block(kind, data))["type"] == kind
