"""Learning paths: ordered course releases, following, and derived progress.

Public reads are served through an approved path listing. A viewer who cannot read an
item release sees an explicit hidden marker instead of its title, identifier or note.
"""

from sqlalchemy import delete, func, select

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.courses.models import CourseRelease
from mytutoros.platform.courses.service import (
    _cursor,
    _page,
    check_revision,
    get_reader_release,
)
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Tenant, User, utcnow
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.learning.models import Enrollment

from .models import LearningPath, LearningPathFollow, LearningPathItem

LEVELS = ("beginner", "intermediate", "advanced")
VISIBILITIES = ("private", "unlisted", "public")
MAX_ITEMS = 30
MANAGER_ROLES = {"creator", "owner", "admin"}


def current(session, actor):
    if actor is None:
        return None
    return actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)


def _require_actor(session, actor):
    if actor is None:
        raise PlatformError("unauthenticated")
    return current(session, actor)


def _text(value, limit):
    return isinstance(value, str) and 1 <= len(value.strip()) <= limit


def _optional_text(value, limit):
    return value is None or (isinstance(value, str) and len(value) <= limit)


def _normalize(value):
    if value is None:
        return None
    value = value.strip()
    return value or None


def _cover_asset(session, actor, tenant_id, asset_id):
    """A path cover is an approved PNG or JPEG in the author's workspace."""
    if asset_id is None:
        return None
    asset = session.get(Asset, asset_id)
    if (
        asset is None
        or asset.tenant_id != tenant_id
        or asset.status != "approved"
        or asset.mime_type not in {"image/png", "image/jpeg"}
    ):
        raise PlatformError("validation_error", "Cover asset is not an approved image")
    return asset.id


def _organization_admin(session, actor):
    tenant = session.get(Tenant, actor.tenant_id)
    return (
        tenant is not None
        and tenant.kind == "organization"
        and bool(actor.roles & {"owner", "admin"})
    )


def _can_manage(session, actor, path):
    if actor is None or path.tenant_id != actor.tenant_id:
        return False
    return path.owner_id == actor.user_id or _organization_admin(session, actor)


def _items(session, path_id):
    return session.scalars(
        select(LearningPathItem)
        .where(LearningPathItem.path_id == path_id)
        .order_by(LearningPathItem.position)
    ).all()


def _approved_listing(session, path_id):
    from mytutoros.platform.catalog.service import approved_path_listing

    return approved_path_listing(session, path_id)


def _validated_item(session, actor, release_id):
    """An item must be a readable release that is public or the author's own."""
    release = session.get(CourseRelease, release_id)
    if release is None:
        raise PlatformError("validation_error", "Path item release does not exist")
    try:
        get_reader_release(session, actor, release_id)
    except PlatformError as error:
        raise PlatformError("validation_error", "Path item must be a readable release") from error
    from mytutoros.platform.catalog.service import public_listing_for_release

    public = public_listing_for_release(session, release_id) is not None
    own = release.owner_id == actor.user_id and release.tenant_id == actor.tenant_id
    if not public and not own:
        raise PlatformError(
            "validation_error", "Path item must be public or the author's own release"
        )
    return release


def _validate_items(session, actor, items):
    if len(items) > MAX_ITEMS:
        raise PlatformError("validation_error", f"A path holds at most {MAX_ITEMS} courses")
    seen = set()
    for item in items:
        release_id = item["release_id"] if isinstance(item, dict) else item.release_id
        if release_id in seen:
            raise PlatformError("validation_error", "A course can appear once in a path")
        seen.add(release_id)
        _validated_item(session, actor, release_id)


def _replace_items(session, path, items):
    session.execute(delete(LearningPathItem).where(LearningPathItem.path_id == path.id))
    for position, item in enumerate(items):
        release_id = item["release_id"] if isinstance(item, dict) else item.release_id
        note = item.get("note") if isinstance(item, dict) else item.note
        session.add(
            LearningPathItem(
                path_id=path.id,
                position=position,
                release_id=release_id,
                note=_normalize(note),
            )
        )
    session.flush()


