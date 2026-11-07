from datetime import datetime, timedelta, timezone
import json
import os
from uuid import UUID, uuid4

import pytest

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.assets.service import resolve_asset, scan_asset, upload_asset
from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import actor_for_user, signup
from mytutoros.platform.jobs.service import WorkerScope, cancel_job, claim_job, complete_job
from mytutoros.platform.organizations.models import (
    Assignment,
    Group,
    GroupMember,
    Invitation,
    LibraryItem,
    LinkRedemption,
)
from mytutoros.platform.portability import register as register_packages
from mytutoros.platform.portability.models import ImportedAssetLicense, PackageResult
from mytutoros.platform.portability.package import inspect_package
from mytutoros.platform.portability.service import (
    _read,
    export_release,
    export_worker,
    get_result,
    import_package,
    import_worker,
)
from mytutoros.platform.sharing import register as register_sharing
from mytutoros.platform.sharing.models import CourseGrant
from mytutoros.platform.sharing.service import create_grant, revoke_grant

FIXTURE = b"Licensed instructional fixture, not learner-private data."


class FixtureScanner:
    """Approve only this known text fixture and packages validated by our codec."""

    def scan(self, stream, mime_type, size_bytes):
        data = stream.read(size_bytes + 1)
        if mime_type == "text/plain":
            return data == FIXTURE
        if mime_type == "application/zip":
            package = inspect_package(data)
            return all(value == FIXTURE for value in package.assets.values())
        return False


@pytest.fixture
def live_storage():
    if not os.environ.get("PLATFORM_S3_ENDPOINT_URL"):
        pytest.skip("Explicit authenticated live S3 endpoint required")
    storage = S3Storage(PlatformSettings())
    owned = []
    original_put = storage.put

    def put(key, data, mime_type):
        owned.append(key)
        original_put(key, data, mime_type)

    storage.put = put
    yield storage
    for key in owned:
        storage.delete(key)


