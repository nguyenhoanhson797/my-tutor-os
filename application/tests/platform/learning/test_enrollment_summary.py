from mytutoros.platform.learning import service as learning


def _complete(db):
    session, actor, _, enrollment, lesson, block, _ = db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    learning.save_progress(
        session,
        actor,
        enrollment,
        lesson,
        {"completed_block_ids": [str(block)], "resume_block_id": None, "practice_state": {}},
        "p1",
    )


def test_summary_is_opt_in_and_reports_the_outline_counts(learner_db):
    session, actor, _, enrollment, *_rest = learner_db
    plain = learning.list_enrollments(session, actor)["items"][0]
    assert "counts" not in plain and "current_lesson_title" not in plain

    row = learning.list_enrollments(session, actor, summary=True)["items"][0]
    assert row["current_lesson_title"] == "Lesson"
    assert row["module_title"] == "Module"
    assert row["percent"] == 0
    assert row["last_activity_at"] is None
    assert row["counts"] == {"modules": 1, "lessons": 1, "assessments": 1}


def test_summary_tracks_progress_and_last_activity(learner_db):
    session, actor, _, enrollment, *_rest = learner_db
    _complete(learner_db)
    row = learning.list_enrollments(session, actor, summary=True)["items"][0]
    assert row["percent"] == 100
    assert row["current_lesson_title"] == "Lesson"
    assert row["last_activity_at"] is not None


def test_summary_is_empty_of_activity_for_another_learner(learner_db):
    session, _, outsider, *_rest = learner_db
    assert learning.list_enrollments(session, outsider, summary=True)["items"] == []
