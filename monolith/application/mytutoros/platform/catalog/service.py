from datetime import timedelta
import math
from uuid import UUID

from sqlalchemy import func, select, text

from mytutoros.platform.catalog.models import CatalogListing, CatalogReview
from mytutoros.platform.courses.models import CourseRelease
from mytutoros.platform.courses.service import (
    _cursor,
    _page,
    get_reader_release,
    release_view,
    served_issues,
    validate_course,
)
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User, utcnow
from mytutoros.platform.identity.service import actor_for_user
from mytutoros.platform.identity.verification import require_verified

LISTING_WINDOW = timedelta(hours=24)
MAX_LISTINGS_PER_WINDOW = 5
LEVELS = ("beginner", "intermediate", "advanced")
# Lower bound inclusive, upper bound exclusive. gt360 is 360 minutes and longer.
DURATION_BUCKETS = {
    "lt60": (None, 60),
    "60to180": (60, 180),
    "180to360": (180, 360),
    "gt360": (360, None),
}


def current(session, actor):
    if actor is None:
        return None
    return actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)


def _id(value):
    return value if isinstance(value, UUID) else UUID(value)


def creator_view(user):
    if user is None:
        return None
    # The plan's listing view includes creator{id, display_name, avatar_url} for every caller.
    return {"id": str(user.id), "display_name": user.display_name, "avatar_url": None}


def listing_view(record, creator=None, public=False):
    view = {
        "id": str(record.id),
        "kind": record.kind,
        "title": record.title,
        "description": record.description,
        "category": record.category,
        "language": record.language,
        "topic": record.topic,
        "level": record.level,
        "duration_minutes": record.duration_minutes,
        "cover_url": record.cover_url,
        "rating_avg": record.rating_avg,
        "rating_count": record.rating_count,
        "price": "free",
        "module_count": record.module_count,
        "lesson_count": record.lesson_count,
        "assessment_count": record.assessment_count,
        "creator": creator_view(creator),
        "state": record.state,
        "commerce_available": False,
    }
    # Signed-in callers get the source ID that matches the listing kind. Anonymous callers never do.
    if not public:
        view["release_id"] = str(record.release_id) if record.release_id else None
        view["path_id"] = str(record.path_id) if record.path_id else None
        view["creator_id"] = str(record.creator_id)
    return view


def _creator(session, record):
    return session.get(User, record.creator_id)


def creators_map(session, creator_ids) -> dict:
    """Batch-load creator rows in one ``WHERE id.in_(...)`` query.

    Fixes the N+1 in listing/featured views that called
    ``session.get(User, ...)`` per row.
    """
    ids = list({cid for cid in creator_ids if cid is not None})
    if not ids:
        return {}
    return {row.id: row for row in session.scalars(select(User).where(User.id.in_(ids))).all()}


def _text(value, limit):
    return value is None or (isinstance(value, str) and 1 <= len(value.strip()) <= limit)


def _enforce_listing_limit(session, user_id):
    since = utcnow() - LISTING_WINDOW
    recent = session.scalars(
        select(CatalogListing.created_at)
        .where(CatalogListing.creator_id == user_id, CatalogListing.created_at > since)
        .order_by(CatalogListing.created_at)
    ).all()
    if len(recent) < MAX_LISTINGS_PER_WINDOW:
        return
    # The listing that must age out before another one fits is the oldest one in the window.
    frees_at = recent[len(recent) - MAX_LISTINGS_PER_WINDOW] + LISTING_WINDOW
    retry_after = max(1, math.ceil((frees_at - utcnow()).total_seconds()))
    raise PlatformError(
        "rate_limited",
        "Listing limit reached. Try again later.",
        details={"retry_after_seconds": retry_after},
    )


