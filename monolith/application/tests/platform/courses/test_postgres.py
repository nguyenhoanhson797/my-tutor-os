import importlib.util
from pathlib import Path
from uuid import UUID, uuid4

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses import service
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.courses.router import register
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.models import OutboxEvent
from mytutoros.platform.identity.models import Membership, Tenant, User
from mytutoros.platform.sharing.models import CourseGrant


@pytest.fixture
def course_db(pg_session):
    for model in (CourseDraft, CourseRelease, ReleaseAnswer, CourseGrant, CatalogListing):
        model.__table__.create(pg_session.get_bind(), checkfirst=True)
    register(pg_session.info["platform_registry"])
    actors = []
    for index in range(2):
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
        actors.append(ActorContext(user_id, tenant_id, uuid4(), frozenset({"owner"})))
    pg_session.flush()
    lesson_id, block_id = uuid4(), uuid4()
    body = {
        "title": "HTTP",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Start",
                "position": 0,
                "lessons": [
                    {
                        "id": str(lesson_id),
                        "title": "HTTP",
                        "position": 0,
                        "blocks": [
                            {
                                "id": str(block_id),
                                "type": "quiz.true_false",
                                "schemaVersion": 1,
                                "data": {
                                    "prompt": "HTTP?",
                                    "answer": {"value": True},
                                    "explanation": "secret",
                                },
                            }
                        ],
                    }
                ],
            }
        ],
    }
    return pg_session, actors, body, lesson_id, block_id


def test_postgres_revision_release_and_grant_revalidation(course_db):
    tx, (owner, reader), body, lesson_id, block_id = course_db
    draft = service.create_course(tx, owner, body)
    course_id = UUID(draft["id"])
    release = service.publish_course(tx, owner, course_id, 1)
    assert service.publish_course(tx, owner, course_id, 1).id == release.id
    before = service.get_reader_release(tx, owner, release.id)
    assert "secret" not in str(before)
    assert service.get_grading_block(tx, owner, release.id, lesson_id, block_id)["data"][
        "answer"
    ] == {"value": True}
    service.update_course(tx, owner, course_id, {"title": "Changed"}, 1)
    with pytest.raises(PlatformError) as exc:
        service.update_course(tx, owner, course_id, {"title": "Stale"}, 1)
    assert exc.value.code == "revision_conflict"
    assert service.get_reader_release(tx, owner, release.id) == before
    with pytest.raises(PlatformError):
        service.get_reader_release(tx, reader, release.id)
    previous = service._read_policy
    active = {"value": True}
    service._read_policy = lambda session, actor, ref, action: (
        active["value"] and actor.user_id == reader.user_id and ref.id == release.id
    )
    try:
        assert service.get_reader_release(tx, reader, release.id) == before
        with pytest.raises(PlatformError):
            service.get_draft(tx, reader, course_id)
        active["value"] = False
        with pytest.raises(PlatformError):
            service.get_reader_release(tx, reader, release.id)
    finally:
        service._read_policy = previous


def test_postgres_publish_and_outbox_share_rollback(course_db):
    tx, (owner, _), body, _, _ = course_db
    draft = service.create_course(tx, owner, body)
    tx.commit()
    service.publish_course(tx, owner, UUID(draft["id"]), 1)
    tx.rollback()
    assert tx.scalar(select(CourseRelease)) is None
    assert tx.scalar(select(ReleaseAnswer)) is None
    assert tx.scalar(select(OutboxEvent)) is None


def test_postgres_import_preserves_license_and_stays_private(course_db):
    tx, (owner, reader), body, _, _ = course_db
    body["license"] = {
        "id": "all-rights-reserved",
        "attribution": ["Original"],
        "allow_edit": False,
        "allow_remix": False,
    }
    draft = service.import_course(tx, owner, body)
    assert draft["license"]["attribution"] == ["Original"]
    with pytest.raises(PlatformError):
        service.update_course(tx, owner, UUID(draft["id"]), {"title": "Changed"}, 1)
    with pytest.raises(PlatformError):
        service.publish_course(tx, owner, UUID(draft["id"]), 1)
    with pytest.raises(PlatformError):
        service.get_draft(tx, reader, UUID(draft["id"]))


