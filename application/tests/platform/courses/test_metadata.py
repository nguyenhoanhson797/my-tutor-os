"""Authoring metadata (Task 0.4): defaults, validation, cover assets and visibility."""

from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import select

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.courses.schemas import CourseInput
from mytutoros.platform.courses.service import build_release_snapshot
from mytutoros.platform.database import session_scope
from mytutoros.platform.identity.models import Membership
from mytutoros.platform.identity.service import signup


def _outline(**overrides):
    lesson = {
        "id": str(uuid4()),
        "title": "Intro",
        "position": 0,
        "blocks": [
            {
                "id": str(uuid4()),
                "type": "rich_text",
                "schemaVersion": 1,
                "data": {"markdown": "Learner text"},
            }
        ],
    }
    value = {
        "title": "Algebra",
        "description": "Basics",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Start",
                "position": 0,
                "lessons": [lesson],
            }
        ],
    }
    value.update(overrides)
    return value


def _tenant_of(learner_http, user_id):
    with session_scope(learner_http.pg_factory) as session:
        return session.scalar(select(Membership.tenant_id).where(Membership.user_id == user_id))


def _add_asset(
    learner_http,
    *,
    owner_id,
    tenant_id,
    status="approved",
    mime_type="image/png",
    parent_kind=None,
    parent_id=None,
):
    with session_scope(learner_http.pg_factory) as session:
        asset = Asset(
            id=uuid4(),
            tenant_id=tenant_id,
            owner_id=owner_id,
            object_key=f"test/{uuid4()}",
            filename="cover.png",
            mime_type=mime_type,
            size_bytes=16,
            sha256="a" * 64,
            status=status,
            parent_kind=parent_kind,
            parent_id=parent_id,
        )
        session.add(asset)
        session.flush()
        asset_id = asset.id
    return str(asset_id)


def test_course_metadata_defaults_and_nested_defaults():
    course = CourseInput.model_validate(_outline())
    assert course.cover_asset_id is None
    assert course.topic == ""
    assert course.level == "beginner"
    assert course.language == "en"
    assert course.visibility == "private"
    module = course.modules[0]
    lesson = module.lessons[0]
    assert module.difficulty is None
    assert lesson.difficulty is None
    assert lesson.topics == []


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("topic", "x" * 61),
        ("level", "expert"),
        ("visibility", "shared"),
        ("language", ""),
    ],
)
def test_course_metadata_rejects_out_of_range_values(field, value):
    with pytest.raises(ValidationError):
        CourseInput.model_validate(_outline(**{field: value}))


def test_lesson_difficulty_and_topics_are_validated():
    value = _outline()
    lesson = value["modules"][0]["lessons"][0]
    lesson["difficulty"] = "hard"
    with pytest.raises(ValidationError):
        CourseInput.model_validate(value)

    lesson["difficulty"] = "intermediate"
    lesson["topics"] = ["x" * 41]
    with pytest.raises(ValidationError):
        CourseInput.model_validate(value)

    lesson["topics"] = ["one", "two", "three", "four", "five", "six"]
    with pytest.raises(ValidationError):
        CourseInput.model_validate(value)

    lesson["topics"] = ["Fractions", "Decimals"]
    assert CourseInput.model_validate(value).modules[0].lessons[0].topics == [
        "Fractions",
        "Decimals",
    ]


def test_module_difficulty_is_validated():
    value = _outline()
    value["modules"][0]["difficulty"] = "intermediate"
    assert CourseInput.model_validate(value).modules[0].difficulty == "intermediate"
    value["modules"][0]["difficulty"] = "expert"
    with pytest.raises(ValidationError):
        CourseInput.model_validate(value)


def test_create_course_stores_authoring_metadata(learner_http):
    with TestClient(learner_http.app()) as client:
        email = learner_http.email()
        headers = learner_http.account(client, email)
        user_id = learner_http.user_id(email)
        tenant_id = _tenant_of(learner_http, user_id)
        cover_id = _add_asset(
            learner_http, owner_id=user_id, tenant_id=tenant_id, mime_type="image/jpeg"
        )
        value = _outline(
            cover_asset_id=cover_id,
            topic="Algebra",
            level="advanced",
            language="vi",
            visibility="unlisted",
        )
        value["modules"][0]["difficulty"] = "intermediate"
        value["modules"][0]["lessons"][0]["difficulty"] = "beginner"
        value["modules"][0]["lessons"][0]["topics"] = ["Fractions"]
        response = client.post("/api/v1/courses", json=value, headers=headers)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["cover_asset_id"] == cover_id
    assert body["topic"] == "Algebra"
    assert body["level"] == "advanced"
    assert body["language"] == "vi"
    assert body["visibility"] == "unlisted"
    assert body["modules"][0]["difficulty"] == "intermediate"
    assert body["modules"][0]["lessons"][0]["difficulty"] == "beginner"
    assert body["modules"][0]["lessons"][0]["topics"] == ["Fractions"]
    with session_scope(learner_http.pg_factory) as session:
        record = session.get(CourseDraft, UUID(body["id"]))
        assert record.visibility == "unlisted"
        assert record.level == "advanced"
        assert record.language == "vi"
        assert record.topic == "Algebra"
        assert record.cover_asset_id == UUID(cover_id)


