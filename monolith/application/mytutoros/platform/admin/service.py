import base64

from sqlalchemy import select

from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.catalog.service import listing_view
from mytutoros.platform.courses.service import _cursor, _page
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import OPERATOR_PERMISSIONS, actor_for_user


def require_operator(session, actor):
    actor = actor_for_user(session, actor.user_id, actor.tenant_id, actor.session_id)
    if not OPERATOR_PERMISSIONS <= actor.permissions:
        raise PlatformError("forbidden")
    return actor


def page(session, actor, model, view, limit=25, cursor=None, state=None):
    require_operator(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = select(model)
    if state:
        statement = statement.where(model.state == state)
    after = _cursor(cursor)
    if after:
        statement = statement.where(model.id > after)
    return _page(session.scalars(statement.order_by(model.id).limit(limit + 1)).all(), limit, view)


def listings(session, actor, limit=25, cursor=None, state=None):
    return page(session, actor, CatalogListing, listing_view, limit, cursor, state)


def audit_page(session, actor, limit=25, cursor=None):
    """Operator audit trail across listing moderation, catalog curation and course removal.

    All three sources use UUID primary keys, so one ``id > cursor`` skyline merges them into a
    stable stream without a second cursor position.
    """
    from mytutoros.platform.catalog.curation import audit_view as curation_audit_view
    from mytutoros.platform.catalog.models import CatalogCurationAudit
    from mytutoros.platform.courses.models import CourseAudit
    from mytutoros.platform.courses.removal import audit_view as course_audit_view
    from mytutoros.platform.moderation.models import ModerationAudit
    from mytutoros.platform.moderation.service import audit_view as moderation_audit_view

    require_operator(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    after = _cursor(cursor)
    rows = []
    sources = (
        (ModerationAudit, moderation_audit_view),
        (CatalogCurationAudit, curation_audit_view),
        (CourseAudit, course_audit_view),
    )
    for model, view in sources:
        statement = select(model).order_by(model.id).limit(limit + 1)
        if after:
            statement = statement.where(model.id > after)
        rows.extend((record.id, view(record)) for record in session.scalars(statement).all())
    rows.sort(key=lambda row: row[0])
    more = len(rows) > limit
    items = [view for _, view in rows[:limit]]
    next_cursor = (
        base64.urlsafe_b64encode(str(rows[limit - 1][0]).encode()).decode().rstrip("=")
        if more
        else None
    )
    return {"items": items, "next_cursor": next_cursor}


def preview(session, actor, listing_id):
    require_operator(session, actor)
    from mytutoros.platform.courses.models import CourseRelease
    from mytutoros.platform.courses.service import release_view
    from mytutoros.platform.paths.models import LearningPath
    from mytutoros.platform.paths.service import operator_path_detail

    listing = session.get(CatalogListing, listing_id)
    if listing is None:
        raise PlatformError("not_found")
    if listing.kind == "path":
        path = session.get(LearningPath, listing.path_id) if listing.path_id else None
        if path is None:
            raise PlatformError("not_found")
        # Operators need the full item list to moderate a path, independent of their
        # own course grants, but the projection stays read-only.
        return {"listing": listing_view(listing), "path": operator_path_detail(session, path)}
    release = session.get(CourseRelease, listing.release_id)
    if release is None:
        raise PlatformError("not_found")
    # Narrow operator moderation projection, no draft/answer/private-learning API.
    return {"listing": listing_view(listing), "release": release_view(release)}
