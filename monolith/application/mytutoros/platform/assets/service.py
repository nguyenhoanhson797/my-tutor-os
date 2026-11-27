import hashlib
from uuid import uuid4

from sqlalchemy import func, select

from mytutoros.platform.assets.coursepkg import is_course_package
from mytutoros.platform.assets.models import Asset
from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Tenant
from mytutoros.platform.permissions import authorize

VIDEO_MIME_TYPES = frozenset({"video/mp4"})
# The public status vocabulary. Quarantine is the authoring view of "pending".
LISTABLE_STATUSES = {"quarantined": "pending", "approved": "approved"}


def validate_upload(data, mime_type, limit):
    """The upload type gate for every deployment, local or S3+ClamAV.

    ``application/zip`` is accepted only when the shared course-package helper accepts it;
    a generic ZIP is refused here, before any storage call, in every deployment. ClamAV is
    a malware policy only and never changes the type decision, so the cloud path must not
    be made more permissive again.
    """
    if not data or len(data) > limit:
        raise PlatformError("validation_error", "Invalid asset size")
    signatures = {
        "image/png": b"\x89PNG\r\n\x1a\n",
        "image/jpeg": b"\xff\xd8\xff",
        "application/pdf": b"%PDF-",
        "application/zip": b"PK\x03\x04",
    }
    if mime_type in signatures:
        if not data.startswith(signatures[mime_type]):
            raise PlatformError("validation_error", "Asset MIME mismatch")
        if mime_type == "application/zip" and not is_course_package(data):
            raise PlatformError("validation_error", "Asset MIME mismatch")
    elif mime_type in {"text/plain", "text/vtt"}:
        try:
            data.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise PlatformError("validation_error") from exc
    elif mime_type in VIDEO_MIME_TYPES:
        if data[4:8] != b"ftyp":
            raise PlatformError("validation_error", "Asset MIME mismatch")
    else:
        raise PlatformError("validation_error", "Unsupported asset MIME")


def storage_scope(tenant, actor):
    """The ownership filter for one account's assets, shared by upload, list and quota."""
    if tenant is None or tenant.kind == "personal":
        return Asset.owner_id == actor.user_id
    return Asset.owner_id.is_(None)


def stored_bytes(session, actor):
    """Bytes already held by the caller's quota scope: the user, or the workspace."""
    tenant = session.get(Tenant, actor.tenant_id)
    return (
        session.scalar(
            select(func.coalesce(func.sum(Asset.size_bytes), 0)).where(
                Asset.tenant_id == actor.tenant_id, storage_scope(tenant, actor)
            )
        )
        or 0
    )


def remaining_bytes(session, actor, quota_bytes):
    """Bytes left in the quota, or None when no quota is configured."""
    if not quota_bytes:
        return None
    return max(quota_bytes - stored_bytes(session, actor), 0)


def upload_asset(session, actor, filename, mime_type, data, storage, limit, quota_bytes=None):
    if "asset.write" not in actor.permissions:
        raise PlatformError("forbidden")
    validate_upload(data, mime_type, limit)
    remaining = remaining_bytes(session, actor, quota_bytes)
    if remaining is not None and len(data) > remaining:
        raise PlatformError("validation_error", "Storage quota exceeded")
    asset_id = uuid4()
    key = f"quarantine/{actor.tenant_id}/{asset_id}"
    staged = session.info.get("platform_staged_objects")
    if staged is None:
        raise PlatformError("service_unavailable", "Durable staged-object registry required")
    staged.register(actor.user_id, key, tenant_id=actor.tenant_id)
    tenant = session.get(Tenant, actor.tenant_id)
    asset = Asset(
        id=asset_id,
        tenant_id=actor.tenant_id,
        owner_id=actor.user_id if tenant.kind == "personal" else None,
        object_key=key,
        filename=filename.replace("\\", "/").split("/")[-1][:180],
        mime_type=mime_type,
        size_bytes=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
        status="quarantined",
    )
    storage.put(key, data, mime_type)
    session.add(asset)
    session.flush()
    return asset