def test_nonowner_export_requires_explicit_license_permission(course_db):
    tx, (owner, reader), body, _, _ = course_db
    draft = service.create_course(tx, owner, body)
    release = service.publish_course(tx, owner, UUID(draft["id"]), 1)
    assert service.export_bundle(tx, owner, release.id)["license"]["id"] == "all-rights-reserved"
    previous = service._read_policy
    service._read_policy = lambda session, actor, ref, action: (
        actor.user_id == reader.user_id and ref.id == release.id
    )
    try:
        with pytest.raises(PlatformError):
            service.export_bundle(tx, reader, release.id)
    finally:
        service._read_policy = previous


def _answer_data(bundle, block_id):
    for module in bundle["modules"]:
        for lesson in module["lessons"]:
            for block in lesson["blocks"]:
                if block["id"] == str(block_id):
                    return block["data"]
    raise AssertionError("block missing from export")


def test_read_only_grantee_export_is_refused_and_owner_keeps_answer_keys(course_db):
    tx, (owner, reader), body, _, block_id = course_db
    body["license"] = {"id": "cc-by", "attribution": ["Owner"], "allow_export": True}
    draft = service.create_course(tx, owner, body)
    release = service.publish_course(tx, owner, UUID(draft["id"]), 1)
    assert _answer_data(service.export_bundle(tx, owner, release.id), block_id)["answer"] == {
        "value": True
    }
    previous = service._read_policy
    service._read_policy = lambda session, actor, ref, action: (
        actor.user_id == reader.user_id and ref.id == release.id and action == "release.read"
    )
    try:
        with pytest.raises(PlatformError):
            service.export_bundle(tx, reader, release.id)
    finally:
        service._read_policy = previous


def test_export_refuses_non_creator_when_answer_keys_exist(course_db):
    # Defense in depth: even a legacy grant that still carries release.export gets no package.
    tx, (owner, reader), body, _, _ = course_db
    body["license"] = {"id": "cc-by", "attribution": ["Owner"], "allow_export": True}
    draft = service.create_course(tx, owner, body)
    release = service.publish_course(tx, owner, UUID(draft["id"]), 1)
    previous = service._read_policy
    service._read_policy = lambda session, actor, ref, action: (
        actor.user_id == reader.user_id
        and ref.id == release.id
        and action in {"release.read", "release.export"}
    )
    try:
        with pytest.raises(PlatformError) as error:
            service.export_bundle(tx, reader, release.id)
        assert error.value.code == "forbidden"
    finally:
        service._read_policy = previous


def test_organization_admin_can_manage_org_owned_course_but_not_personal(course_db):
    tx, (owner, _), body, _, _ = course_db
    draft = service.create_course(tx, owner, body)
    admin_id = uuid4()
    tx.add(
        User(
            id=admin_id,
            email=f"{admin_id}@test.invalid",
            display_name="Admin",
            password_hash="unused",
        )
    )
    tx.flush()
    tx.add(Membership(user_id=admin_id, tenant_id=owner.tenant_id, role="admin"))
    tx.flush()
    admin = ActorContext(admin_id, owner.tenant_id, uuid4(), frozenset({"admin"}))
    with pytest.raises(PlatformError):
        service.update_course(tx, admin, UUID(draft["id"]), {"title": "Unauthorized"}, 1)
    tx.get(Tenant, owner.tenant_id).kind = "organization"
    tx.flush()
    assert (
        service.update_course(tx, admin, UUID(draft["id"]), {"title": "Org owned"}, 1)["revision"]
        == 2
    )
    assert service.publish_course(tx, admin, UUID(draft["id"]), 2).tenant_id == owner.tenant_id


