from copy import deepcopy
from functools import wraps
from uuid import UUID, uuid4

from sqlalchemy import select

from mytutoros.platform.assets.service import get_asset, scan_asset, upload_asset, validate_upload
from mytutoros.platform.context import ResourceRef
from mytutoros.platform.courses.models import CourseDraft, CourseRelease
from mytutoros.platform.courses.service import export_bundle, import_course
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.jobs.service import enqueue_job, get_job, heartbeat_job
from mytutoros.platform.permissions import authorize
from mytutoros.platform.portability.models import ImportedAssetLicense, PackageResult
from mytutoros.platform.portability.package import (
    PackageError,
    _asset_ids,
    build_package,
    inspect_package,
)


def _storage(session):
    storage = session.info.get("platform_storage")
    if storage is None:
        raise PlatformError("service_unavailable", "Package storage is not configured")
    return storage


class _StagedStorage:
    def __init__(self, session, actor):
        self.storage = _storage(session)
        self.registry = session.info.get("platform_staged_objects")
        if self.registry is None:
            raise PlatformError("service_unavailable", "Durable object staging is not configured")
        self.session, self.actor = session, actor

    def put(self, key, data, mime_type):
        self.registry.register(self.actor.user_id, key, tenant_id=self.actor.tenant_id)
        self.session.info["package_staged_keys"].append(key)
        self.storage.put(key, data, mime_type)

    def read(self, key):
        return self.storage.read(key)

    def delete(self, key):
        return self.storage.delete(key)


def _compensate_on_failure(handler):
    @wraps(handler)
    def wrapped(session, lease):
        staged = []
        session.info["package_staged_keys"] = staged
        try:
            return handler(session, lease)
        except Exception:
            storage = session.info.get("platform_storage")
            for key in reversed(staged):
                try:
                    storage.delete(key)
                except Exception:
                    # Operational quarantine inventory handles interrupted cleanup.
                    pass
            raise
        finally:
            session.info.pop("package_staged_keys", None)

    return wrapped


def _read(storage, key, limit=50_000_000):
    stream = storage.read(key)
    try:
        data = stream.read(limit + 1)
    finally:
        stream.close()
    if len(data) > limit:
        raise PlatformError("validation_error", "Package asset size limit exceeded")
    return data


def _license(value):
    return {
        "identifier": value["id"],
        "allow_export": value.get("allow_export", False),
        "allow_edit": value["allow_edit"],
        "allow_remix": value["allow_remix"],
        "attribution": deepcopy(value["attribution"]),
    }


def _original_owner(session, actor, release):
    course = session.get(CourseDraft, release.course_id)
    return (
        course is not None
        and not course.imported
        and actor.user_id == release.owner_id
        and actor.tenant_id == release.tenant_id
    )


def export_release(session, actor, release_id, idempotency_key):
    release = session.get(CourseRelease, release_id)
    if not release:
        raise PlatformError("not_found")
    content = export_bundle(session, actor, release_id)
    if not content["license"].get("allow_export", False) and not _original_owner(
        session, actor, release
    ):
        raise PlatformError("forbidden", "Course license does not permit export")
    return enqueue_job(
        session,
        actor,
        "package.export",
        ResourceRef("release", release.id, release.tenant_id, release.owner_id),
        idempotency_key,
    )


def import_package(session, actor, upload_id, idempotency_key):
    actor = actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
    if not actor.roles & {"owner", "admin", "creator"}:
        raise PlatformError("forbidden")
    asset = get_asset(session, actor, upload_id)
    if (
        asset.tenant_id != actor.tenant_id
        or asset.owner_id not in {None, actor.user_id}
        or asset.mime_type != "application/zip"
    ):
        raise PlatformError("not_found")
    return enqueue_job(
        session,
        actor,
        "package.import",
        ResourceRef("asset", asset.id, asset.tenant_id, asset.owner_id),
        idempotency_key,
    )


def _existing(session, lease):
    heartbeat_job(session, lease)
    result = session.scalar(select(PackageResult).where(PackageResult.job_id == lease.job_id))
    return {"kind": "package_result", "id": str(result.id)} if result else None