def resolve_asset(session, actor, resource_id):
    asset = session.get(Asset, resource_id)
    if not asset:
        return None
    ref = ResourceRef("asset", asset.id, asset.tenant_id, asset.owner_id)
    allowed, cross = set(), set()
    if asset.tenant_id == actor.tenant_id and (asset.owner_id in {None, actor.user_id}):
        allowed = set(actor.permissions) & {"asset.read", "asset.write"}
    if asset.parent_kind and asset.parent_id:
        registry = session.info["platform_registry"]
        resolver = registry.resource_resolvers.get(asset.parent_kind)
        parent = resolver(session, actor, asset.parent_id) if resolver else None
        if parent:
            read = "release.read" if asset.parent_kind == "release" else "course.edit"
            verifier = registry.asset_usage_verifiers.get(asset.parent_kind)
            if asset.parent_kind == "release" and (
                verifier is None or not verifier(session, asset.parent_id, asset.id)
            ):
                return ResolvedResource(ref, frozenset(allowed), frozenset())
            try:
                authorize(session, actor, read, parent.resource)
                if asset.tenant_id != actor.tenant_id and asset.parent_kind == "release":
                    cross.add("asset.read")
                elif asset.tenant_id == actor.tenant_id:
                    allowed.add("asset.read")
            except PlatformError:
                pass
        usage_resolver = registry.asset_release_resolvers.get(asset.parent_kind)
        release_resolver = registry.resource_resolvers.get("release")
        verifier = registry.asset_usage_verifiers.get("release")
        if usage_resolver and release_resolver and verifier:
            for release_id in usage_resolver(session, asset.parent_id, asset.id):
                if not verifier(session, release_id, asset.id):
                    continue
                try:
                    release = release_resolver(session, actor, release_id)
                    authorize(session, actor, "release.read", release.resource)
                except PlatformError:
                    continue
                if asset.tenant_id != actor.tenant_id:
                    cross.add("asset.read")
                else:
                    allowed.add("asset.read")
                break
    return ResolvedResource(ref, frozenset(allowed), frozenset(cross))


def get_asset(session, actor, asset_id):
    asset = session.get(Asset, asset_id)
    if not asset:
        raise PlatformError("not_found")
    authorize(
        session,
        actor,
        "asset.read",
        ResourceRef("asset", asset.id, asset.tenant_id, asset.owner_id),
    )
    if asset.status != "approved":
        raise PlatformError("not_found")
    return asset


def asset_view(session, actor, asset_id):
    asset = get_asset(session, actor, asset_id)
    return {
        "id": str(asset.id),
        "url": f"/api/v1/assets/{asset.id}/content",
        "mime_type": asset.mime_type,
        "size_bytes": asset.size_bytes,
        "expires_at": None,
    }


def asset_list_view(asset):
    status = LISTABLE_STATUSES[asset.status]
    return {
        "id": str(asset.id),
        "url": f"/api/v1/assets/{asset.id}/content" if status == "approved" else None,
        "mime_type": asset.mime_type,
        "size_bytes": asset.size_bytes,
        "expires_at": None,
        "status": status,
    }


def list_assets(session, actor, course_id=None, mine=False, limit=25, cursor=None):
    """The caller's own listable assets, optionally attached to one edited course."""
    from mytutoros.platform.courses.service import _cursor, _page, authorize_course_action

    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    if course_id is None and not mine:
        raise PlatformError("validation_error", "course_id or mine is required")
    if course_id is not None:
        authorize_course_action(session, actor, course_id, "course.edit")
    # Personal tenants own assets per user. Organization tenants own them per workspace, and
    # upload_asset stores those with owner_id NULL. Both paths stay inside the caller's tenant.
    tenant = session.get(Tenant, actor.tenant_id)
    owned = storage_scope(tenant, actor)
    statement = select(Asset).where(
        Asset.tenant_id == actor.tenant_id,
        owned,
        Asset.status.in_(tuple(LISTABLE_STATUSES)),
    )
    if course_id is not None:
        statement = statement.where(Asset.parent_kind == "course", Asset.parent_id == course_id)
    after = _cursor(cursor)
    if after:
        statement = statement.where(Asset.id > after)
    records = session.scalars(statement.order_by(Asset.id).limit(limit + 1)).all()
    return _page(records, limit, asset_list_view)


def scan_asset(session, asset_id, storage, scanner):
    asset = session.scalar(select(Asset).where(Asset.id == asset_id).with_for_update())
    if not asset or asset.status != "quarantined":
        raise PlatformError("conflict")
    if scanner is None:
        raise PlatformError("service_unavailable", "Asset scanner not configured")
    body = storage.read(asset.object_key)
    try:
        approved = scanner.scan(body, asset.mime_type, asset.size_bytes)
    finally:
        body.close()
    asset.status = "approved" if approved else "rejected"
    return asset


def request_asset_scan(session, actor, asset_id, idempotency_key):
    from mytutoros.platform.jobs.service import enqueue_job

    asset = session.get(Asset, asset_id)
    if asset is None:
        raise PlatformError("not_found")
    ref = ResourceRef("asset", asset.id, asset.tenant_id, asset.owner_id)
    authorize(session, actor, "asset.write", ref)
    if session.info.get("platform_scanner") is None or session.info.get("platform_storage") is None:
        raise PlatformError("service_unavailable", "Configured storage and scanner required")
    if asset.status != "quarantined":
        raise PlatformError("conflict")
    return enqueue_job(session, actor, "asset.scan", ref, idempotency_key)


def scan_worker(session, lease):
    authorize(session, lease.actor, "asset.write", lease.resource)
    asset = scan_asset(
        session,
        lease.resource.id,
        session.info.get("platform_storage"),
        session.info.get("platform_scanner"),
    )
    return {"asset_id": str(asset.id), "status": asset.status}