def submit_listing(
    session,
    actor,
    release_id,
    category,
    language,
    topic=None,
    level=None,
    duration_minutes=None,
):
    actor = require_verified(session, current(session, actor))
    release = session.scalar(
        select(CourseRelease).where(CourseRelease.id == release_id).with_for_update()
    )
    if not release or release.owner_id != actor.user_id or release.tenant_id != actor.tenant_id:
        raise PlatformError("not_found")
    # Publication and listing submission are separate, explicit operations.
    get_reader_release(session, actor, release.id)
    if (
        not isinstance(category, str)
        or not 1 <= len(category.strip()) <= 80
        or not isinstance(language, str)
        or not 1 <= len(language.strip()) <= 20
        or not _text(topic, 80)
        or (level is not None and level not in LEVELS)
        or (
            duration_minutes is not None
            and (
                isinstance(duration_minutes, bool)
                or not isinstance(duration_minutes, int)
                or not 1 <= duration_minutes <= 100000
            )
        )
    ):
        raise PlatformError("validation_error")
    if session.scalar(select(CatalogListing.id).where(CatalogListing.release_id == release_id)):
        raise PlatformError("conflict", "This release already has a listing")
    # Serialize submissions per user so the limit count and the insert below are one unit.
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
        {"scope": f"catalog-listing:{actor.user_id}"},
    )
    _enforce_listing_limit(session, actor.user_id)
    # Automated checks (spec C11): draft validation, then the content the listing serves.
    checks = validate_course(session, actor, release.course_id)
    issues = checks["issues"] + served_issues(session, actor, release)
    if issues:
        raise PlatformError(
            "listing_checks_failed",
            "Listing checks failed",
            details={"checks": issues},
        )
    snapshot = release.snapshot
    lessons = [lesson for module in snapshot["modules"] for lesson in module["lessons"]]
    blocks = [block for lesson in lessons for block in lesson["blocks"]]
    reader = release_view(release)
    record = CatalogListing(
        release_id=release.id,
        path_id=None,
        kind="course",
        tenant_id=release.tenant_id,
        creator_id=release.owner_id,
        title=reader["title"],
        description=reader.get("description", ""),
        category=category.strip(),
        language=language.strip(),
        state="approved",
        topic=topic.strip() if topic else None,
        level=level,
        duration_minutes=duration_minutes,
        module_count=len(snapshot["modules"]),
        lesson_count=len(lessons),
        assessment_count=sum(1 for block in blocks if block["type"].startswith("quiz.")),
    )
    session.add(record)
    session.flush()
    # Open publishing: approval is immediate, and the creator hears about it in the same transaction.
    from mytutoros.platform.moderation.service import _notify_creator

    _notify_creator(session, record, "approve")
    return listing_view(record, _creator(session, record))


def _path_items(session, path_id):
    from mytutoros.platform.paths.models import LearningPathItem

    return session.scalars(
        select(LearningPathItem)
        .where(LearningPathItem.path_id == path_id)
        .order_by(LearningPathItem.position)
    ).all()


def _path_stats(session, items):
    """Counts for a path listing. Everything comes from the pinned release snapshots."""
    lessons = 0
    assessments = 0
    minutes = 0
    for item in items:
        release = session.get(CourseRelease, item.release_id)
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
        "modules": len(items),
        "lessons": lessons,
        "assessments": assessments,
        "minutes": minutes,
    }


def _path_listing_issues(session, actor, items):
    """Automated checks for a path listing. Each item must stay readable and public or the author's."""
    from mytutoros.platform.courses.service import served_issues

    if not items:
        return [{"code": "empty_path", "path": "items", "message": "Add at least one course"}]
    issues = []
    for item in items:
        release = session.get(CourseRelease, item.release_id)
        if release is None:
            issues.append(
                {
                    "code": "path_item_missing",
                    "path": str(item.position),
                    "message": "Course release no longer exists",
                }
            )
            continue
        try:
            get_reader_release(session, actor, item.release_id)
        except PlatformError:
            issues.append(
                {
                    "code": "path_item_unavailable",
                    "path": str(item.position),
                    "message": "Course release is not readable",
                }
            )
            continue
        public = public_listing_for_release(session, item.release_id) is not None
        own = release.owner_id == actor.user_id and release.tenant_id == actor.tenant_id
        if not public and not own:
            issues.append(
                {
                    "code": "path_item_unavailable",
                    "path": str(item.position),
                    "message": "Course release is neither public nor the author's own",
                }
            )
            continue
        # The listing check runs over the same reader projection the path will serve.
        if own:
            try:
                issues.extend(
                    {
                        "code": issue["code"],
                        "path": f"items[{item.position}].{issue['path']}",
                        "message": issue["message"],
                    }
                    for issue in served_issues(session, actor, release)
                )
            except PlatformError as error:
                issues.append(
                    {
                        "code": error.code,
                        "path": f"items[{item.position}]",
                        "message": error.message,
                    }
                )
    return issues


