from mytutoros.platform.learning import activity
from mytutoros.platform.learning import service as learning


def test_unfinished_course_recommends_its_current_lesson(learner_db):
    session, actor, outsider, _, lesson, *_rest = learner_db
    assert activity.recommendations(session, actor) == [
        {"kind": "lesson", "ref": str(lesson), "reason": "Continue Lesson"}
    ]
    assert activity.recommendations(session, outsider) == []


def test_completed_course_is_not_recommended_again(learner_db):
    session, actor, _, enrollment, lesson, block, _ = learner_db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    learning.save_progress(
        session,
        actor,
        enrollment,
        lesson,
        {"completed_block_ids": [str(block)], "resume_block_id": None, "practice_state": {}},
        "p1",
    )
    assert activity.recommendations(session, actor) == []
