"""GET /api/v1/courses/accessible lists only courses the viewer can access."""

from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer, utcnow
from mytutoros.platform.identity.service import create_session, signup
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.sharing.models import CourseGrant

pytestmark = pytest.mark.integration

PASSWORD = "a valid long password"
ENDPOINT = "/api/v1/courses/accessible"


@pytest.fixture
def app(pg_factory, tmp_path):
    with pg_factory() as session:
        for model in (CourseDraft, CourseRelease, ReleaseAnswer, CourseGrant, Enrollment):
            model.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    return create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
    )


def _person(session, name, verified=True):
    user, tenant = signup(session, f"{name}@example.test", PASSWORD, name)
    user.email_verified = verified
    _, token = create_session(session, user, tenant)
    return user, tenant, token


def _course(session, owner, tenant, title, modules=2, release=True):
    course = CourseDraft(
        id=uuid4(),
        tenant_id=tenant.id,
        owner_id=owner.id,
        revision=1,
        title=title,
        description="",
        content={"modules": [{"id": str(uuid4()), "title": "M", "lessons": []}] * modules},
    )
    session.add(course)
    session.flush()
    published = None
    if release:
        published = CourseRelease(
            id=uuid4(),
            course_id=course.id,
            tenant_id=tenant.id,
            owner_id=owner.id,
            release_number=1,
            draft_revision=1,
            content_hash="a" * 64,
            snapshot={"modules": [{"id": str(uuid4()), "title": "M", "lessons": []}] * modules},
            published_at=utcnow(),
        )
        session.add(published)
        session.flush()
    return course, published


def _grant(session, course, owner, scope, target=None):
    session.add(
        CourseGrant(
            id=uuid4(),
            course_id=course.id,
            source_tenant_id=course.tenant_id,
            created_by=owner.id,
            scope=scope,
            target_id=target,
            token_digest=None,
            actions=["course.read"],
            expires_at=None,
            revoked_at=None,
        )
    )


def _client(app, token=None):
    client = TestClient(app)
    if token:
        client.cookies.set("mt_session", token)
    return client


def test_viewer_sees_course_shared_to_them(app, pg_factory):
    with pg_factory() as session:
        owner, owner_tenant, _ = _person(session, "owner-share")
        viewer, _, token = _person(session, "viewer-share")
        course, published = _course(session, owner, owner_tenant, "Shared Algebra", modules=3)
        _grant(session, course, owner, "user", viewer.id)
        course_id, release_id = str(course.id), str(published.id)
        session.commit()
    with _client(app, token) as client:
        response = client.get(ENDPOINT)
    assert response.status_code == 200, response.text
    assert response.json()["items"] == [
        {
            "id": course_id,
            "title": "Shared Algebra",
            "creator_display_name": "owner-share",
            "module_count": 3,
            "enrolled": False,
            "grant_source": "shared",
            "release_id": release_id,
        }
    ]


def test_shared_course_returns_the_latest_published_release_of_its_own_tenant(app, pg_factory):
    with pg_factory() as session:
        owner, owner_tenant, _ = _person(session, "owner-latest")
        viewer, _, token = _person(session, "viewer-latest")
        other, other_tenant, _ = _person(session, "other-latest")
        course, first = _course(session, owner, owner_tenant, "Versioned")
        _grant(session, course, owner, "user", viewer.id)
        latest = CourseRelease(
            id=uuid4(),
            course_id=course.id,
            tenant_id=owner_tenant.id,
            owner_id=owner.id,
            release_number=2,
            draft_revision=2,
            content_hash="b" * 64,
            snapshot={"modules": []},
            published_at=utcnow(),
        )
        foreign = CourseRelease(
            id=uuid4(),
            course_id=course.id,
            tenant_id=other_tenant.id,
            owner_id=other.id,
            release_number=3,
            draft_revision=3,
            content_hash="c" * 64,
            snapshot={"modules": []},
            published_at=utcnow(),
        )
        session.add_all([latest, foreign])
        session.flush()
        expected = str(latest.id)
        session.commit()
    with _client(app, token) as client:
        item = client.get(ENDPOINT).json()["items"][0]
    assert item["release_id"] == expected


