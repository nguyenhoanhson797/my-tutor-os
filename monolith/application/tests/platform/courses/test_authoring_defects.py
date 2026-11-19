"""Authoring defects G2 to G6: drafts save, publishing checks, and grant and MIME rules."""

from uuid import UUID, uuid4

import pytest

from mytutoros.platform.assets import service as assets
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses import service
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.courses.router import register
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, Tenant, User
from mytutoros.platform.sharing import service as sharing
from mytutoros.platform.sharing.models import CourseGrant


@pytest.fixture
def authoring_db(pg_session):
    for model in (CourseDraft, CourseRelease, ReleaseAnswer, CourseGrant, CatalogListing):
        model.__table__.create(pg_session.get_bind(), checkfirst=True)
    register(pg_session.info["platform_registry"])
    user_id, tenant_id = uuid4(), uuid4()
    pg_session.add(
        User(
            id=user_id,
            email=f"{user_id}@test.invalid",
            display_name="Fixture",
            password_hash="unused",
        )
    )
    pg_session.add(Tenant(id=tenant_id, name="Fixture", kind="personal"))
    pg_session.flush()
    pg_session.add(Membership(user_id=user_id, tenant_id=tenant_id, role="owner"))
    pg_session.flush()
    return pg_session, ActorContext(user_id, tenant_id, uuid4(), frozenset({"owner"}))


def _block(block_type, data):
    return {"id": str(uuid4()), "type": block_type, "schemaVersion": 1, "data": data}


def _course(blocks=(), lesson_prerequisites=()):
    return {
        "title": "Authoring",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Start",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid4()),
                        "title": "Lesson",
                        "position": 0,
                        "prerequisites": [str(item) for item in lesson_prerequisites],
                        "blocks": list(blocks),
                    }
                ],
            }
        ],
    }


def test_imported_course_patch_without_license_saves(authoring_db):
    tx, owner = authoring_db
    draft = service.create_course(tx, owner, _course())
    course_id = UUID(draft["id"])
    record = tx.get(CourseDraft, course_id)
    record.imported = True
    record.content = {
        **record.content,
        "license": {
            "id": "CC-BY-4.0",
            "attribution": ["Source"],
            "allow_edit": True,
            "allow_remix": True,
            "allow_export": False,
        },
    }
    tx.flush()
    saved = service.update_course(tx, owner, course_id, {"title": "Renamed"}, 1)
    assert saved["title"] == "Renamed"


def test_new_image_block_without_asset_is_draft_valid_but_blocks_publish(authoring_db):
    tx, owner = authoring_db
    image = _block("image", {"asset_id": None, "alt": ""})
    draft = service.create_course(tx, owner, _course([image]))
    course_id = UUID(draft["id"])
    report = service.validate_course(tx, owner, course_id)
    assert report["valid"] is False
    assert "asset_required" in [issue["code"] for issue in report["issues"]]
    with pytest.raises(PlatformError) as exc:
        service.publish_course(tx, owner, course_id, 1)
    assert exc.value.code == "validation_error"


def test_video_without_source_fails_validation():
    with pytest.raises(PlatformError) as empty_url:
        service._validate(_course([_block("video", {"url": "", "title": "Clip"})]))
    assert empty_url.value.code == "validation_error"
    with pytest.raises(PlatformError) as missing:
        service._validate(_course([_block("video", {"title": "Clip"})]))
    assert missing.value.code == "validation_error"


def test_public_scope_rejected(authoring_db):
    tx, owner = authoring_db
    draft = service.create_course(tx, owner, _course())
    with pytest.raises(PlatformError) as exc:
        sharing.create_grant(tx, owner, UUID(draft["id"]), "public")
    assert exc.value.code == "validation_error"


def test_webm_rejected_for_course_video():
    assert service.VIDEO_MIME_TYPES == assets.VIDEO_MIME_TYPES
    with pytest.raises(PlatformError) as exc:
        assets.validate_upload(b"\x1aE\xdf\xa3" + b"\x00" * 32, "video/webm", 1024)
    assert exc.value.code == "validation_error"


def test_prerequisite_must_reference_existing_id():
    with pytest.raises(PlatformError) as exc:
        service._validate(_course(lesson_prerequisites=[uuid4()]))
    assert exc.value.code == "validation_error"
    body = _course()
    body["modules"][0]["lessons"][0]["prerequisites"] = [body["modules"][0]["id"]]
    assert service._validate(body)["modules"]
