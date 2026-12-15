import base64
from copy import deepcopy
import hashlib
import json
import re
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import func, select

from mytutoros.platform.assets.service import VIDEO_MIME_TYPES
from mytutoros.platform.content.registry import asset_references, learner_projection
from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer, utcnow
from mytutoros.platform.courses.ops import OpError, apply_ops
from mytutoros.platform.courses.schemas import CourseInput, CoursePatch
from mytutoros.platform.errors import PlatformError

_read_policy = None


def register_course_read_policy(evaluator):
    """Sharing installs one grant evaluator. It cannot grant author access."""
    global _read_policy
    if _read_policy is not None and _read_policy is not evaluator:
        raise ValueError("Course read policy already registered")
    _read_policy = evaluator


def _resolved(session, actor, record, kind):
    if record is None:
        raise PlatformError("not_found")
    ref = ResourceRef(kind, record.id, record.tenant_id, record.owner_id)
    actions = (
        {"course.read", "course.edit", "course.publish", "course.share"}
        if kind == "course"
        else {"release.read", "release.export"}
    )
    if kind == "course" and record.archived_at is not None:
        # An archived course is closed: it is gone from every list, and no door - owner, editor,
        # organization admin, grant or listing - reopens it. Learners keep their pinned releases,
        # which the release branch below answers.
        return ResolvedResource(ref, frozenset())
    if kind == "release" and _archived_course(session, record.course_id) is not None:
        # A published release of an archived course is readable only by an enrolled learner: the
        # enrollment is the copy the owner's removal promises to keep. Everything else, including
        # the creator's own view and a live grant, is closed with the course.
        readable = frozenset({"release.read"}) if _enrolled(session, actor, record) else frozenset()
        return ResolvedResource(ref, readable, readable)
    if can_manage(session, actor, record):
        return ResolvedResource(ref, frozenset(actions))
    readable = {"course.read"} if kind == "course" else {"release.read", "release.export"}
    granted = frozenset(
        action for action in readable if _read_policy and _read_policy(session, actor, ref, action)
    )
    return ResolvedResource(ref, granted, granted)


def can_manage(session, actor, record):
    """The owner of a course in their own tenant, or an organization admin of that tenant.

    One rule for every authoring door, so a new call site cannot pick a second, weaker one.
    """
    return actor.tenant_id == record.tenant_id and (
        actor.user_id == record.owner_id or _organization_admin(session, actor, record.tenant_id)
    )


def _archived_course(session, course_id):
    course = session.get(CourseDraft, course_id)
    return course if course is not None and course.archived_at is not None else None


def _enrolled(session, actor, release):
    from mytutoros.platform.learning.models import Enrollment

    return (
        session.scalar(
            select(Enrollment.id).where(
                Enrollment.tenant_id == actor.tenant_id,
                Enrollment.learner_id == actor.user_id,
                Enrollment.release_id == release.id,
            )
        )
        is not None
    )


def _organization_admin(session, actor, tenant_id):
    from mytutoros.platform.identity.models import Tenant

    tenant = session.get(Tenant, tenant_id)
    return (
        tenant is not None
        and tenant.kind == "organization"
        and actor.tenant_id == tenant_id
        and bool(actor.roles & {"owner", "admin"})
    )


def resolve_course(session, actor, resource_id):
    return _resolved(session, actor, session.get(CourseDraft, resource_id), "course")


def resolve_release(session, actor, resource_id):
    from mytutoros.platform.operations.instruction import guard_release

    record = session.get(CourseRelease, resource_id)
    if record is None:
        raise PlatformError("not_found")
    if guard_release(session, actor, record, action="release.read"):
        ref = ResourceRef("release", record.id, record.tenant_id, record.owner_id)
        read = frozenset({"release.read"})
        return ResolvedResource(ref, read, read)
    return _resolved(session, actor, record, "release")


def _authorize(session, actor, action, record, kind):
    from mytutoros.platform.permissions import authorize

    if kind == "release":
        from mytutoros.platform.operations.instruction import guard_release

        # A retained enrollment is a read exception, not a transferable grant.
        guard_release(session, actor, record, action=action)
    authorize(
        session, actor, action, ResourceRef(kind, record.id, record.tenant_id, record.owner_id)
    )