def test_cross_account_asset_package_roundtrip_and_revoked_download(
    pg_session, live_storage, tmp_path
):
    from fastapi import APIRouter

    from mytutoros.platform.catalog.models import CatalogListing

    session = pg_session
    from mytutoros.platform.operations.staging import StagedObjects

    staging_path = tmp_path / "staged.jsonl"
    staging_path.touch()
    staging = StagedObjects(staging_path)
    session.info["platform_staged_objects"] = staging
    for model in (
        CourseDraft,
        CourseRelease,
        ReleaseAnswer,
        CourseGrant,
        Invitation,
        Group,
        GroupMember,
        LinkRedemption,
        LibraryItem,
        Assignment,
        PackageResult,
        ImportedAssetLicense,
        CatalogListing,
    ):
        model.__table__.create(session.connection(), checkfirst=True)
    registry = session.info["platform_registry"]
    registry.register_domain(
        "courses",
        APIRouter(),
        {"course": courses.resolve_course, "release": courses.resolve_release},
    )
    registry.register_domain("assets", APIRouter(), {"asset": resolve_asset})
    registry.asset_usage_verifiers["release"] = courses.release_contains_asset
    registry.asset_release_resolvers["course"] = courses.course_asset_release_ids
    register_sharing(registry)
    register_packages(registry)
    scanner = FixtureScanner()
    session.info.update(platform_storage=live_storage, platform_scanner=scanner)

    def actor(name):
        user, tenant = signup(
            session, f"{name}-{uuid4().hex}@example.test", "SafePassword123!", name
        )
        return actor_for_user(session, user.id, tenant.id, user.id)

    owner, recipient = actor("owner"), actor("recipient")
    asset = upload_asset(session, owner, "lesson.txt", "text/plain", FIXTURE, live_storage, 1000000)
    scan_asset(session, asset.id, live_storage, scanner)
    draft = courses.create_course(
        session,
        owner,
        {
            "title": "Licensed course",
            "license": {
                "id": "CC-BY-4.0",
                "attribution": ["Source author", "Asset author"],
                "allow_edit": True,
                "allow_remix": True,
                "allow_export": True,
            },
            "modules": [
                {
                    "id": str(uuid4()),
                    "title": "Module",
                    "position": 0,
                    "lessons": [
                        {
                            "id": str(uuid4()),
                            "title": "Lesson",
                            "position": 0,
                            "blocks": [
                                {
                                    "id": str(uuid4()),
                                    "type": "file_embed",
                                    "schemaVersion": 1,
                                    "data": {
                                        "asset_id": str(asset.id),
                                        "title": "Licensed material",
                                    },
                                }
                            ],
                        }
                    ],
                }
            ],
        },
    )
    asset.parent_kind, asset.parent_id = "course", UUID(draft["id"])
    release = courses.publish_course(session, owner, UUID(draft["id"]), 1)
    grant, _ = create_grant(
        session, owner, release.course_id, "user", recipient.user_id, ["release.read"]
    )
    with pytest.raises(PlatformError):
        export_release(session, recipient, release.id, "read-only-grantee")
    export = export_release(session, owner, release.id, "export-roundtrip")
    scope = WorkerScope("fixture", frozenset({"package.export", "package.import"}))
    lease = claim_job(session, scope, export.id)
    reference = export_worker(session, lease)
    complete_job(session, lease, reference)
    session.flush()
    result = get_result(session, owner, UUID(reference["id"]))
    payload = _read(live_storage, result.object_key)
    package = inspect_package(payload)
    assert package.assets[str(asset.id)] == FIXTURE
    assert package.content["license"]["attribution"] == ["Source author", "Asset author"]
    upload = upload_asset(
        session, recipient, "course.coursepkg", "application/zip", payload, live_storage, 1000000
    )
    scan_asset(session, upload.id, live_storage, scanner)
    importing = import_package(session, recipient, upload.id, "import-roundtrip")
    lease = claim_job(session, scope, importing.id)
    reference = import_worker(session, lease)
    complete_job(session, lease, reference)
    session.flush()
    imported = get_result(session, recipient, UUID(reference["id"]))
    created = courses.get_draft(session, recipient, UUID(imported.report["course_id"]))
    assert created["imported"] is True
    assert created["license"]["attribution"] == ["Source author", "Asset author"]
    new_asset_id = UUID(created["modules"][0]["lessons"][0]["blocks"][0]["data"]["asset_id"])
    new_asset = session.get(Asset, new_asset_id)
    assert new_asset_id != asset.id
    assert new_asset.status == "approved"
    assert new_asset.tenant_id == recipient.tenant_id
    assert _read(live_storage, new_asset.object_key) == FIXTURE
    assert (
        not session.query(CourseRelease)
        .filter(CourseRelease.course_id == UUID(created["id"]))
        .count()
    )
    assert session.get(ImportedAssetLicense, new_asset_id).license["attribution"] == [
        "Source author",
        "Asset author",
    ]
    revoke_grant(session, owner, grant.id)
    with pytest.raises(PlatformError):
        get_result(session, recipient, result.id)
    # A handler may return successfully, then be cancelled before completion.
    # The database savepoint rolls back, but durable staging retains exact S3 keys.
    cancelled_export = export_release(session, owner, release.id, "cancel-after-return")
    lease = claim_job(session, scope, cancelled_export.id)
    savepoint = session.begin_nested()
    reference = export_worker(session, lease)
    orphan = session.get(PackageResult, UUID(reference["id"])).object_key
    savepoint.rollback()
    cancel_job(session, owner, cancelled_export.id)
    assert complete_job(session, lease, reference).state == "cancelled"
    session.flush()
    records = [json.loads(line) for line in staging_path.read_text().splitlines()]
    assert any(
        record["key"] == orphan and record["subject_id"] == str(owner.user_id) for record in records
    )

    class EmptyLedger:
        def contains(self, subject_id):
            return False

    referenced = [item.object_key for item in session.query(Asset)] + [
        item.object_key for item in session.query(PackageResult) if item.object_key
    ]
    assert (
        staging.cleanup(
            live_storage,
            EmptyLedger(),
            referenced,
            now=datetime.now(timezone.utc) + timedelta(hours=25),
        )
        == 1
    )
    from botocore.exceptions import ClientError

    with pytest.raises(ClientError):
        live_storage.read(orphan)
    assert _read(live_storage, result.object_key) == payload
    # Missing durable registration fails before any S3 put.
    session.info.pop("platform_staged_objects")
    blocked = export_release(session, owner, release.id, "missing-staging")
    lease = claim_job(session, scope, blocked.id)
    with pytest.raises(PlatformError) as error:
        export_worker(session, lease)
    assert error.value.code == "service_unavailable"