def _sync_listing(session, path, items):
    """A listed path keeps its marketplace snapshot in step with the path."""
    listing = session.scalar(
        select(CatalogListing).where(
            CatalogListing.path_id == path.id, CatalogListing.kind == "path"
        )
    )
    if listing is None:
        return
    listing.title = path.title
    listing.description = path.description
    listing.topic = path.topic or None
    listing.level = path.level
    stats = _stats(session, items)
    listing.duration_minutes = stats["minutes"] or None
    listing.module_count = stats["courses"]
    listing.lesson_count = stats["lessons"]
    listing.assessment_count = stats["assessments"]
    listing.updated_at = utcnow()


def _stats(session, items):
    lessons = 0
    assessments = 0
    minutes = 0
    for item in items:
        release_id = item["release_id"] if isinstance(item, dict) else item.release_id
        release = session.get(CourseRelease, release_id)
        if release is None:
            continue
        for module in release.snapshot["modules"]:
            for lesson in module["lessons"]:
                lessons += 1
                minutes += int(lesson.get("estimated_minutes") or 0)
                assessments += sum(
                    1 for block in lesson["blocks"] if block["type"].startswith("quiz.")
                )
    return {
        "courses": len(items),
        "lessons": lessons,
        "assessments": assessments,
        "minutes": minutes,
    }


def _creator(session, path):
    user = session.get(User, path.owner_id)
    if user is None or user.disabled or user.deleted_at:
        return None
    return {"id": str(user.id), "display_name": user.display_name}


def _summary(session, path, item_count=None):
    if item_count is None:
        item_count = session.scalar(
            select(func.count())
            .select_from(LearningPathItem)
            .where(LearningPathItem.path_id == path.id)
        )
    return {
        "id": str(path.id),
        "title": path.title,
        "description": path.description,
        "topic": path.topic,
        "level": path.level,
        "visibility": path.visibility,
        "revision": path.revision,
        "item_count": int(item_count or 0),
        "creator": _creator(session, path),
        "created_at": path.created_at.isoformat(),
        "updated_at": path.updated_at.isoformat(),
    }


def _release_readable(session, actor, release):
    if actor is not None:
        try:
            get_reader_release(session, actor, release.id)
            return True
        except PlatformError:
            return False
    from mytutoros.platform.catalog.service import public_listing_for_release

    return public_listing_for_release(session, release.id) is not None


def _item_view(session, actor, item, owner, authorized=False):
    release = session.get(CourseRelease, item.release_id)
    if release is None or (not authorized and not _release_readable(session, actor, release)):
        # The viewer cannot read this item. Say so without leaking its identity.
        return {"position": item.position, "hidden": True}
    snapshot = release.snapshot
    lessons = [lesson for module in snapshot["modules"] for lesson in module["lessons"]]
    duration = sum(int(lesson.get("estimated_minutes") or 0) for lesson in lessons)
    assessments = sum(
        1 for lesson in lessons for block in lesson["blocks"] if block["type"].startswith("quiz.")
    )
    from mytutoros.platform.catalog.service import public_listing_for_release

    listing = public_listing_for_release(session, release.id)
    view = {
        "position": item.position,
        "hidden": False,
        "note": item.note,
        "course": {
            "title": snapshot.get("title", ""),
            "description": snapshot.get("description", ""),
            "duration_minutes": duration,
            "lesson_count": len(lessons),
            "assessment_count": assessments,
            "listing_id": str(listing.id) if listing else None,
        },
    }
    if owner:
        view["release_id"] = str(release.id)
    return view


