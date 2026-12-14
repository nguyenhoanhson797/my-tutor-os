"""Course-wide retrieval: index a published release, then search it bounded and cited.

The index is written by the outbox consumer, so these tests run that consumer explicitly, the
same way the invite tests run theirs. Everything below goes through the real read policy: an
enrollment pins the release, a grant opens it, and another tenant gets nothing.
"""

import uuid

import pytest
from sqlalchemy import select

from mytutoros.platform.context import ActorContext
from mytutoros.platform.database import session_scope
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.consumers.search import process_pending_release_indexes
from mytutoros.platform.identity.models import Membership
from mytutoros.platform.operations.models import InstructionDisposition
from mytutoros.platform.search.course import (
    MAX_CHARS,
    MAX_RESULTS,
    index_missing_releases,
    readable_release_ids,
    search_course,
)
from mytutoros.platform.sharing.models import CourseGrant

pytestmark = pytest.mark.integration


def _service_session(pg_factory, app):
    """A raw session that knows the app's registry, so the read policy is the real one."""
    from contextlib import contextmanager

    @contextmanager
    def cm():
        with session_scope(pg_factory) as session:
            session.info["platform_registry"] = app.state.registry
            yield session

    return cm()


ANSWER = "forty two lanterns"
EXPLANATION = "because the tide chart says so"
SECRET_HEADING = "instructor only notes"


def _heading(text, **extra):
    return {
        "id": str(uuid.uuid4()),
        "type": "heading",
        "schemaVersion": 1,
        "data": {"text": text, "level": 2},
        **extra,
    }


def _prose(markdown):
    return {
        "id": str(uuid.uuid4()),
        "type": "rich_text",
        "schemaVersion": 1,
        "data": {"markdown": markdown},
    }


def _quiz():
    return {
        "id": str(uuid.uuid4()),
        "type": "quiz.fill_blank",
        "schemaVersion": 1,
        "data": {
            "prompt": "How many lamps line the harbour?",
            "answer": {
                "accepted": [ANSWER],
                "case_sensitive": False,
                "trim": True,
                "collapse_whitespace": True,
            },
            "explanation": EXPLANATION,
        },
    }


def _actor(pg_factory, email):
    with session_scope(pg_factory) as session:
        from mytutoros.platform.identity.models import User

        user = session.scalar(select(User).where(User.email == email))
        tenant_id = session.scalar(
            select(Membership.tenant_id).where(Membership.user_id == user.id)
        )
        return ActorContext(user.id, tenant_id, uuid.uuid4())


def _publish_and_index(learner_http, client, headers, blocks):
    course = learner_http.course(client, headers, blocks=blocks)
    release_id = learner_http.publish(client, headers, course)
    return course, release_id


def test_search_finds_a_passage_and_cites_lesson_and_block(learner_http, pg_factory):
    app = learner_http.app()
    email = learner_http.email()
    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        headers = learner_http.account(client, email)
        blocks = [
            _heading("Photosynthesis in plants"),
            _prose("Chlorophyll absorbs light inside the chloroplast."),
            _quiz(),
        ]
        course, release_id = _publish_and_index(learner_http, client, headers, blocks)

    with session_scope(pg_factory) as session:
        assert process_pending_release_indexes(session) == 1

    actor = _actor(pg_factory, email)
    with _service_session(pg_factory, app) as session:
        results = search_course(session, actor, course["id"], "chlorophyll", 5)

    assert len(results) == 1
    assert results[0]["lesson_id"] == course["lesson"]
    assert results[0]["block_id"] == blocks[1]["id"]
    assert "Chlorophyll" in results[0]["snippet"]
    assert results[0]["score"] > 0


def test_answer_explanation_and_instructor_blocks_never_reach_the_index(learner_http, pg_factory):
    app = learner_http.app()
    email = learner_http.email()
    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        headers = learner_http.account(client, email)
        blocks = [
            _heading("Harbour lights"),
            _quiz(),
            _heading(SECRET_HEADING, visibility="instructor"),
        ]
        course, _release_id = _publish_and_index(learner_http, client, headers, blocks)

    with session_scope(pg_factory) as session:
        process_pending_release_indexes(session)

    actor = _actor(pg_factory, email)
    with _service_session(pg_factory, app) as session:
        for query in (ANSWER, EXPLANATION, SECRET_HEADING):
            assert search_course(session, actor, course["id"], query, 5) == []


def test_another_tenant_cannot_search_the_course(learner_http, pg_factory):
    app = learner_http.app()
    owner_email, other_email = learner_http.email(), learner_http.email()
    from fastapi.testclient import TestClient

    with TestClient(app) as owner_client, TestClient(app) as other_client:
        owner = learner_http.account(owner_client, owner_email)
        learner_http.account(other_client, other_email)
        course, _release_id = _publish_and_index(
            learner_http, owner_client, owner, [_heading("Algebra"), _prose("Quadratics expand.")]
        )

    with session_scope(pg_factory) as session:
        process_pending_release_indexes(session)

    outsider = _actor(pg_factory, other_email)
    with _service_session(pg_factory, app) as session:
        with pytest.raises(PlatformError):
            search_course(session, outsider, course["id"], "quadratics", 5)