def test_imported_license_cannot_escalate_or_remove_attribution(course_db):
    tx, (owner, _), body, _, _ = course_db
    body["license"] = {
        "id": "CC-BY-4.0",
        "attribution": ["Original"],
        "allow_edit": True,
        "allow_remix": True,
        "allow_export": False,
    }
    draft = service.import_course(tx, owner, body)
    assert (
        service.update_course(tx, owner, UUID(draft["id"]), {"title": "Remix"}, 1)["revision"] == 2
    )
    for license in [
        {
            "id": "CC-BY-4.0",
            "attribution": [],
            "allow_edit": True,
            "allow_remix": True,
            "allow_export": True,
        },
        None,
    ]:
        with pytest.raises(PlatformError):
            service.update_course(tx, owner, UUID(draft["id"]), {"license": license}, 2)


def test_validation_does_not_bind_assets_and_publication_binds_course(course_db):
    from mytutoros.platform.assets.models import Asset
    from mytutoros.platform.assets.service import resolve_asset

    tx, (owner, _), body, _, _ = course_db
    asset_id = uuid4()
    asset = Asset(
        id=asset_id,
        tenant_id=owner.tenant_id,
        owner_id=owner.user_id,
        object_key=f"fixture/{asset_id}",
        filename="diagram.png",
        mime_type="image/png",
        size_bytes=10,
        sha256="0" * 64,
        status="approved",
    )
    tx.add(asset)
    tx.flush()
    tx.info["platform_registry"].resource_resolvers["asset"] = resolve_asset
    body["modules"][0]["lessons"][0]["blocks"].append(
        {
            "id": str(uuid4()),
            "type": "image",
            "schemaVersion": 1,
            "data": {"asset_id": str(asset_id), "alt": "Diagram"},
        }
    )
    draft = service.create_course(tx, owner, body)
    assert service.validate_course(tx, owner, UUID(draft["id"]))["valid"]
    assert asset.parent_kind is None
    release = service.publish_course(tx, owner, UUID(draft["id"]), 1)
    assert asset.parent_kind == "course"
    assert asset.parent_id == UUID(draft["id"])
    assert service.release_contains_asset(tx, release.id, asset_id)


def test_unknown_asset_reference_produces_validation_issue(course_db):
    from mytutoros.platform.assets.service import resolve_asset

    tx, (owner, _), body, _, _ = course_db
    tx.info["platform_registry"].resource_resolvers["asset"] = resolve_asset
    body["modules"][0]["lessons"][0]["blocks"].append(
        {
            "id": str(uuid4()),
            "type": "image",
            "schemaVersion": 1,
            "data": {"asset_id": str(uuid4()), "alt": "Diagram"},
        }
    )
    draft = service.create_course(tx, owner, body)
    assert not service.validate_course(tx, owner, UUID(draft["id"]))["valid"]


@pytest.mark.parametrize("mime", ["image/gif", "image/webp"])
def test_course_images_accept_only_the_upload_validator_formats(course_db, mime):
    from mytutoros.platform.assets.models import Asset
    from mytutoros.platform.assets.service import resolve_asset

    tx, (owner, _), body, _, _ = course_db
    asset_id = uuid4()
    tx.add(
        Asset(
            id=asset_id,
            tenant_id=owner.tenant_id,
            owner_id=owner.user_id,
            object_key=f"fixture/{asset_id}",
            filename="picture",
            mime_type=mime,
            size_bytes=10,
            sha256="0" * 64,
            status="approved",
        )
    )
    tx.flush()
    tx.info["platform_registry"].resource_resolvers["asset"] = resolve_asset
    body["modules"][0]["lessons"][0]["blocks"].append(
        {
            "id": str(uuid4()),
            "type": "image",
            "schemaVersion": 1,
            "data": {"asset_id": str(asset_id), "alt": "Picture"},
        }
    )
    draft = service.create_course(tx, owner, body)
    assert not service.validate_course(tx, owner, UUID(draft["id"]))["valid"]