def test_shared_draft_only_course_returns_null_release_id(app, pg_factory):
    with pg_factory() as session:
        owner, owner_tenant, _ = _person(session, "owner-draft")
        viewer, _, token = _person(session, "viewer-draft")
        course, _ = _course(session, owner, owner_tenant, "Still Drafting", release=False)
        _grant(session, course, owner, "user", viewer.id)
        session.commit()
    with _client(app, token) as client:
        items = client.get(ENDPOINT).json()["items"]
    assert [(item["id"], item["release_id"]) for item in items] == [(str(course.id), None)]


def test_published_course_without_a_grant_is_not_listed(app, pg_factory):
    with pg_factory() as session:
        owner, owner_tenant, _ = _person(session, "owner-nogrant")
        _, _, viewer_token = _person(session, "viewer-nogrant")
        _course(session, owner, owner_tenant, "Published But Ungranted")
        session.commit()
    with _client(app, viewer_token) as client:
        assert client.get(ENDPOINT).json()["items"] == []


def test_viewer_does_not_see_course_shared_to_someone_else(app, pg_factory):
    with pg_factory() as session:
        owner, owner_tenant, _ = _person(session, "owner-other")
        _, _, viewer_token = _person(session, "viewer-other")
        other, _, _ = _person(session, "other-reader")
        course, _ = _course(session, owner, owner_tenant, "Private To Other")
        _grant(session, course, owner, "user", other.id)
        session.commit()
    with _client(app, viewer_token) as client:
        response = client.get(ENDPOINT)
    assert response.status_code == 200, response.text
    assert response.json()["items"] == []


def test_public_or_unlisted_course_without_viewer_grant_is_hidden(app, pg_factory):
    with pg_factory() as session:
        owner, owner_tenant, _ = _person(session, "owner-open")
        _, _, viewer_token = _person(session, "viewer-open")
        public_course, _ = _course(session, owner, owner_tenant, "Public Course")
        unlisted_course, _ = _course(session, owner, owner_tenant, "Unlisted Course")
        _grant(session, public_course, owner, "public")
        _grant(session, unlisted_course, owner, "unlisted")
        session.commit()
    with _client(app, viewer_token) as client:
        response = client.get(ENDPOINT)
    assert response.status_code == 200, response.text
    assert response.json()["items"] == []


def test_enrolled_course_is_listed_once_with_enrolled_source(app, pg_factory):
    with pg_factory() as session:
        owner, owner_tenant, _ = _person(session, "owner-enrolled")
        viewer, viewer_tenant, token = _person(session, "viewer-enrolled")
        course, release = _course(session, owner, owner_tenant, "Enrolled Physics", modules=1)
        _grant(session, course, owner, "user", viewer.id)
        session.add(
            Enrollment(
                tenant_id=viewer_tenant.id,
                learner_id=viewer.id,
                course_id=course.id,
                release_id=release.id,
                status="active",
            )
        )
        session.commit()
    with _client(app, token) as client:
        response = client.get(ENDPOINT)
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == str(course.id)
    assert items[0]["enrolled"] is True
    assert items[0]["grant_source"] == "enrolled"


def test_unauthenticated_request_is_rejected(app):
    with _client(app) as client:
        response = client.get(ENDPOINT)
    assert response.status_code == 401
    assert response.json()["code"] == "unauthenticated"


def test_unverified_viewer_gets_the_same_read_as_a_verified_viewer(app, pg_factory):
    # Reads are not behind the verification gate (only course and asset creation are),
    # so an unverified viewer still sees the courses they can access.
    with pg_factory() as session:
        owner, owner_tenant, _ = _person(session, "owner-unverified")
        viewer, _, token = _person(session, "viewer-unverified", verified=False)
        course, _ = _course(session, owner, owner_tenant, "Shared To Unverified")
        _grant(session, course, owner, "user", viewer.id)
        session.commit()
    with _client(app, token) as client:
        response = client.get(ENDPOINT)
    assert response.status_code == 200, response.text
    assert [item["id"] for item in response.json()["items"]] == [str(course.id)]
