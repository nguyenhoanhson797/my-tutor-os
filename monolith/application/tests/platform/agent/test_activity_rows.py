"""The server reducer that turns a turn's event log into its timeline rows. Pure: no database."""

from mytutoros.platform.agent.activity_rows import activity_rows


def test_a_call_and_its_result_are_one_finished_row():
    rows = activity_rows(
        [
            (
                1,
                "tool_call",
                {
                    "call_id": "c1",
                    "name": "lesson.read",
                    "label": "Reading 'Angles'",
                    "kind": "read",
                    "args": "lesson_id=l1",
                },
            ),
            (
                2,
                "tool_result",
                {"call_id": "c1", "ok": True, "summary": "6 blocks", "duration_ms": 299.6},
            ),
        ]
    )
    assert rows == [
        {
            "type": "tool",
            "key": "c1",
            "call_id": "c1",
            "name": "lesson.read",
            "label": "Reading 'Angles'",
            "kind": "read",
            "args": "lesson_id=l1",
            "status": "ok",
            "summary": "6 blocks",
            "duration_ms": 300,
        }
    ]


def test_a_result_without_its_call_is_its_own_row_and_an_empty_one_is_dropped():
    rows = activity_rows(
        [
            (
                1,
                "tool_result",
                {"call_id": "gone", "ok": False, "name": "lesson.read", "summary": "missing"},
            ),
            (2, "tool_result", {"call_id": "blank", "ok": True}),
        ]
    )
    assert [(row["key"], row["label"], row["status"]) for row in rows] == [
        ("gone", "lesson.read", "failed")
    ]


def test_reasoning_chunks_merge_and_content_or_malformed_events_make_no_row():
    rows = activity_rows(
        [
            (1, "thinking", {"text": "Check the "}),
            (2, "thinking", {"text": "  "}),
            (3, "thinking", {"text": "angles."}),
            (4, "content_delta", {"text": "Two angles"}),
            (5, "tool_call", {"label": ""}),
            (6, "status", "not an object"),
        ]
    )
    assert rows == [{"type": "thinking", "key": "thinking:1", "text": "Check the angles."}]


def test_a_course_build_keeps_one_row_that_takes_the_latest_state():
    rows = activity_rows(
        [
            (1, "status", {"code": "course_build.started", "text": "Starting"}),
            (2, "status", {"code": "course_build.lesson", "text": "Lesson 2"}),
            (3, "status", {"code": "course_build.done", "text": "Done"}),
        ]
    )
    assert rows == [
        {
            "type": "status",
            "key": "status:course_build:1",
            "code": "course_build",
            "text": "Course built",
        }
    ]