def _detail(session, actor, path, authorized=False):
    owner = actor is not None and _can_manage(session, actor, path)
    full = owner or authorized
    items = _items(session, path.id)
    views = [_item_view(session, actor, item, full, authorized=authorized) for item in items]
    hidden = sum(1 for view in views if view["hidden"])
    view = _summary(session, path, len(items))
    view.update(
        {
            "cover_asset_id": str(path.cover_asset_id) if full and path.cover_asset_id else None,
            "items": views,
            "hidden_item_count": hidden,
            "viewer_can_edit": owner,
        }
    )
    if full:
        view["owner_id"] = str(path.owner_id)
    return view


def operator_path_detail(session, path):
    """Full path projection for an authenticated operator preview, never a reader route."""
    return _detail(session, None, path, authorized=True)


def create_path(
    session,
    actor,
    title,
    description="",
    cover_asset_id=None,
    topic="",
    level="beginner",
    visibility="private",
    items=(),
):
    actor = _require_actor(session, actor)
    if not actor.roles & MANAGER_ROLES:
        raise PlatformError("forbidden")
    if (
        not _text(title, 200)
        or not _optional_text(description, 20000)
        or not _optional_text(topic, 80)
        or level not in LEVELS
        or visibility not in VISIBILITIES
    ):
        raise PlatformError("validation_error")
    _cover_asset(session, actor, actor.tenant_id, cover_asset_id)
    _validate_items(session, actor, list(items))
    path = LearningPath(
        tenant_id=actor.tenant_id,
        owner_id=actor.user_id,
        title=title.strip(),
        description=description or "",
        cover_asset_id=cover_asset_id,
        topic=(topic or "").strip(),
        level=level,
        visibility=visibility,
        revision=1,
    )
    session.add(path)
    session.flush()
    _replace_items(session, path, list(items))
    return _detail(session, actor, path)


def list_paths(session, actor, limit=25, cursor=None, visibility=None):
    actor = _require_actor(session, actor)
    if not 1 <= limit <= 100 or (visibility is not None and visibility not in VISIBILITIES):
        raise PlatformError("validation_error")
    statement = select(LearningPath).where(
        LearningPath.tenant_id == actor.tenant_id, LearningPath.owner_id == actor.user_id
    )
    if visibility is not None:
        statement = statement.where(LearningPath.visibility == visibility)
    after = _cursor(cursor)
    if after:
        statement = statement.where(LearningPath.id > after)
    records = session.scalars(statement.order_by(LearningPath.id).limit(limit + 1)).all()
    return _page(records, limit, lambda record: _summary(session, record))


def _load_path(session, path_id, lock=False):
    statement = select(LearningPath).where(LearningPath.id == path_id)
    if lock:
        statement = statement.with_for_update()
    row = session.scalar(statement)
    if row is None:
        raise PlatformError("not_found")
    return row


def _readable_path(session, actor, path_id, lock=False):
    path = _load_path(session, path_id, lock)
    if actor is not None and _can_manage(session, actor, path):
        return path
    # A public path is served only through an approved listing. Membership is never a read grant.
    if _approved_listing(session, path.id) is None:
        raise PlatformError("not_found")
    return path


def get_path(session, actor, path_id):
    path = _readable_path(session, actor, path_id)
    return _detail(session, actor, path)