def test_a_grant_opens_the_release_to_search(learner_http, pg_factory):
    app = learner_http.app()
    owner_email, reader_email = learner_http.email(), learner_http.email()
    from fastapi.testclient import TestClient

    with TestClient(app) as owner_client, TestClient(app) as reader_client:
        owner = learner_http.account(owner_client, owner_email)
        learner_http.account(reader_client, reader_email)
        course, release_id = _publish_and_index(
            learner_http, owner_client, owner, [_prose("Vectors have magnitude and direction.")]
        )

    with session_scope(pg_factory) as session:
        process_pending_release_indexes(session)

    reader = _actor(pg_factory, reader_email)
    with _service_session(pg_factory, app) as session:
        with pytest.raises(PlatformError):
            search_course(session, reader, course["id"], "magnitude", 5)

    with session_scope(pg_factory) as session:
        from mytutoros.platform.courses.models import CourseDraft

        draft = session.get(CourseDraft, uuid.UUID(str(course["id"])))
        session.add(
            CourseGrant(
                course_id=draft.id,
                source_tenant_id=draft.tenant_id,
                created_by=draft.owner_id,
                scope="user",
                target_id=reader.user_id,
                actions=["course.read", "release.read"],
            )
        )

    with _service_session(pg_factory, app) as session:
        results = search_course(session, reader, course["id"], "magnitude", 5)
    assert len(results) == 1


def test_an_unindexed_course_says_not_indexed_instead_of_no_match(learner_http, pg_factory):
    app = learner_http.app()
    email = learner_http.email()
    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        headers = learner_http.account(client, email)
        course, _release_id = _publish_and_index(
            learner_http, client, headers, [_prose("Chlorophyll absorbs light.")]
        )

    # The consumer has not run: the course exists and is readable, but the index is empty.
    actor = _actor(pg_factory, email)
    with _service_session(pg_factory, app) as session:
        with pytest.raises(PlatformError) as error:
            search_course(session, actor, course["id"], "chlorophyll", 5)
    assert error.value.code == "not_indexed"


def test_backfill_indexes_a_release_whose_event_is_gone(learner_http, pg_factory):
    app = learner_http.app()
    email = learner_http.email()
    from fastapi.testclient import TestClient

    with TestClient(app) as client:
        headers = learner_http.account(client, email)
        course, _release_id = _publish_and_index(
            learner_http, client, headers, [_prose("Chlorophyll absorbs light.")]
        )

    from sqlalchemy import delete

    from mytutoros.platform.events.models import OutboxEvent

    with session_scope(pg_factory) as session:
        session.execute(
            delete(OutboxEvent).where(OutboxEvent.event_type == "course.release_published.v1")
        )
    with session_scope(pg_factory) as session:
        assert process_pending_release_indexes(session) == 0
    with session_scope(pg_factory) as session:
        assert index_missing_releases(session) == 1

    actor = _actor(pg_factory, email)
    with _service_session(pg_factory, app) as session:
        assert search_course(session, actor, course["id"], "chlorophyll", 5)


def test_enrolled_pin_is_refused_after_owner_suppression(learner_http, pg_factory):
    app = learner_http.app()
    owner_email, learner_email = learner_http.email(), learner_http.email()
    from fastapi.testclient import TestClient

    from mytutoros.platform.identity.models import User

    with TestClient(app) as owner_client, TestClient(app) as learner_client:
        owner = learner_http.account(owner_client, owner_email)
        learner_http.account(learner_client, learner_email)
        course, release_id = _publish_and_index(
            learner_http,
            owner_client,
            owner,
            [_prose("Suppressed chlorophyll passage.")],
        )
        with session_scope(pg_factory) as session:
            from mytutoros.platform.learning.models import Enrollment

            owner_user = session.scalar(select(User).where(User.email == owner_email))
            learner_user = session.scalar(select(User).where(User.email == learner_email))
            learner_tenant = session.scalar(
                select(Membership.tenant_id).where(Membership.user_id == learner_user.id)
            )
            session.add(
                Enrollment(
                    tenant_id=learner_tenant,
                    learner_id=learner_user.id,
                    course_id=uuid.UUID(str(course["id"])),
                    release_id=uuid.UUID(str(release_id)),
                )
            )
            session.commit()

    with session_scope(pg_factory) as session:
        process_pending_release_indexes(session)

    actor = _actor(pg_factory, learner_email)
    with _service_session(pg_factory, app) as session:
        owner_id = session.scalar(select(User.id).where(User.email == owner_email))
        session.add(
            InstructionDisposition(release_id=uuid.UUID(str(release_id)), subject_id=owner_id)
        )
        session.flush()
        session.info["deletion_ledger"] = _SuppressingLedger(owner_id)
        with pytest.raises(PlatformError) as error:
            readable_release_ids(session, actor, course["id"])
    assert error.value.code == "not_found"


class _SuppressingLedger:
    def __init__(self, suppressed_id):
        self._suppressed_id = suppressed_id

    def contains(self, user_id):
        return user_id == self._suppressed_id


def test_results_are_bounded_in_count_and_characters(learner_http, pg_factory):
    app = learner_http.app()
    email = learner_http.email()
    from fastapi.testclient import TestClient

    long_text = ("algebra " * 60).strip()
    with TestClient(app) as client:
        headers = learner_http.account(client, email)
        blocks = [_prose(f"{long_text} {index}") for index in range(12)]
        course, _release_id = _publish_and_index(learner_http, client, headers, blocks)

    with session_scope(pg_factory) as session:
        process_pending_release_indexes(session)

    actor = _actor(pg_factory, email)
    with _service_session(pg_factory, app) as session:
        results = search_course(session, actor, course["id"], "algebra", 50)

    assert 0 < len(results) <= MAX_RESULTS
    assert sum(len(item["snippet"]) for item in results) <= MAX_CHARS
