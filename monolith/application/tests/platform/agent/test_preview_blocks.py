"""The ``blocks`` preview: what an AI Assist quiz draft tells the card, never the block itself.

Offline. The proposal recorder and its preview are pure, so these cases pin the shape the web
reads and the checks that keep a malformed one out of a stored proposal. The metadata and path
previews keep their own cases in ``test_proposal_result_and_navigation``.
"""

from uuid import uuid4

from mytutoros.platform.agent.preview import MAX_BLOCKS, blocks_preview, valid_preview
from mytutoros.platform.agent.proposals import ProposalRecorder

MODULE = str(uuid4())
LESSON = str(uuid4())


def course_content():
    return {
        "title": "Angles",
        "description": "",
        "modules": [
            {
                "id": MODULE,
                "title": "Start",
                "position": 0,
                "lessons": [
                    {
                        "id": LESSON,
                        "title": "What an angle is",
                        "position": 0,
                        "blocks": [
                            {
                                "id": str(uuid4()),
                                "type": "heading",
                                "schemaVersion": 1,
                                "data": {"text": "Angles", "level": 2},
                            }
                        ],
                    }
                ],
            }
        ],
    }


def quiz_block(prompt="What is a right angle?", block_id=None):
    return {
        "id": block_id or str(uuid4()),
        "type": "quiz.single_choice",
        "schemaVersion": 1,
        "data": {
            "prompt": prompt,
            "options": [{"id": "a", "text": "90 degrees"}, {"id": "b", "text": "180 degrees"}],
            "answer": {"option_id": "a"},
            "explanation": "A right angle is 90 degrees.",
        },
    }


def add_quiz_ops(prompts=("What is a right angle?", "Which angle is acute?")):
    return [
        {"op": "add_block", "lesson_id": LESSON, "block": quiz_block(prompt), "index": index}
        for index, prompt in enumerate(prompts)
    ]


# -- the shape the card draws ------------------------------------------------------------------


def test_a_quiz_draft_lists_its_added_blocks_in_op_order():
    preview = blocks_preview(add_quiz_ops())
    assert preview == {
        "blocks": {
            "lesson_id": LESSON,
            "added": [
                {"type": "quiz.single_choice", "title": "What is a right angle?", "index": 0},
                {"type": "quiz.single_choice", "title": "Which angle is acute?", "index": 1},
            ],
            "updated": [],
            "removed": [],
        }
    }
    assert valid_preview(preview)


def test_the_summary_carries_a_title_never_the_block():
    preview = blocks_preview(add_quiz_ops())
    row = preview["blocks"]["added"][0]
    assert set(row) == {"type", "title", "index"}
    # The answer and explanation are the block's, and they stay out of the event payload.
    assert "answer" not in row and "explanation" not in row
    assert "90 degrees" not in str(preview)


def test_a_long_prompt_is_clipped_to_one_short_line():
    preview = blocks_preview(add_quiz_ops(["  What\n is  " + "an angle? " * 60]))
    title = preview["blocks"]["added"][0]["title"]
    assert len(title) <= 200
    assert "\n" not in title


def test_an_update_names_the_block_it_replaces_and_a_short_after():
    content = course_content()
    block_id = content["modules"][0]["lessons"][0]["blocks"][0]["id"]
    ops = [
        {
            "op": "update_block",
            "id": block_id,
            "block": {
                "id": block_id,
                "type": "heading",
                "schemaVersion": 1,
                "data": {"text": "What an angle is", "level": 2},
            },
        }
    ]
    preview = blocks_preview(ops, content)
    assert preview["blocks"]["updated"] == [
        {
            "block_id": block_id,
            "type": "heading",
            "before": "",
            "after": "What an angle is",
        }
    ]
    # The lesson comes from the content the ops were validated against.
    assert preview["blocks"]["lesson_id"] == LESSON
    assert valid_preview(preview)


def test_a_remove_names_the_block_and_its_lesson():
    content = course_content()
    block_id = content["modules"][0]["lessons"][0]["blocks"][0]["id"]
    preview = blocks_preview([{"op": "remove_block", "id": block_id}], content)
    assert preview["blocks"]["removed"] == [{"block_id": block_id, "type": ""}]
    assert preview["blocks"]["lesson_id"] == LESSON
    assert valid_preview(preview)