def update_path(session, actor, path_id, expected_revision, payload):
    actor = _require_actor(session, actor)
    path = _load_path(session, path_id, lock=True)
    if not _can_manage(session, actor, path):
        raise PlatformError("not_found")
    check_revision(path.revision, expected_revision)
    fields = payload.model_dump(exclude_unset=True)
    if "title" in fields and not _text(fields["title"], 200):
        raise PlatformError("validation_error")
    if "description" in fields and not _optional_text(fields["description"], 20000):
        raise PlatformError("validation_error")
    if "topic" in fields and not _optional_text(fields["topic"], 80):
        raise PlatformError("validation_error")
    if "level" in fields and fields["level"] not in LEVELS:
        raise PlatformError("validation_error")
    if "visibility" in fields and fields["visibility"] not in VISIBILITIES:
        raise PlatformError("validation_error")
    if "cover_asset_id" in fields and fields["cover_asset_id"] is not None:
        _cover_asset(session, actor, path.tenant_id, fields["cover_asset_id"])
    items = fields.pop("items", None)
    if items is not None:
        _validate_items(session, actor, items)
    for name in ("title", "description", "topic", "level", "visibility", "cover_asset_id"):
        if name in fields:
            value = fields[name]
            if name == "title":
                value = value.strip()
            elif name == "topic":
                value = (value or "").strip()
            elif name == "description":
                value = value or ""
            setattr(path, name, value)
    if items is not None:
        _replace_items(session, path, items)
    path.revision += 1
    path.updated_at = utcnow()
    session.flush()
    if items is not None or fields:
        _sync_listing(session, path, _items(session, path.id))
    return _detail(session, actor, path)


def delete_path(session, actor, path_id):
    actor = _require_actor(session, actor)
    path = _load_path(session, path_id, lock=True)
    if not _can_manage(session, actor, path):
        raise PlatformError("not_found")
    listings = session.scalars(
        select(CatalogListing).where(CatalogListing.path_id == path.id).with_for_update()
    ).all()
    # Only a listing that is still live (or awaiting moderation) blocks deletion. A
    # removed one is already invisible publicly — withdrawn by its creator or taken
    # down by an operator — and cannot outlive the path, like account deletion's rule
    # that path listings and their moderation history die with the path.
    if any(listing.state != "removed" for listing in listings):
        raise PlatformError(
            "conflict", "This path has a catalog listing; withdraw it before deleting"
        )
    if listings:
        from mytutoros.platform.moderation.models import ModerationAudit, ModerationReport

        listing_ids = [listing.id for listing in listings]
        session.execute(
            delete(ModerationReport).where(ModerationReport.listing_id.in_(listing_ids))
        )
        session.execute(delete(ModerationAudit).where(ModerationAudit.listing_id.in_(listing_ids)))
        for listing in listings:
            session.delete(listing)
    session.execute(delete(LearningPathFollow).where(LearningPathFollow.path_id == path.id))
    session.execute(delete(LearningPathItem).where(LearningPathItem.path_id == path.id))
    session.delete(path)
    session.flush()
    return {"deleted": True}


def follow_path(session, actor, path_id):
    actor = _require_actor(session, actor)
    path = _readable_path(session, actor, path_id)
    existing = session.scalar(
        select(LearningPathFollow).where(
            LearningPathFollow.path_id == path.id,
            LearningPathFollow.user_id == actor.user_id,
        )
    )
    if existing is None:
        # The row is scoped to the follower's active tenant, not the path owner's.
        session.add(
            LearningPathFollow(path_id=path.id, tenant_id=actor.tenant_id, user_id=actor.user_id)
        )
        session.flush()
    return {"followed": True, "path_id": str(path.id)}


def unfollow_path(session, actor, path_id):
    actor = _require_actor(session, actor)
    # Delete the follower's own row without loading the path: an unreadable path must not
    # answer differently from any other identifier.
    session.execute(
        delete(LearningPathFollow).where(
            LearningPathFollow.path_id == path_id,
            LearningPathFollow.user_id == actor.user_id,
            LearningPathFollow.tenant_id == actor.tenant_id,
        )
    )
    return {"followed": False, "path_id": str(path_id)}


def _progress(session, actor, path):
    items = _items(session, path.id)
    release_ids = [item.release_id for item in items]
    completed = set()
    if release_ids:
        completed = set(
            session.scalars(
                select(Enrollment.release_id).where(
                    Enrollment.tenant_id == actor.tenant_id,
                    Enrollment.learner_id == actor.user_id,
                    Enrollment.release_id.in_(release_ids),
                    Enrollment.status == "completed",
                )
            ).all()
        )
    total = len(release_ids)
    done = sum(1 for release_id in release_ids if release_id in completed)
    return {
        "courses_done": done,
        "courses_total": total,
        "percent": round(100 * done / total, 2) if total else 0.0,
    }


