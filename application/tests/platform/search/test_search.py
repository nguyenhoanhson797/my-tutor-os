"""Search returns only what the caller may read: enrolled or shared courses, approved listings."""

from uuid import UUID

import pytest

from mytutoros.platform.catalog import service as catalog
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.notifications.models import Notification
from mytutoros.platform.search import service as search


def test_search_returns_only_courses_and_lessons_the_caller_can_read(learner_db):
    session, actor, outsider, *_rest = learner_db
    found = search.search(session, actor, "lesson")
    assert [row["title"] for row in found["lessons"]] == ["Lesson"]
    assert found["lessons"][0]["module_title"] == "Module"
    assert [row["title"] for row in search.search(session, actor, "course")["courses"]] == [
        "Course"
    ]

    # The outsider has no enrollment or grant, so the course and its lesson stay hidden.
    hidden = search.search(session, outsider, "course")
    assert hidden["courses"] == [] and hidden["lessons"] == []


def test_catalog_results_are_approved_listings_only(learner_db):
    session, actor, outsider, enrollment, *_rest = learner_db
    session.get(User, actor.user_id).email_verified = True
    Notification.__table__.create(session.connection(), checkfirst=True)
    release_id = session.get(Enrollment, enrollment).release_id
    listing = catalog.submit_listing(session, actor, release_id, "technical", "en")
    assert listing["state"] == "approved"
    assert [row["id"] for row in search.search(session, outsider, "course")["catalog"]] == [
        listing["id"]
    ]

    # A removed listing leaves search at once.
    session.get(CatalogListing, UUID(listing["id"])).state = "removed"
    session.flush()
    assert search.search(session, outsider, "course")["catalog"] == []


def test_blank_or_oversized_queries_are_rejected(learner_db):
    session, actor, *_rest = learner_db
    with pytest.raises(PlatformError) as error:
        search.search(session, actor, "   ")
    assert error.value.code == "validation_error"
    with pytest.raises(PlatformError):
        search.search(session, actor, "x" * 201)