def test_create_course_defaults_are_returned(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        response = client.post("/api/v1/courses", json=_outline(), headers=headers)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["visibility"] == "private"
    assert body["level"] == "beginner"
    assert body["language"] == "en"
    assert body["topic"] == ""
    assert "cover_asset_id" not in body
    assert "difficulty" not in body["modules"][0]
    assert body["modules"][0]["lessons"][0]["topics"] == []


def test_cover_asset_must_be_an_approved_image_in_the_same_tenant(learner_http):
    with TestClient(learner_http.app()) as client:
        email = learner_http.email()
        headers = learner_http.account(client, email)
        user_id = learner_http.user_id(email)
        tenant_id = _tenant_of(learner_http, user_id)

        pending = _add_asset(
            learner_http, owner_id=user_id, tenant_id=tenant_id, status="quarantined"
        )
        text = _add_asset(
            learner_http, owner_id=user_id, tenant_id=tenant_id, mime_type="text/plain"
        )
        with session_scope(learner_http.pg_factory) as session:
            other, other_tenant = signup(
                session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Other"
            )
            other_id, other_tenant_id = other.id, other_tenant.id
        foreign = _add_asset(learner_http, owner_id=other_id, tenant_id=other_tenant_id)

        for asset_id in (pending, text):
            response = client.post(
                "/api/v1/courses", json=_outline(cover_asset_id=asset_id), headers=headers
            )
            assert response.status_code == 422, response.text
        response = client.post(
            "/api/v1/courses", json=_outline(cover_asset_id=foreign), headers=headers
        )
        assert response.status_code == 422, response.text


def test_public_visibility_without_an_approved_listing_is_not_readable(learner_http):
    with TestClient(learner_http.app()) as client:
        owner_email = learner_http.email()
        owner_headers = learner_http.account(client, owner_email)
        owner_id = learner_http.user_id(owner_email)
        owner_tenant = _tenant_of(learner_http, owner_id)
        created = client.post(
            "/api/v1/courses",
            json=_outline(visibility="public"),
            headers=owner_headers,
        )
        assert created.status_code == 201, created.text
        course = created.json()
        assert course["visibility"] == "public"
        published = client.post(
            f"/api/v1/courses/{course['id']}/publish",
            headers={**owner_headers, "If-Match": created.headers["ETag"]},
        )
        assert published.status_code == 201, published.text
        release_id = published.json()["id"]

        learner_email = learner_http.email()
        client.cookies.clear()
        learner_headers = learner_http.account(client, learner_email)
        learner_id = learner_http.user_id(learner_email)
        with session_scope(learner_http.pg_factory) as session:
            session.add(Membership(user_id=learner_id, tenant_id=owner_tenant, role="member"))
        response = client.get(
            f"/api/v1/releases/{release_id}",
            headers={**learner_headers, "X-Tenant-ID": str(owner_tenant)},
        )
    assert response.status_code == 403, response.text
    with session_scope(learner_http.pg_factory) as session:
        assert session.get(CourseDraft, UUID(course["id"])).visibility == "public"


def test_release_snapshot_carries_authoring_metadata():
    cover_id = str(uuid4())
    lesson_id = str(uuid4())
    value = _outline(
        cover_asset_id=cover_id,
        topic="Geometry",
        level="advanced",
        language="fr",
        visibility="unlisted",
    )
    value["modules"][0]["difficulty"] = "intermediate"
    value["modules"][0]["lessons"][0]["id"] = lesson_id
    value["modules"][0]["lessons"][0]["difficulty"] = "advanced"
    value["modules"][0]["lessons"][0]["topics"] = ["Angles", "Circles"]
    snapshot, _, _ = build_release_snapshot(value)
    assert snapshot["cover_asset_id"] == cover_id
    assert snapshot["topic"] == "Geometry"
    assert snapshot["level"] == "advanced"
    assert snapshot["language"] == "fr"
    assert snapshot["visibility"] == "unlisted"
    assert snapshot["modules"][0]["difficulty"] == "intermediate"
    lesson = snapshot["modules"][0]["lessons"][0]
    assert lesson["difficulty"] == "advanced"
    assert lesson["topics"] == ["Angles", "Circles"]