def authorize_course_action(session, actor, course_id, action):
    record = session.get(CourseDraft, course_id)
    if record is None:
        raise PlatformError("not_found")
    _authorize(session, actor, action, record, "course")
    return record


def parse_revision(value):
    if not value or not re.fullmatch(r'"[1-9][0-9]*"', value):
        raise PlatformError("validation_error", "A quoted positive If-Match revision is required")
    return int(value[1:-1])


def check_revision(current, expected):
    if not isinstance(expected, int) or isinstance(expected, bool) or expected < 1:
        raise PlatformError("validation_error")
    if current != expected:
        raise PlatformError(
            "revision_conflict",
            "Draft changed; reload before saving",
            details={"revision": current},
        )


def check_license_policy(value, action):
    if value.get("imported") and action in {"course.edit", "course.publish"}:
        license = value.get("license", {})
        if not license.get("allow_edit", False) or not license.get("allow_remix", False):
            raise PlatformError(
                "forbidden", "Imported license does not permit authoring or republication"
            )


def _validate(value):
    try:
        content = CourseInput.model_validate(value).model_dump(mode="json", exclude_none=True)
    except ValidationError as error:
        raise PlatformError("validation_error", "Course content is invalid") from error
    content["modules"].sort(key=lambda module: module["position"])
    for module in content["modules"]:
        module["lessons"].sort(key=lambda lesson: lesson["position"])
    return content


def draft_view(record):
    return {
        **deepcopy(record.content),
        "id": str(record.id),
        "tenant_id": str(record.tenant_id),
        "revision": record.revision,
        "imported": record.imported,
    }


def _cover_id(content):
    value = content.get("cover_asset_id")
    return UUID(value) if value else None


def _sync_columns(record, content):
    record.title = content["title"]
    record.description = content["description"]
    record.topic = content["topic"]
    record.level = content["level"]
    record.language = content["language"]
    record.visibility = content["visibility"]
    record.cover_asset_id = _cover_id(content)


def _cover_asset(session, actor, tenant_id, cover_asset_id, course=None, bind=False):
    """A cover is an approved PNG or JPEG from the course's own workspace."""
    if not cover_asset_id:
        return None
    from mytutoros.platform.assets.models import Asset
    from mytutoros.platform.permissions import authorize

    registry = session.info.get("platform_registry")
    resolver = registry.resource_resolvers.get("asset") if registry else None
    if resolver is None:
        raise PlatformError("validation_error", "Asset delivery is not configured")
    resolved = resolver(session, actor, cover_asset_id)
    if resolved is None:
        raise PlatformError("validation_error", "Cover asset does not exist or is inaccessible")
    try:
        authorize(session, actor, "asset.read", resolved.resource)
    except PlatformError as error:
        raise PlatformError(
            "validation_error", "Cover asset does not exist or is inaccessible"
        ) from error
    if resolved.resource.tenant_id != tenant_id:
        raise PlatformError("validation_error", "Cover asset must belong to the source workspace")
    asset = session.get(Asset, cover_asset_id)
    if asset is None or asset.status != "approved":
        raise PlatformError("validation_error", "Cover asset is not ready")
    if asset.mime_type not in {"image/png", "image/jpeg"}:
        raise PlatformError("validation_error", "Cover asset must be a PNG or JPEG image")
    if asset.parent_kind and (
        asset.parent_kind != "course" or course is None or asset.parent_id != course.id
    ):
        raise PlatformError("validation_error", "Asset belongs to a different course")
    if bind and course is not None:
        asset.parent_kind, asset.parent_id = "course", course.id
    return asset


def _draft(session, actor, course_id, action="course.edit", lock=False):
    # An archived course is not a draft any more: every authoring path answers not_found, exactly
    # like an id that never existed. Removal itself reads the row directly (courses.removal).
    statement = select(CourseDraft).where(
        CourseDraft.id == course_id, CourseDraft.archived_at.is_(None)
    )
    if lock:
        statement = statement.with_for_update()
    record = session.scalar(statement)
    if record is None:
        raise PlatformError("not_found")
    _authorize(session, actor, action, record, "course")
    return record


def create_course(session, actor, payload):
    from mytutoros.platform.identity.service import actor_for_user

    actor = actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
    if not actor.roles & {"creator", "owner", "admin"}:
        raise PlatformError("forbidden")
    content = _validate(payload)
    _cover_asset(session, actor, actor.tenant_id, _cover_id(content))
    record = CourseDraft(
        tenant_id=actor.tenant_id,
        owner_id=actor.user_id,
        content=content,
    )
    _sync_columns(record, content)
    session.add(record)
    session.flush()
    return draft_view(record)


