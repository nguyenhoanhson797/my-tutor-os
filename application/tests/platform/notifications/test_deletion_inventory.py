from mytutoros.platform.operations.inventory import DIRECT


def test_learner_activity_and_notifications_are_deleted_with_the_subject():
    # Neither table has a foreign key to users, so the explicit inventory must name them.
    assert DIRECT["platform_learning_activity"] == "learner_id"
    assert DIRECT["platform_notifications"] == "user_id"