def test_granted_reader_asset_is_release_scoped_and_revocable(course_db):
    from mytutoros.platform.assets.models import Asset
    from mytutoros.platform.assets.service import get_asset, resolve_asset

    tx, (owner, reader), body, _, _ = course_db
    tx.info["platform_registry"].resource_resolvers["asset"] = resolve_asset
    assets = []
    for visibility in ("learner", "instructor"):
        asset_id = uuid4()
        asset = Asset(
            id=asset_id,
            tenant_id=owner.tenant_id,
            owner_id=owner.user_id,
            object_key=f"fixture/{asset_id}",
            filename="diagram.png",
            mime_type="image/png",
            size_bytes=10,
            sha256="0" * 64,
            status="approved",
        )
        tx.add(asset)
        assets.append(asset)
        body["modules"][0]["lessons"][0]["blocks"].append(
            {
                "id": str(uuid4()),
                "type": "image",
                "schemaVersion": 1,
                "visibility": visibility,
                "data": {"asset_id": str(asset_id), "alt": "Diagram"},
            }
        )
    tx.flush()
    draft = service.create_course(tx, owner, body)
    first = service.publish_course(tx, owner, UUID(draft["id"]), 1)
    service.update_course(tx, owner, UUID(draft["id"]), {"title": "Next"}, 1)
    service.publish_course(tx, owner, UUID(draft["id"]), 2)
    previous = service._read_policy
    active = {"value": True}
    service._read_policy = lambda session, actor, ref, action: (
        active["value"] and actor.user_id == reader.user_id and ref.id == first.id
    )
    try:
        assert get_asset(tx, reader, assets[0].id).id == assets[0].id
        with pytest.raises(PlatformError):
            get_asset(tx, reader, assets[1].id)
        active["value"] = False
        with pytest.raises(PlatformError):
            get_asset(tx, reader, assets[0].id)
    finally:
        service._read_policy = previous


def test_retained_instruction_only_allows_existing_enrolled_reader(course_db):
    from mytutoros.platform.identity.models import utcnow
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.operations.models import InstructionDisposition

    tx, (owner, reader), body, _, _ = course_db
    for model in (Enrollment, InstructionDisposition):
        model.__table__.create(tx.get_bind(), checkfirst=True)
    draft = service.create_course(tx, owner, body)
    release = service.publish_course(tx, owner, UUID(draft["id"]), 1)
    tx.add(
        Enrollment(
            tenant_id=reader.tenant_id,
            learner_id=reader.user_id,
            course_id=release.course_id,
            release_id=release.id,
        )
    )
    tx.add(
        InstructionDisposition(
            release_id=release.id, subject_id=owner.user_id, state="retained_instruction"
        )
    )
    tx.get(User, owner.user_id).deleted_at = utcnow()
    tx.flush()
    previous = service._read_policy
    service._read_policy = None
    try:
        assert service.get_reader_release(tx, reader, release.id)["title"] == "HTTP"
        with pytest.raises(PlatformError):
            service.export_bundle(tx, reader, release.id)
        outsider_id = uuid4()
        tx.add(
            User(
                id=outsider_id,
                email=f"{outsider_id}@test.invalid",
                display_name="Outsider",
                password_hash="unused",
            )
        )
        tx.flush()
        tx.add(Membership(user_id=outsider_id, tenant_id=reader.tenant_id, role="owner"))
        tx.flush()
        outsider = ActorContext(outsider_id, reader.tenant_id, uuid4(), frozenset({"owner"}))
        service._read_policy = lambda *args: True
        with pytest.raises(PlatformError) as error:
            service.get_reader_release(tx, outsider, release.id)
        assert error.value.code == "not_found"
    finally:
        service._read_policy = previous


def test_deleted_creator_does_not_block_organization_owner(course_db):
    from mytutoros.platform.identity.models import utcnow

    tx, (owner, reader), body, _, _ = course_db
    tx.get(Tenant, owner.tenant_id).kind = "organization"
    tx.flush()
    draft = service.create_course(tx, owner, body)
    release = service.publish_course(tx, owner, UUID(draft["id"]), 1)
    tx.add(Membership(user_id=reader.user_id, tenant_id=owner.tenant_id, role="owner"))
    tx.get(User, owner.user_id).deleted_at = utcnow()
    tx.flush()
    organization_owner = ActorContext(
        reader.user_id, owner.tenant_id, uuid4(), frozenset({"owner"})
    )
    assert service.get_reader_release(tx, organization_owner, release.id)["title"] == "HTTP"
    assert service.export_bundle(tx, organization_owner, release.id)["title"] == "HTTP"


