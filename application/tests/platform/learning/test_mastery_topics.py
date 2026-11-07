from mytutoros.platform.learning import service as learning
from mytutoros.platform.mastery import service as mastery


def test_topics_are_new_until_a_graded_attempt_exists(learner_db):
    session, actor, outsider, enrollment, lesson, *_rest = learner_db
    learning.get_lesson(session, actor, enrollment, lesson)
    assert mastery.topics(session, actor) == [{"topic": "Module", "level": "new", "score": None}]
    assert mastery.topics(session, outsider) == []


def test_topic_level_follows_graded_attempt_scores(learner_db):
    session, actor, _, enrollment, lesson, block, _ = learner_db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": True}, "a1")
    assert mastery.topics(session, actor) == [{"topic": "Module", "level": "strong", "score": 1.0}]
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": False}, "a2")
    assert mastery.topics(session, actor) == [
        {"topic": "Module", "level": "developing", "score": 0.5}
    ]