def test_an_op_that_stages_no_block_gets_no_blocks_preview():
    assert blocks_preview([{"op": "update_lesson", "id": LESSON, "patch": {"title": "x"}}]) is None
    assert blocks_preview([]) is None


def test_the_added_list_is_capped():
    preview = blocks_preview(add_quiz_ops([f"Question {n}?" for n in range(MAX_BLOCKS + 5)]))
    assert len(preview["blocks"]["added"]) == MAX_BLOCKS
    assert valid_preview(preview)


# -- what the contract accepts and refuses -----------------------------------------------------


def test_the_contract_accepts_the_blocks_preview():
    assert valid_preview(blocks_preview(add_quiz_ops()))


def test_the_contract_refuses_malformed_blocks_previews():
    lesson = {"lesson_id": LESSON}
    good_removed = {"block_id": str(uuid4()), "type": "quiz.true_false"}
    cases = [
        # No lesson to draw the change on.
        {"blocks": {**lesson, "lesson_id": "", "added": [], "updated": [], "removed": []}},
        {"blocks": {**lesson, "lesson_id": "lesson-1", "added": [], "updated": [], "removed": []}},
        # Nothing changed is not a preview.
        {"blocks": {**lesson, "added": [], "updated": [], "removed": []}},
        # A key the shape does not have.
        {"blocks": {**lesson, "added": [], "updated": [], "removed": [], "extra": []}},
        # A full block smuggled in where a summary belongs.
        {
            "blocks": {
                **lesson,
                "added": [{"type": "quiz.single_choice", "title": "t", "index": 0, "block": {}}],
                "updated": [],
                "removed": [],
            }
        },
        # A missing index.
        {
            "blocks": {
                **lesson,
                "added": [{"type": "quiz.single_choice", "title": "t"}],
                "updated": [],
                "removed": [],
            }
        },
        # A row that is not an object.
        {"blocks": {**lesson, "added": ["quiz"], "updated": [], "removed": []}},
        # An updated row without its before/after.
        {
            "blocks": {
                **lesson,
                "added": [],
                "updated": [{"block_id": str(uuid4()), "type": "heading"}],
                "removed": [],
            }
        },
        # A removed row whose id is not an id.
        {
            "blocks": {
                **lesson,
                "added": [],
                "updated": [],
                "removed": [{"block_id": "x", "type": ""}],
            }
        },
        # A list over the cap.
        {
            "blocks": {
                **lesson,
                "added": [{"type": "heading", "title": "t", "index": 0}] * (MAX_BLOCKS + 1),
                "updated": [],
                "removed": [],
            }
        },
        # The right rows under an unknown top-level key.
        {"block": {**lesson, "added": [], "updated": [], "removed": [good_removed]}},
    ]
    for case in cases:
        assert valid_preview(case) is False, case


# -- what the recorder stores ------------------------------------------------------------------


def test_a_quiz_proposal_records_the_blocks_preview():
    recorder = ProposalRecorder(
        course_id=str(uuid4()), base_revision=1, base_content=course_content()
    )
    for op in add_quiz_ops():
        recorder.propose(op)
    snapshot = recorder.snapshot(proposal_id=str(uuid4()))
    assert snapshot["preview"]["blocks"]["lesson_id"] == LESSON
    assert [row["title"] for row in snapshot["preview"]["blocks"]["added"]] == [
        "What is a right angle?",
        "Which angle is acute?",
    ]
    assert valid_preview(snapshot["preview"])


def test_a_metadata_only_proposal_still_records_fields():
    recorder = ProposalRecorder(
        course_id=str(uuid4()), base_revision=1, base_content=course_content()
    )
    recorder.propose({"op": "update_lesson", "id": LESSON, "patch": {"title": "Angles, renamed"}})
    snapshot = recorder.snapshot(proposal_id=str(uuid4()))
    assert snapshot["preview"] == {
        "fields": [
            {
                "scope": "lesson",
                "field": "title",
                "before": "What an angle is",
                "after": "Angles, renamed",
            }
        ]
    }