def submit_path_listing(
    session,
    actor,
    path_id,
    category,
    language,
    topic=None,
    level=None,
    duration_minutes=None,
):
    """Open publishing for a learning path, mirroring the course listing checks."""
    from mytutoros.platform.paths.models import LearningPath

    actor = require_verified(session, current(session, actor))
    path = session.scalar(select(LearningPath).where(LearningPath.id == path_id).with_for_update())
    if not path or path.owner_id != actor.user_id or path.tenant_id != actor.tenant_id:
        raise PlatformError("not_found")
    if (
        not isinstance(category, str)
        or not 1 <= len(category.strip()) <= 80
        or not isinstance(language, str)
        or not 1 <= len(language.strip()) <= 20
        or not _text(topic, 80)
        or (level is not None and level not in LEVELS)
        or (
            duration_minutes is not None
            and (
                isinstance(duration_minutes, bool)
                or not isinstance(duration_minutes, int)
                or not 1 <= duration_minutes <= 100000
            )
        )
    ):
        raise PlatformError("validation_error")
    if session.scalar(select(CatalogListing.id).where(CatalogListing.path_id == path_id)):
        raise PlatformError("conflict", "This path already has a listing")
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:scope, 0))"),
        {"scope": f"catalog-listing:{actor.user_id}"},
    )
    _enforce_listing_limit(session, actor.user_id)
    items = _path_items(session, path.id)
    issues = _path_listing_issues(session, actor, items)
    if issues:
        raise PlatformError(
            "listing_checks_failed", "Listing checks failed", details={"checks": issues}
        )
    stats = _path_stats(session, items)
    record = CatalogListing(
        release_id=None,
        path_id=path.id,
        kind="path",
        tenant_id=path.tenant_id,
        creator_id=path.owner_id,
        title=path.title,
        description=path.description,
        category=category.strip(),
        language=language.strip(),
        state="approved",
        topic=topic.strip() if topic else (path.topic or None),
        level=level or path.level,
        duration_minutes=duration_minutes
        if duration_minutes is not None
        else (stats["minutes"] or None),
        module_count=stats["modules"],
        lesson_count=stats["lessons"],
        assessment_count=stats["assessments"],
    )
    session.add(record)
    session.flush()
    from mytutoros.platform.moderation.service import _notify_creator

    _notify_creator(session, record, "approve")
    return listing_view(record, _creator(session, record))