@_compensate_on_failure
def export_worker(session, lease):
    existing = _existing(session, lease)
    if existing:
        return existing
    storage = _StagedStorage(session, lease.actor)
    content = export_bundle(session, lease.actor, lease.resource.id)
    license = _license(content["license"])
    release = session.get(CourseRelease, lease.resource.id)
    original_owner = _original_owner(session, lease.actor, release)
    if not license["allow_export"] and not original_owner:
        raise PlatformError("forbidden")
    assets, metadata = {}, []
    expanded_bytes = 0
    for asset_id in _asset_ids(content):
        asset = get_asset(session, lease.actor, UUID(asset_id))
        expanded_bytes += asset.size_bytes
        if expanded_bytes > 100_000_000:
            raise PlatformError("validation_error", "Course package expansion limit exceeded")
        assets[asset_id] = _read(storage, asset.object_key)
        imported = session.get(ImportedAssetLicense, asset.id)
        if imported and not imported.license["allow_export"]:
            raise PlatformError("forbidden", "Asset license does not permit export")
        metadata.append(
            {
                "id": asset_id,
                "mime_type": asset.mime_type,
                "license": imported.license if imported else license,
            }
        )
    release = session.get(CourseRelease, lease.resource.id)
    provenance = {
        "creator": str(release.owner_id),
        "course_id": str(release.course_id),
        "release_id": str(release.id),
    }
    imported_result = session.scalar(
        select(PackageResult).where(
            PackageResult.operation == "import",
            PackageResult.report["course_id"].astext == str(release.course_id),
        )
    )
    if imported_result:
        provenance["imported_from"] = deepcopy(imported_result.report["provenance"])
    try:
        data = build_package(content, assets, license, provenance, metadata)
    except PackageError as error:
        raise PlatformError("validation_error", str(error)) from error
    heartbeat_job(session, lease)
    # Artifact retrieval independently rechecks the source grant. It is not a public asset.
    key = f"packages/{lease.actor.tenant_id}/{lease.actor.user_id}/{lease.job_id}/{lease.lease_token}.coursepkg"
    storage.put(key, data, "application/zip")
    result = PackageResult(
        job_id=lease.job_id,
        tenant_id=lease.actor.tenant_id,
        actor_id=lease.actor.user_id,
        operation="export",
        source_id=release.id,
        object_key=key,
        report={"license": license, "asset_count": len(assets), "size_bytes": len(data)},
    )
    session.add(result)
    session.flush()
    return {"kind": "package_result", "id": str(result.id)}


def _remap_content(content, asset_ids):
    value = deepcopy(content)
    mapping = {
        item["id"]: str(uuid4())
        for module in value["modules"]
        for item in [
            module,
            *module["lessons"],
            *[block for lesson in module["lessons"] for block in lesson["blocks"]],
        ]
    }
    for item in [
        value,
        *value["modules"],
        *[lesson for module in value["modules"] for lesson in module["lessons"]],
    ]:
        if "id" in item:
            item["id"] = mapping[item["id"]]
        item["prerequisites"] = [
            mapping.get(identifier, identifier) for identifier in item.get("prerequisites", [])
        ]
    for module in value["modules"]:
        for lesson in module["lessons"]:
            for block in lesson["blocks"]:
                block["id"] = mapping[block["id"]]
                for field in ("asset_id", "captions_asset_id"):
                    if block["data"].get(field):
                        block["data"][field] = asset_ids[block["data"][field]]
    return value