def get_draft(session, actor, course_id):
    # Shared readers never receive draft answers, even when they can read a release.
    return draft_view(_draft(session, actor, course_id))


def preview_draft(session, actor, course_id, lesson_id=None):
    """Learner projection of the draft for its editors. Never a reader path."""
    record = _draft(session, actor, course_id, "course.edit")
    content = reader_outline(record.content)
    if lesson_id is None:
        view = draft_view(record)
        view["modules"] = content["modules"]
        return view
    for module in content["modules"]:
        for lesson in module["lessons"]:
            if lesson["id"] == str(lesson_id):
                return lesson
    raise PlatformError("not_found")


def update_course(session, actor, course_id, payload, expected_revision):
    record = _draft(session, actor, course_id, lock=True)
    check_license_policy({**record.content, "imported": record.imported}, "course.edit")
    check_revision(record.revision, expected_revision)
    if record.imported and "license" in payload:
        raise PlatformError(
            "forbidden", "Imported source license and attribution cannot be changed"
        )
    try:
        patch = CoursePatch.model_validate(payload).model_dump(mode="json", exclude_unset=True)
    except ValidationError as error:
        raise PlatformError("validation_error") from error
    content = _validate({**record.content, **patch})
    _cover_asset(
        session,
        actor,
        record.tenant_id,
        _cover_id(content),
        course=record,
        bind=True,
    )
    record.content = content
    _sync_columns(record, content)
    record.revision += 1
    record.updated_at = utcnow()
    session.flush()
    return draft_view(record)


def apply_draft_ops(session, actor, course_id, ops, expected_revision):
    record = _draft(session, actor, course_id, lock=True)
    check_license_policy({**record.content, "imported": record.imported}, "course.edit")
    check_revision(record.revision, expected_revision)
    try:
        content = apply_ops(record.content, ops)
    except OpError as error:
        raise PlatformError(
            "op_invalid",
            "Draft operation is invalid",
            status_code=422,
            details={"index": error.index, "reason": error.code},
        ) from error
    record.content = content
    _sync_columns(record, content)
    record.revision += 1
    record.updated_at = utcnow()
    session.flush()
    return {"revision": record.revision, "content": content}


def _asset_check(session, actor, course, blocks, bind=False):
    from mytutoros.platform.permissions import authorize

    registry = session.info.get("platform_registry")
    resolver = registry.resource_resolvers.get("asset") if registry else None
    for asset_id, kind, field in asset_references(blocks):
        if resolver is None:
            raise PlatformError("validation_error", "Asset delivery is not configured")
        resolved = resolver(session, actor, asset_id)
        if resolved is None:
            raise PlatformError("validation_error", "Asset does not exist or is inaccessible")
        ref = resolved.resource
        authorize(session, actor, "asset.read", ref)
        if ref.tenant_id != course.tenant_id:
            raise PlatformError("validation_error", "Assets must belong to the source workspace")
        from mytutoros.platform.assets.models import Asset

        asset = session.get(Asset, asset_id)
        if asset is None or asset.status != "approved":
            raise PlatformError("validation_error", "Asset is not ready")
        if asset.parent_kind and (asset.parent_kind != "course" or asset.parent_id != course.id):
            raise PlatformError("validation_error", "Asset belongs to a different course")
        if bind:
            asset.parent_kind, asset.parent_id = "course", course.id
        mime = asset.mime_type
        if kind == "image" and mime not in {"image/png", "image/jpeg"}:
            raise PlatformError("validation_error", "Image MIME is not supported")
        if kind == "video" and field == "asset_id" and mime not in VIDEO_MIME_TYPES:
            raise PlatformError("validation_error", "Video MIME is not supported")
        if field == "captions_asset_id" and mime != "text/vtt":
            raise PlatformError("validation_error", "Captions must be WebVTT")