def withdraw_listing(session, actor, listing_id):
    """The creator withdraws their own approved listing, course or path kind.

    There is no separate ``withdrawn`` state: withdrawal uses the existing moderation
    state machine and lands on ``removed``, so the listing leaves the public catalog
    through the same ``approved_query`` filter an operator takedown uses — no new
    visibility rule. The difference is who acted and what may follow: the moderation
    audit records the owner's ``withdraw`` action, and an operator can still restore or
    appeal the listing exactly as any removed one.
    """
    actor = require_verified(session, current(session, actor))
    listing = session.scalar(
        select(CatalogListing)
        .where(
            CatalogListing.id == _id(listing_id),
            CatalogListing.creator_id == actor.user_id,
            CatalogListing.tenant_id == actor.tenant_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if listing is None:
        raise PlatformError("not_found")
    if listing.state != "approved":
        raise PlatformError("conflict", "Listing is not in the required moderation state")
    from mytutoros.platform.moderation.service import _transition

    # Same durable audit, outbox event and atomic state change as a moderation write.
    return _transition(
        session, actor, listing, "withdraw", "removed", "Listing withdrawn by its creator"
    )


def approved_query():
    """Public catalog rows: approved, by a live user, and not an archived course.

    The archived exclusion lives here, next to the other two visibility rules, so browse, search,
    featured collections and the public-release read policy cannot disagree. Withdrawal already
    moves a listing to ``removed``; this rule is the standing guarantee, including when an
    operator restores a listing whose course was archived afterwards.
    """
    from mytutoros.platform.courses.models import CourseDraft, CourseRelease

    archived_course = (
        select(CourseDraft.id)
        .join(CourseRelease, CourseRelease.course_id == CourseDraft.id)
        .where(
            CourseRelease.id == CatalogListing.release_id,
            CourseDraft.archived_at.isnot(None),
        )
    )
    return (
        select(CatalogListing)
        .join(User, User.id == CatalogListing.creator_id)
        .where(
            CatalogListing.state == "approved",
            User.disabled.is_(False),
            User.deleted_at.is_(None),
            ~archived_course.exists(),
        )
    )


def public_listing_for_release(session, release_id):
    """The approved course listing that makes a release readable without a grant."""
    return session.scalar(
        approved_query().where(
            CatalogListing.kind == "course", CatalogListing.release_id == release_id
        )
    )


def approved_path_listing(session, path_id):
    return session.scalar(
        approved_query().where(CatalogListing.kind == "path", CatalogListing.path_id == path_id)
    )


def evaluate_public_release_policy(session, actor, resource, action):
    if resource.kind != "release" or action != "release.read":
        return False
    current(session, actor)
    return (
        session.scalar(
            approved_query()
            .where(
                CatalogListing.release_id == resource.id,
                CatalogListing.tenant_id == resource.tenant_id,
                CatalogListing.creator_id == resource.owner_id,
            )
            .execution_options(populate_existing=True)
        )
        is not None
    )


def search(
    session,
    actor,
    query="",
    category=None,
    language=None,
    creator_id=None,
    limit=25,
    cursor=None,
    topics=(),
    levels=(),
    duration=None,
    min_rating=None,
    sort=None,
    kind=None,
):
    public = actor is None
    current(session, actor)
    if not 1 <= limit <= 100 or len(query) > 200:
        raise PlatformError("validation_error")
    if kind is not None and kind not in {"course", "path"}:
        raise PlatformError("validation_error")
    if duration is not None and duration not in DURATION_BUCKETS:
        raise PlatformError("validation_error")
    statement = approved_query()
    if kind is not None:
        statement = statement.where(CatalogListing.kind == kind)
    if query:
        escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        statement = statement.where(
            CatalogListing.title.ilike("%" + escaped + "%", escape="\\")
            | CatalogListing.description.ilike("%" + escaped + "%", escape="\\")
        )
    if category:
        statement = statement.where(CatalogListing.category == category)
    if language:
        statement = statement.where(CatalogListing.language == language)
    if creator_id:
        statement = statement.where(CatalogListing.creator_id == creator_id)
    if topics:
        statement = statement.where(CatalogListing.topic.in_(list(topics)))
    if levels:
        statement = statement.where(CatalogListing.level.in_(list(levels)))
    if duration is not None:
        low, high = DURATION_BUCKETS[duration]
        if low is not None:
            statement = statement.where(CatalogListing.duration_minutes >= low)
        if high is not None:
            statement = statement.where(CatalogListing.duration_minutes < high)
    # 0 or unset means no filter. Compares the stored 2-decimal average that learners see.
    if min_rating:
        statement = statement.where(CatalogListing.rating_avg >= min_rating)

    def view(record):
        return listing_view(record, _creator(session, record), public=public)

    if sort is None:
        after = _cursor(cursor)
        if after:
            statement = statement.where(CatalogListing.id > after)
        return _page(
            session.scalars(statement.order_by(CatalogListing.id).limit(limit + 1)).all(),
            limit,
            view,
        )
    # Sorted listings are a single page of up to `limit` items. They have no cursor yet.
    orders = {
        "popular": (
            CatalogListing.rating_count.desc(),
            CatalogListing.rating_avg.desc().nulls_last(),
        ),
        "newest": (CatalogListing.created_at.desc(), CatalogListing.id.desc()),
        "rating": (
            CatalogListing.rating_avg.desc().nulls_last(),
            CatalogListing.rating_count.desc(),
        ),
    }
    if sort not in orders:
        raise PlatformError("validation_error")
    records = session.scalars(
        statement.order_by(*orders[sort], CatalogListing.id).limit(limit)
    ).all()
    return {"items": [view(record) for record in records], "next_cursor": None}


def approved_listing(session, actor, listing_id, lock=False):
    current(session, actor)
    statement = approved_query().where(CatalogListing.id == _id(listing_id))
    if lock:
        statement = statement.with_for_update(of=CatalogListing)
    listing = session.scalar(statement.execution_options(populate_existing=True))
    if listing is None:
        raise PlatformError("not_found")
    return listing


def public_detail(session, listing_id):
    listing = session.scalar(approved_query().where(CatalogListing.id == _id(listing_id)))
    if listing is None:
        raise PlatformError("not_found")
    view = {"listing": listing_view(listing, _creator(session, listing), public=True)}
    if listing.kind == "path":
        from mytutoros.platform.paths.service import path_detail

        view["path"] = path_detail(session, None, listing.path_id)
    return view


def detail(session, actor, listing_id):
    if actor is None:
        return public_detail(session, listing_id)
    return preview(session, actor, listing_id)


def preview(session, actor, listing_id):
    listing = approved_listing(session, actor, listing_id)
    if listing.kind == "path":
        from mytutoros.platform.paths.service import path_detail

        return {
            "listing": listing_view(listing, _creator(session, listing)),
            "path": path_detail(session, actor, listing.path_id),
        }
    # Same authorized reader service/projection as enrollment, never draft data.
    release = get_reader_release(session, actor, listing.release_id)
    from mytutoros.platform.assets.service import asset_view
    from mytutoros.platform.content.registry import asset_references

    asset_ids = {
        asset_id
        for module in release["modules"]
        for lesson in module["lessons"]
        for asset_id, _, _ in asset_references(lesson["blocks"])
    }
    return {
        "listing": listing_view(listing, _creator(session, listing)),
        "release": release,
        "asset_refs": [
            asset_view(session, actor, asset_id) for asset_id in sorted(asset_ids, key=str)
        ],
    }


def creator_page(session, actor, creator_id, limit=25, cursor=None):
    result = search(session, actor, creator_id=creator_id, limit=limit, cursor=cursor)
    user = session.get(User, creator_id)
    # An unknown creator is 404 on every page, with or without a cursor.
    if user is None or (not result["items"] and cursor is None):
        raise PlatformError("not_found")
    return {"creator": {"id": str(user.id), "display_name": user.display_name}, **result}


def review_view(record):
    return {
        "id": str(record.id),
        "rating": record.rating,
        "text": record.text,
        "verified_use": True,
        "created_at": record.created_at.isoformat(),
    }


def review_listing(session, actor, listing_id, rating, text):
    from mytutoros.platform.learning.models import Enrollment

    listing = approved_listing(session, actor, listing_id, lock=True)
    if listing.kind != "course" or listing.release_id is None:
        raise PlatformError("forbidden", "Reviews are only accepted on course listings")
    actor = current(session, actor)
    if (
        isinstance(rating, bool)
        or not isinstance(rating, int)
        or not 1 <= rating <= 5
        or not isinstance(text, str)
        or not 1 <= len(text.strip()) <= 2000
    ):
        raise PlatformError("validation_error")
    if listing.creator_id == actor.user_id:
        raise PlatformError("forbidden", "Creators cannot review their own listing")
    # Source permission is checked again, enrollment alone is not a grant.
    get_reader_release(session, actor, listing.release_id)
    enrollment = session.scalar(
        select(Enrollment).where(
            Enrollment.tenant_id == actor.tenant_id,
            Enrollment.learner_id == actor.user_id,
            Enrollment.release_id == listing.release_id,
            Enrollment.status.in_(["active", "completed"]),
        )
    )
    if enrollment is None:
        raise PlatformError("forbidden", "An authorized enrollment is required")
    if session.scalar(
        select(CatalogReview.id).where(
            CatalogReview.listing_id == listing.id, CatalogReview.reviewer_id == actor.user_id
        )
    ):
        raise PlatformError("conflict", "One review per learner is allowed")
    review = CatalogReview(
        listing_id=listing.id,
        reviewer_id=actor.user_id,
        enrollment_id=enrollment.id,
        rating=rating,
        text=text.strip(),
    )
    session.add(review)
    session.flush()
    # Reviews by disabled or deleted users do not count toward the public aggregate.
    average, count = session.execute(
        select(func.avg(CatalogReview.rating), func.count(CatalogReview.id))
        .join(User, User.id == CatalogReview.reviewer_id)
        .where(
            CatalogReview.listing_id == listing.id,
            User.disabled.is_(False),
            User.deleted_at.is_(None),
        )
    ).one()
    listing.rating_count = int(count)
    listing.rating_avg = round(float(average), 2) if count else None
    session.flush()
    return review_view(review)


def list_reviews(session, actor, listing_id, limit=25, cursor=None):
    listing = approved_listing(session, actor, listing_id)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = (
        select(CatalogReview)
        .join(User, User.id == CatalogReview.reviewer_id)
        .where(
            CatalogReview.listing_id == listing.id,
            User.disabled.is_(False),
            User.deleted_at.is_(None),
        )
    )
    after = _cursor(cursor)
    if after:
        statement = statement.where(CatalogReview.id > after)
    return _page(
        session.scalars(statement.order_by(CatalogReview.id).limit(limit + 1)).all(),
        limit,
        review_view,
    )


def my_listings(session, actor, limit=25, cursor=None):
    actor = current(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = select(CatalogListing).where(
        CatalogListing.creator_id == actor.user_id, CatalogListing.tenant_id == actor.tenant_id
    )
    after = _cursor(cursor)
    if after:
        statement = statement.where(CatalogListing.id > after)
    return _page(
        session.scalars(statement.order_by(CatalogListing.id).limit(limit + 1)).all(),
        limit,
        listing_view,
    )