def test_retained_instruction_denies_non_enrolled_read_and_new_enrollment_before_grants(course_db):
    from mytutoros.platform.identity.models import utcnow
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.learning.service import enroll
    from mytutoros.platform.operations.models import InstructionDisposition

    tx, (owner, outsider), body, _, _ = course_db
    for model in (Enrollment, InstructionDisposition):
        model.__table__.create(tx.get_bind(), checkfirst=True)
    draft = service.create_course(tx, owner, body)
    release = service.publish_course(tx, owner, UUID(draft["id"]), 1)
    tx.add(
        InstructionDisposition(
            release_id=release.id, subject_id=owner.user_id, state="retained_instruction"
        )
    )
    tx.get(User, owner.user_id).deleted_at = utcnow()
    tx.flush()
    previous = service._read_policy

    def unexpected_grant(*args):
        pytest.fail("Deletion lifecycle must be checked before ordinary grants")

    service._read_policy = unexpected_grant
    try:
        for operation in (
            lambda: service.get_reader_release(tx, outsider, release.id),
            lambda: enroll(tx, outsider, release.id, "new-enrollment"),
            lambda: service.export_bundle(tx, outsider, release.id),
        ):
            with pytest.raises(PlatformError) as error:
                operation()
            assert error.value.code == "not_found"
        assert tx.scalar(select(Enrollment)) is None
    finally:
        service._read_policy = previous


def test_course_migration_blocks_direct_sql_release_updates(pg_session):
    migration_path = (
        Path(__file__).resolve().parents[3] / "platform_migrations/versions/0002_courses.py"
    )
    spec = importlib.util.spec_from_file_location("course_migration", migration_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    metadata_path = (
        Path(__file__).resolve().parents[3]
        / "platform_migrations/versions/0012_authoring_metadata.py"
    )
    metadata_spec = importlib.util.spec_from_file_location(
        "authoring_metadata_migration", metadata_path
    )
    metadata_module = importlib.util.module_from_spec(metadata_spec)
    metadata_spec.loader.exec_module(metadata_module)
    # The removal columns (0030) are part of the model this test writes with, like the authoring
    # metadata in 0012: the migration under test builds the original table, and the later step
    # brings it up to the shape the ORM expects.
    removal_path = (
        Path(__file__).resolve().parents[3]
        / "platform_migrations/versions/0030_course_removal.py"
    )
    removal_spec = importlib.util.spec_from_file_location("course_removal_migration", removal_path)
    removal_module = importlib.util.module_from_spec(removal_spec)
    removal_spec.loader.exec_module(removal_module)
    context = MigrationContext.configure(pg_session.connection())
    with Operations.context(context):
        module.upgrade()
        metadata_module.upgrade()
        removal_module.upgrade()
    register(pg_session.info["platform_registry"])
    uid, tid = uuid4(), uuid4()
    pg_session.add(
        User(id=uid, email=f"{uid}@test.invalid", display_name="Fixture", password_hash="unused")
    )
    pg_session.add(Tenant(id=tid, name="Fixture", kind="personal"))
    pg_session.flush()
    pg_session.add(Membership(user_id=uid, tenant_id=tid, role="owner"))
    pg_session.flush()
    actor = ActorContext(uid, tid, uuid4(), frozenset({"owner"}))
    body = {
        "title": "HTTP",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Start",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid4()),
                        "title": "HTTP",
                        "position": 0,
                        "blocks": [
                            {
                                "id": str(uuid4()),
                                "type": "heading",
                                "schemaVersion": 1,
                                "data": {"text": "HTTP", "level": 2},
                            }
                        ],
                    }
                ],
            }
        ],
    }
    draft = service.create_course(pg_session, actor, body)
    release = service.publish_course(pg_session, actor, UUID(draft["id"]), 1)
    with pytest.raises(DBAPIError):
        with pg_session.begin_nested():
            pg_session.execute(
                text("UPDATE platform_course_releases SET content_hash = :hash WHERE id = :id"),
                {"hash": "0" * 64, "id": release.id},
            )
    with Operations.context(context):
        module.downgrade()