def validate_course(session, actor, course_id):
    record = _draft(session, actor, course_id)
    issues = []
    try:
        content = _validate(record.content)
        _cover_asset(session, actor, record.tenant_id, _cover_id(content), course=record)
        lessons = [lesson for module in content["modules"] for lesson in module["lessons"]]
        if not lessons:
            issues.append(
                {"code": "empty_course", "path": "modules", "message": "Add at least one lesson"}
            )
        for lesson in lessons:
            for block in lesson["blocks"]:
                if block["type"] in {"image", "file_embed"} and not block["data"].get("asset_id"):
                    issues.append(
                        {
                            "code": "asset_required",
                            "path": block["id"],
                            "message": "Upload a file for this block before publishing",
                        }
                    )
            if not learner_projection(lesson["blocks"]):
                issues.append(
                    {
                        "code": "empty_lesson",
                        "path": lesson["id"],
                        "message": "Add learner-visible content",
                    }
                )
            _asset_check(session, actor, record, lesson["blocks"])
    except PlatformError as error:
        issues.append({"code": error.code, "path": "content", "message": error.message})
    return {"valid": not issues, "issues": issues}


def _served_content(session, release):
    """The release snapshot with its protected answer keys merged back, as published."""
    content = deepcopy(release.snapshot)
    keys = session.scalars(
        select(ReleaseAnswer).where(ReleaseAnswer.release_id == release.id)
    ).all()
    protected = {str(key.block_id): key.protected_data for key in keys}
    for module in content["modules"]:
        for lesson in module["lessons"]:
            for block in lesson["blocks"]:
                block["data"].update(deepcopy(protected.get(block["id"], {})))
    return content


def served_issues(session, actor, release):
    """Checks on the release content a listing serves. The draft may have changed since publish."""
    issues = []
    try:
        _validate(_served_content(session, release))
    except PlatformError as error:
        issues.append({"code": error.code, "path": "content", "message": error.message})
    draft = session.get(CourseDraft, release.course_id)
    if draft is None:
        raise PlatformError("not_found")
    for module in release.snapshot["modules"]:
        for lesson in module["lessons"]:
            try:
                _asset_check(session, actor, draft, lesson["blocks"])
            except PlatformError as error:
                issues.append({"code": error.code, "path": lesson["id"], "message": error.message})
    return issues