def following(session, actor, limit=25, cursor=None):
    actor = _require_actor(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = (
        select(LearningPathFollow)
        .where(
            LearningPathFollow.tenant_id == actor.tenant_id,
            LearningPathFollow.user_id == actor.user_id,
        )
        .order_by(LearningPathFollow.id)
        .limit(limit + 1)
    )
    after = _cursor(cursor)
    if after:
        statement = statement.where(LearningPathFollow.id > after)
    rows = session.scalars(statement).all()
    items = []
    for row in rows[:limit]:
        path = session.get(LearningPath, row.path_id)
        if path is None:
            continue
        if not _can_manage(session, actor, path) and _approved_listing(session, path.id) is None:
            # A path the learner may no longer read is not returned.
            continue
        items.append(
            {
                "path": _summary(session, path),
                "progress": _progress(session, actor, path),
            }
        )
    import base64

    next_cursor = (
        base64.urlsafe_b64encode(str(rows[limit - 1].id).encode()).decode().rstrip("=")
        if len(rows) > limit
        else None
    )
    return {"items": items, "next_cursor": next_cursor}


def path_detail(session, actor, path_id):
    """Catalog projection for a path listing: readable public detail with hidden markers."""
    path = _readable_path(session, actor, path_id)
    return _detail(session, actor, path)


def next_courses(session, actor, limit=2):
    """Followed paths in follow order, each with the first course the learner has not finished.

    A read for the agent's today plan: it names only releases the learner can still read, and skips
    a withdrawn one instead of failing the whole plan. ``enrollment_id`` is set when the learner is
    already enrolled in that course, so the caller can turn the step into a lesson.
    """
    actor = _require_actor(session, actor)
    if not 1 <= limit <= 25:
        raise PlatformError("validation_error")
    follows = session.scalars(
        select(LearningPathFollow)
        .where(
            LearningPathFollow.tenant_id == actor.tenant_id,
            LearningPathFollow.user_id == actor.user_id,
        )
        .order_by(LearningPathFollow.created_at, LearningPathFollow.id)
        .limit(limit)
    ).all()
    items = []
    for follow in follows:
        path = session.get(LearningPath, follow.path_id)
        if path is None:
            continue
        if not _can_manage(session, actor, path) and _approved_listing(session, path.id) is None:
            continue
        ordered = _items(session, path.id)
        release_ids = [item.release_id for item in ordered]
        if not release_ids:
            continue
        completed = set(
            session.scalars(
                select(Enrollment.release_id).where(
                    Enrollment.tenant_id == actor.tenant_id,
                    Enrollment.learner_id == actor.user_id,
                    Enrollment.release_id.in_(release_ids),
                    Enrollment.status == "completed",
                )
            ).all()
        )
        for item in ordered:
            if item.release_id in completed:
                continue
            try:
                release = get_reader_release(session, actor, item.release_id)
            except PlatformError as error:
                if error.code in {"not_found", "forbidden"}:
                    # Access can be withdrawn after the path was built; the next course may still
                    # be readable, so this one is skipped rather than ending the plan.
                    continue
                raise
            row = session.scalar(
                select(Enrollment).where(
                    Enrollment.tenant_id == actor.tenant_id,
                    Enrollment.learner_id == actor.user_id,
                    Enrollment.release_id == item.release_id,
                )
            )
            items.append(
                {
                    "path_id": str(path.id),
                    "path_title": path.title,
                    "release_id": str(item.release_id),
                    "course_title": release.get("title"),
                    "position": item.position,
                    "enrollment_id": str(row.id) if row is not None else None,
                }
            )
            break
    return items