@_compensate_on_failure
def import_worker(session, lease):
    existing = _existing(session, lease)
    if existing:
        return existing
    actor = actor_for_user(
        session, lease.actor.user_id, lease.actor.tenant_id, lease.actor.session_id
    )
    if not actor.roles & {"owner", "admin", "creator"}:
        raise PlatformError("forbidden")
    storage = _StagedStorage(session, actor)
    upload = get_asset(session, actor, lease.resource.id)
    if (
        upload.tenant_id != actor.tenant_id
        or upload.owner_id not in {None, actor.user_id}
        or upload.mime_type != "application/zip"
    ):
        raise PlatformError("not_found")
    try:
        package = inspect_package(_read(storage, upload.object_key))
    except PackageError as error:
        raise PlatformError("validation_error", str(error)) from error
    scanner = session.info.get("platform_scanner")
    if not package.license["allow_export"] and package.provenance.get("creator") != str(
        actor.user_id
    ):
        raise PlatformError(
            "forbidden", "Restricted backup can only be restored by its source owner"
        )
    if any(
        not item["license"]["allow_export"] for item in package.asset_metadata
    ) and package.provenance.get("creator") != str(actor.user_id):
        raise PlatformError("forbidden", "Asset license does not permit redistribution")
    if package.assets and scanner is None:
        raise PlatformError("service_unavailable", "Asset scanner is required for imports")
    for metadata in package.asset_metadata:
        validate_upload(package.assets[metadata["id"]], metadata["mime_type"], 25 * 1024 * 1024)
    asset_ids, created_assets = {}, []
    for metadata in package.asset_metadata:
        heartbeat_job(session, lease)
        asset = upload_asset(
            session,
            actor,
            metadata["id"],
            metadata["mime_type"],
            package.assets[metadata["id"]],
            storage,
            25 * 1024 * 1024,
        )
        scan_asset(session, asset.id, storage, scanner)
        if asset.status != "approved":
            raise PlatformError("validation_error", "Imported asset failed its safety scan")
        session.add(
            ImportedAssetLicense(
                asset_id=asset.id, license=metadata["license"], provenance=package.provenance
            )
        )
        asset_ids[metadata["id"]] = str(asset.id)
        created_assets.append(asset)
    content = _remap_content(package.content, asset_ids)
    # The most restrictive course/asset permissions govern the imported draft.
    licenses = [package.license, *[item["license"] for item in package.asset_metadata]]
    content["license"]["allow_edit"] = content["license"]["allow_edit"] and all(
        item["allow_edit"] for item in licenses
    )
    content["license"]["allow_remix"] = content["license"]["allow_remix"] and all(
        item["allow_remix"] for item in licenses
    )
    content["license"]["allow_export"] = content["license"].get("allow_export", False) and all(
        item["allow_export"] for item in licenses
    )
    attribution = list(content["license"]["attribution"])
    for license in licenses:
        values = (
            license["attribution"]
            if isinstance(license["attribution"], list)
            else [license["attribution"]]
        )
        attribution.extend(value for value in values if value and value not in attribution)
    if len(attribution) > 100:
        raise PlatformError("validation_error", "Too many distinct attribution records")
    content["license"]["attribution"] = attribution
    heartbeat_job(session, lease)
    draft = import_course(session, actor, content)
    for asset in created_assets:
        asset.parent_kind, asset.parent_id = "course", UUID(draft["id"])
    result = PackageResult(
        job_id=lease.job_id,
        tenant_id=actor.tenant_id,
        actor_id=actor.user_id,
        operation="import",
        source_id=upload.id,
        report={
            "course_id": draft["id"],
            "private": True,
            "license": _license(content["license"]),
            "source_license": package.license,
            "provenance": package.provenance,
            "asset_count": len(created_assets),
            "unsupported_blocks": [],
        },
    )
    session.add(result)
    session.flush()
    return {"kind": "package_result", "id": str(result.id)}


def get_result(session, actor, result_id):
    result = session.get(PackageResult, result_id)
    if not result or result.tenant_id != actor.tenant_id or result.actor_id != actor.user_id:
        raise PlatformError("not_found")
    job = get_job(session, actor, result.job_id)
    if job.state != "succeeded":
        raise PlatformError("not_found")
    if result.operation == "export":
        release = session.get(CourseRelease, result.source_id)
        if not release:
            raise PlatformError("not_found")
        authorize(
            session,
            actor,
            "release.export",
            ResourceRef("release", release.id, release.tenant_id, release.owner_id),
        )
    return result