def build_release_snapshot(value):
    content = _validate(value)
    snapshot, protected = deepcopy(content), {}
    for module in snapshot["modules"]:
        for lesson in module["lessons"]:
            for block in lesson["blocks"]:
                keys = {
                    key: block["data"].pop(key)
                    for key in ("answer", "explanation")
                    if key in block["data"]
                }
                if keys:
                    protected[block["id"]] = {"lesson_id": lesson["id"], **keys}
    # Public hash covers reader content, never a fingerprint of low-entropy keys.
    public = reader_outline(snapshot)
    digest = hashlib.sha256(
        json.dumps(public, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    return snapshot, protected, digest


def reader_outline(snapshot):
    value = deepcopy(snapshot)
    for module in value["modules"]:
        for lesson in module["lessons"]:
            lesson["blocks"] = learner_projection(lesson["blocks"])
    return value


def publish_course(session, actor, course_id, expected_revision):
    record = _draft(session, actor, course_id, "course.publish", lock=True)
    check_license_policy({**record.content, "imported": record.imported}, "course.publish")
    check_revision(record.revision, expected_revision)
    existing = session.scalar(
        select(CourseRelease).where(
            CourseRelease.course_id == course_id, CourseRelease.draft_revision == record.revision
        )
    )
    if existing:
        return existing
    report = validate_course(session, actor, course_id)
    if not report["valid"]:
        raise PlatformError(
            "validation_error", "Course is not publishable", details={"issues": report["issues"]}
        )
    for module in record.content["modules"]:
        for lesson in module["lessons"]:
            _asset_check(session, actor, record, lesson["blocks"], bind=True)
    _cover_asset(
        session,
        actor,
        record.tenant_id,
        _cover_id(record.content),
        course=record,
        bind=True,
    )
    snapshot, protected, digest = build_release_snapshot(record.content)
    number = (
        session.scalar(
            select(func.max(CourseRelease.release_number)).where(
                CourseRelease.course_id == course_id
            )
        )
        or 0
    ) + 1
    release = CourseRelease(
        course_id=course_id,
        tenant_id=record.tenant_id,
        owner_id=record.owner_id,
        release_number=number,
        draft_revision=record.revision,
        content_hash=digest,
        snapshot=snapshot,
    )
    session.add(release)
    session.flush()
    for block_id, data in protected.items():
        data = deepcopy(data)
        lesson_id = UUID(data.pop("lesson_id"))
        session.add(
            ReleaseAnswer(
                release_id=release.id,
                lesson_id=lesson_id,
                block_id=UUID(block_id),
                protected_data=data,
            )
        )
    from mytutoros.platform.events.outbox import append_event

    append_event(
        session,
        actor,
        "course.release_published.v1",
        ResourceRef("release", release.id, release.tenant_id, release.owner_id),
        f"publish:{course_id}:{record.revision}",
        {"course_id": str(course_id), "release_id": str(release.id), "release_number": number},
    )
    session.flush()
    return release


def _release(session, actor, release_id):
    record = session.get(CourseRelease, release_id)
    if record is None:
        raise PlatformError("not_found")
    _authorize(session, actor, "release.read", record, "release")
    return record


def release_view(record):
    return {
        **reader_outline(record.snapshot),
        "id": str(record.id),
        "course_id": str(record.course_id),
        "tenant_id": str(record.tenant_id),
        "release_number": record.release_number,
        "content_hash": record.content_hash,
        "published_at": record.published_at.isoformat(),
    }


def get_reader_release(session, actor, release_id):
    return release_view(_release(session, actor, release_id))


def reader_releases(session, actor, release_ids):
    """Authorized reader views for many releases at once: one fetch, one authorization each.

    A release the caller may not read is reported in ``unreadable`` instead of aborting the
    batch, so a list endpoint keeps skipping that row exactly as it did per release. The views
    are the same dicts :func:`get_reader_release` builds.

    The shared rows authorization reads (the releases' courses, tenants and non-actor owners)
    are fetched once for the batch, and the actor is resolved once for the batch under a
    with-block memo that never outlives this call.
    """
    ids = {UUID(str(release_id)) for release_id in release_ids}
    views, unreadable = {}, set()
    if not ids:
        return views, unreadable
    records = {
        record.id: record
        for record in session.scalars(select(CourseRelease).where(CourseRelease.id.in_(ids)))
    }
    if not records:
        return views, set(ids)
    from mytutoros.platform.identity.models import Tenant, User
    from mytutoros.platform.identity.service import actor_for_user, actor_resolution_cache

    with actor_resolution_cache(session):
        actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
        # Strong references keep these rows in the session's weak identity map for every
        # authorization check in the loop below, so each release never re-fetches them.
        held = [
            *session.scalars(
                select(CourseDraft).where(
                    CourseDraft.id.in_({record.course_id for record in records.values()})
                )
            ).all(),
            *session.scalars(
                select(Tenant).where(
                    Tenant.id.in_({record.tenant_id for record in records.values()})
                )
            ).all(),
        ]
        other_owners = {
            record.owner_id for record in records.values() if record.owner_id != actor.user_id
        }
        if other_owners:
            held.extend(session.scalars(select(User).where(User.id.in_(other_owners))).all())
        for release_id in ids:
            record = records.get(release_id)
            if record is None:
                unreadable.add(release_id)
                continue
            try:
                _authorize(session, actor, "release.read", record, "release")
            except PlatformError as error:
                if error.code not in {"not_found", "forbidden"}:
                    raise
                unreadable.add(release_id)
                continue
            views[release_id] = release_view(record)
    return views, unreadable


def get_reader_lesson(session, actor, release_id, lesson_id):
    release = get_reader_release(session, actor, release_id)
    for module in release["modules"]:
        for lesson in module["lessons"]:
            if lesson["id"] == str(lesson_id):
                return lesson
    raise PlatformError("not_found")


def get_grading_block(session, actor, release_id, lesson_id, block_id):
    """Worker-private service API. Never register as a reader HTTP route."""
    lesson = get_reader_lesson(session, actor, release_id, lesson_id)
    block = next((block for block in lesson["blocks"] if block["id"] == str(block_id)), None)
    if block is None or not block["type"].startswith("quiz."):
        raise PlatformError("not_found")
    key = session.scalar(
        select(ReleaseAnswer).where(
            ReleaseAnswer.release_id == release_id,
            ReleaseAnswer.lesson_id == lesson_id,
            ReleaseAnswer.block_id == block_id,
        )
    )
    if key is None:
        raise PlatformError("not_found")
    result = deepcopy(block)
    result["data"].update(deepcopy(key.protected_data))
    return result


def _cursor(value):
    if value is None:
        return None
    try:
        return UUID(base64.urlsafe_b64decode(value + "=" * (-len(value) % 4)).decode())
    except (ValueError, UnicodeError) as error:
        raise PlatformError("validation_error", "Invalid cursor") from error


def _page(records, limit, view):
    more = len(records) > limit
    records = records[:limit]
    next_cursor = (
        base64.urlsafe_b64encode(str(records[-1].id).encode()).decode().rstrip("=")
        if more
        else None
    )
    return {"items": [view(record) for record in records], "next_cursor": next_cursor}


def list_courses(session, actor, limit=25, cursor=None):
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = (
        select(CourseDraft)
        .where(CourseDraft.tenant_id == actor.tenant_id, CourseDraft.archived_at.is_(None))
        .order_by(CourseDraft.id)
        .limit(limit + 1)
    )
    if not _organization_admin(session, actor, actor.tenant_id):
        statement = statement.where(CourseDraft.owner_id == actor.user_id)
    after = _cursor(cursor)
    if after:
        statement = statement.where(CourseDraft.id > after)
    records = session.scalars(statement).all()
    for record in records:
        _authorize(session, actor, "course.edit", record, "course")
    return _page(records, limit, draft_view)


def accessible_course_ids(session, actor):
    """``(enrolled, readable)`` course ids for one viewer: the one access query the accessible
    list and the agent's start list both read, so the two cannot drift apart.

    Readable is enrolled courses, courses under a live user-scoped read grant, and the viewer's
    own courses that have a published release. An own course is readable to its creator, so it
    is listed; a draft with no release is not, because there is nothing to start.

    An archived course leaves the shared and owned sets - it is hidden from every list the owner
    or a grantee opens - but an enrollment keeps it in the learner's set: that enrollment is the
    copy the removal promises to keep, and its pinned release stays readable.
    """
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.sharing.models import CourseGrant

    enrolled = set(
        session.scalars(
            select(Enrollment.course_id).where(Enrollment.learner_id == actor.user_id)
        ).all()
    )
    now = utcnow()
    shared = {
        grant.course_id
        for grant in session.scalars(
            select(CourseGrant).where(
                CourseGrant.scope == "user",
                CourseGrant.target_id == actor.user_id,
                CourseGrant.revoked_at.is_(None),
            )
        )
        if "course.read" in grant.actions and (grant.expires_at is None or grant.expires_at > now)
    }
    owned = set(
        session.scalars(
            select(CourseDraft.id)
            .join(CourseRelease, CourseRelease.course_id == CourseDraft.id)
            .where(
                CourseDraft.tenant_id == actor.tenant_id,
                CourseDraft.owner_id == actor.user_id,
                CourseDraft.archived_at.is_(None),
            )
        ).all()
    )
    if shared:
        shared -= set(
            session.scalars(
                select(CourseDraft.id).where(
                    CourseDraft.id.in_(shared), CourseDraft.archived_at.isnot(None)
                )
            ).all()
        )
    return enrolled, enrolled | shared | owned


def list_accessible_courses(session, actor, limit=25, cursor=None):
    """Courses the viewer is enrolled in, holds a user-scoped read grant for, or owns published."""
    from mytutoros.platform.identity.models import User

    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    enrolled, readable = accessible_course_ids(session, actor)
    if not readable:
        return {"items": [], "next_cursor": None}
    statement = (
        select(CourseDraft)
        .where(CourseDraft.id.in_(readable))
        .order_by(CourseDraft.id)
        .limit(limit + 1)
    )
    after = _cursor(cursor)
    if after:
        statement = statement.where(CourseDraft.id > after)
    records = session.scalars(statement).all()
    page = _page(records, limit, lambda record: record)
    records = records[:limit]
    owner_names = dict(
        session.execute(
            select(User.id, User.display_name).where(
                User.id.in_({record.owner_id for record in records})
            )
        ).all()
    )
    tenant_of = {record.id: record.tenant_id for record in records}
    latest = {}
    for release in session.scalars(
        select(CourseRelease)
        .where(CourseRelease.course_id.in_(set(tenant_of)))
        .order_by(CourseRelease.release_number)
    ):
        # Only releases from the course's own tenant; drafts have no release row at all.
        if release.tenant_id == tenant_of[release.course_id]:
            latest[release.course_id] = release
    items = []
    for record in records:
        release = latest.get(record.id)
        modules = release.snapshot["modules"] if release else record.content["modules"]
        items.append(
            {
                "id": str(record.id),
                "title": record.title,
                "creator_display_name": owner_names.get(record.owner_id),
                "module_count": len(modules),
                "enrolled": record.id in enrolled,
                "grant_source": "enrolled" if record.id in enrolled else "shared",
                "release_id": str(release.id) if release else None,
            }
        )
    return {"items": items, "next_cursor": page["next_cursor"]}


def list_releases(session, actor, course_id, limit=25, cursor=None):
    _draft(session, actor, course_id)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = (
        select(CourseRelease)
        .where(CourseRelease.course_id == course_id)
        .order_by(CourseRelease.id)
        .limit(limit + 1)
    )
    after = _cursor(cursor)
    if after:
        statement = statement.where(CourseRelease.id > after)
    return _page(session.scalars(statement).all(), limit, release_view)


def release_diff(session, actor, course_id, from_release_id, to_release_id):
    _draft(session, actor, course_id)
    before, after = (
        _release(session, actor, from_release_id),
        _release(session, actor, to_release_id),
    )
    if before.course_id != course_id or after.course_id != course_id:
        raise PlatformError("not_found")

    def index(snapshot):
        return {
            block["id"]: block
            for module in snapshot["modules"]
            for lesson in module["lessons"]
            for block in lesson["blocks"]
        }

    left, right = index(before.snapshot), index(after.snapshot)
    return {
        "from_release_id": str(before.id),
        "to_release_id": str(after.id),
        "added_block_ids": sorted(right.keys() - left.keys()),
        "removed_block_ids": sorted(left.keys() - right.keys()),
        "changed_block_ids": sorted(
            key for key in left.keys() & right.keys() if left[key] != right[key]
        ),
        "outline_changed": before.snapshot != after.snapshot,
    }


def release_contains_asset(session, release_id, asset_id):
    release = session.get(CourseRelease, release_id)
    if release is None:
        return False
    return any(
        found == asset_id
        for module in release.snapshot["modules"]
        for lesson in module["lessons"]
        for found, _, _ in asset_references(learner_projection(lesson["blocks"]))
    )


def course_asset_release_ids(session, course_id, asset_id):
    return [
        release.id
        for release in session.scalars(
            select(CourseRelease).where(CourseRelease.course_id == course_id)
        ).all()
        if release_contains_asset(session, release.id, asset_id)
    ]


def export_bundle(session, actor, release_id):
    release = _release(session, actor, release_id)
    _authorize(session, actor, "release.export", release, "release")
    course = session.get(CourseDraft, release.course_id)
    owns_original = (
        actor.tenant_id == release.tenant_id
        and (
            actor.user_id == release.owner_id
            or _organization_admin(session, actor, release.tenant_id)
        )
        and course is not None
        and not course.imported
    )
    if not owns_original and not release.snapshot.get("license", {}).get("allow_export", False):
        raise PlatformError("forbidden", "Source license does not permit package export")
    content = deepcopy(release.snapshot)
    # Answer keys leave the service only for the creator or a tenant admin of the release.
    may_see_answers = actor.tenant_id == release.tenant_id and (
        actor.user_id == release.owner_id or _organization_admin(session, actor, release.tenant_id)
    )
    keys = session.scalars(
        select(ReleaseAnswer).where(ReleaseAnswer.release_id == release_id)
    ).all()
    if keys and not may_see_answers:
        # A package without its answer keys is not importable, so refuse instead of degrading.
        raise PlatformError("forbidden", "Only the creator or an organization admin can export")
    protected = {str(key.block_id): key.protected_data for key in keys}
    for module in content["modules"]:
        for lesson in module["lessons"]:
            for block in lesson["blocks"]:
                block["data"].update(deepcopy(protected.get(block["id"], {})))
    return _validate(content)


def import_course(session, actor, payload):
    content = (
        payload.model_dump(mode="json", exclude_none=True)
        if isinstance(payload, CourseInput)
        else payload
    )
    result = create_course(session, actor, content)
    record = session.get(CourseDraft, UUID(result["id"]))
    record.imported = True
    session.flush()
    return draft_view(record)
