"""Owner removal of one course: archive when someone depends on it, delete when nobody does.

Two rules decide the mode, and no caller chooses it:

- A course with a published release or an enrollment by another user is **archived**. The release
  snapshot is what a learner reads, and their enrollment, progress and attempts point at it, so
  the rows stay and the course only leaves every list. An enrolled learner keeps opening the
  release they pinned; everybody else, the owner included, gets the same ``not_found`` an unknown
  identifier gets.
- An unpublished draft nobody else enrolled in is **deleted** with its children.

Both modes run in the caller's transaction and write one immutable ``platform_course_audit`` row
(action, actor, course, ``mode`` and counts) that outlives a deleted course row. The catalog listing
is withdrawn through the creator withdraw transition, never by setting ``state`` here, and the
course's search-index rows are deleted in the same transaction; the worker's backfill skips
archived courses, so nothing puts them back.

Idempotency: a second call on an archived course answers exactly like the first (200, mode
``archived``). A deleted course has no row left, so a second call answers ``not_found``. Both
answers are the same for the owner, another user and another tenant of a course they do not own.
"""

from uuid import UUID

from sqlalchemy import and_, delete, func, or_, select, update

from mytutoros.platform.courses.models import CourseAudit, CourseDraft, utcnow
from mytutoros.platform.errors import PlatformError

ARCHIVED = "archived"
DELETED = "deleted"
ACTION = "course.removal"


def removal_plan(session, actor, course_id):
    """What a removal would do, so a client can state the consequence before it is confirmed."""
    course = _course(session, actor, course_id)
    counts = _counts(session, course)
    return {
        "course_id": str(course.id),
        "title": course.title,
        "mode": ARCHIVED if course.archived_at is not None else _mode(counts),
        "counts": counts,
    }


def remove_course(session, actor, course_id):
    course = _course(session, actor, course_id, lock=True)
    if course.archived_at is not None:
        # Idempotent: an archived course stays archived and answers the same way again.
        return _result(course.id, ARCHIVED, _counts(session, course))
    counts = _counts(session, course)
    mode = _mode(counts)
    course_id, tenant_id = course.id, course.tenant_id
    if mode == ARCHIVED:
        _withdraw(session, actor, course)
        _retire_sharing(session, course)
        _drop_index(session, course)
        course.archived_at, course.archived_by = utcnow(), actor.user_id
        course.updated_at = utcnow()
        session.flush()
    else:
        _purge(session, course)
    session.add(
        CourseAudit(
            tenant_id=tenant_id,
            actor_id=actor.user_id,
            course_id=course_id,
            action=ACTION,
            mode=mode,
            detail=counts,
        )
    )
    session.flush()
    return _result(course_id, mode, counts)


def audit_view(record):
    return {
        "id": str(record.id),
        "source": "course",
        "action": record.action,
        "mode": record.mode,
        "entity_kind": "course",
        "entity_id": str(record.course_id),
        "detail": record.detail,
        "actor_id": str(record.actor_id),
        "tenant_id": str(record.tenant_id),
        "created_at": record.created_at.isoformat(),
    }


def _course(session, actor, course_id, lock=False):
    from mytutoros.platform.courses.service import can_manage

    if not isinstance(course_id, UUID):
        raise PlatformError("not_found")
    statement = select(CourseDraft).where(
        CourseDraft.id == course_id, CourseDraft.tenant_id == actor.tenant_id
    )
    if lock:
        statement = statement.with_for_update()
    course = session.scalar(statement)
    # Another tenant, another owner and an identifier that never existed answer the same way, so
    # a caller cannot learn that a course exists from the status code or the body.
    if course is None or not can_manage(session, actor, course):
        raise PlatformError("not_found")
    return course


def _mode(counts):
    return ARCHIVED if counts["releases"] or counts["learners"] else DELETED


def _result(course_id, mode, counts):
    return {
        "course_id": str(course_id),
        "mode": mode,
        "archived": mode == ARCHIVED,
        "counts": counts,
    }


def _counts(session, course):
    from mytutoros.platform.catalog.models import CatalogListing
    from mytutoros.platform.learning.models import Enrollment
    from mytutoros.platform.search.models import CourseSearchDocument
    from mytutoros.platform.sharing.models import CourseGrant, CourseInvite

    def count(model, *where):
        return int(session.scalar(select(func.count()).select_from(model).where(*where)) or 0)

    release_ids = _release_ids(session, course.id)
    return {
        "releases": len(release_ids),
        "learners": count(
            Enrollment,
            Enrollment.course_id == course.id,
            Enrollment.learner_id != course.owner_id,
        ),
        "enrollments": count(Enrollment, Enrollment.course_id == course.id),
        "listings": count(CatalogListing, CatalogListing.release_id.in_(release_ids))
        if release_ids
        else 0,
        "grants": count(CourseGrant, CourseGrant.course_id == course.id),
        "invites": count(CourseInvite, CourseInvite.course_id == course.id),
        "search_documents": count(
            CourseSearchDocument, CourseSearchDocument.course_id == course.id
        ),
    }


def _release_ids(session, course_id):
    from mytutoros.platform.courses.models import CourseRelease

    return session.scalars(
        select(CourseRelease.id).where(CourseRelease.course_id == course_id)
    ).all()


def _listing_ids(session, course_id):
    from mytutoros.platform.catalog.models import CatalogListing

    release_ids = _release_ids(session, course_id)
    if not release_ids:
        return []
    return session.scalars(
        select(CatalogListing.id).where(CatalogListing.release_id.in_(release_ids))
    ).all()


def _withdraw(session, actor, course):
    """Withdraw each publicly visible listing through the creator withdraw transition.

    ``approved`` is the one state the public catalog serves and the one the withdraw transition
    accepts. A listing in any other moderation state is already invisible, so it is left for the
    operator history that put it there.
    """
    from mytutoros.platform.catalog.models import CatalogListing
    from mytutoros.platform.catalog.service import withdraw_listing

    release_ids = _release_ids(session, course.id)
    if not release_ids:
        return
    listing_ids = session.scalars(
        select(CatalogListing.id)
        .where(
            CatalogListing.release_id.in_(release_ids),
            CatalogListing.kind == "course",
            CatalogListing.state == "approved",
        )
        .with_for_update()
    ).all()
    for listing_id in listing_ids:
        withdraw_listing(session, actor, listing_id)


def _retire_sharing(session, course):
    """Close the live grants and pending invites of a course that just left every list.

    ``_resolved`` already refuses an archived course, so this is not the access check: it makes
    the data agree with the answer. A revoked grant and a spent invite cannot be redeemed back into
    a course nobody can open, and the owner's sharing screen stops offering them.
    """
    from mytutoros.platform.sharing.models import CourseGrant, CourseInvite

    session.execute(
        update(CourseGrant)
        .where(CourseGrant.course_id == course.id, CourseGrant.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    session.execute(
        update(CourseInvite)
        .where(CourseInvite.course_id == course.id, CourseInvite.revoked_at.is_(None))
        .values(revoked_at=utcnow(), token_digest=None)
    )


def _drop_index(session, course):
    from mytutoros.platform.search.course import drop_course_documents

    drop_course_documents(session, course.id)


def _purge(session, course):
    """Delete a draft and every row that points at it, children first."""
    from mytutoros.platform.agent.models import DraftProposal
    from mytutoros.platform.catalog.models import (
        CatalogCollectionItem,
        CatalogListing,
        CatalogReview,
        FeaturedListing,
    )
    from mytutoros.platform.courses.models import CourseRelease, ReleaseAnswer
    from mytutoros.platform.learning.models import (
        Attempt,
        Enrollment,
        LearningActivity,
        LearningCommand,
        LessonProgress,
        PrivateNote,
    )
    from mytutoros.platform.moderation.models import ModerationAudit, ModerationReport
    from mytutoros.platform.organizations.models import LinkRedemption
    from mytutoros.platform.sharing.models import CourseGrant, CourseInvite

    release_ids = _release_ids(session, course.id)
    enrollment_ids = session.scalars(
        select(Enrollment.id).where(Enrollment.course_id == course.id)
    ).all()
    listing_ids = _listing_ids(session, course.id)
    grant_ids = session.scalars(
        select(CourseGrant.id).where(CourseGrant.course_id == course.id)
    ).all()

    if grant_ids:
        session.execute(delete(LinkRedemption).where(LinkRedemption.grant_id.in_(grant_ids)))
    if enrollment_ids:
        for model in (Attempt, PrivateNote, LessonProgress, LearningActivity):
            session.execute(delete(model).where(model.enrollment_id.in_(enrollment_ids)))
        session.execute(
            delete(CatalogReview).where(CatalogReview.enrollment_id.in_(enrollment_ids))
        )
        # Last, because the rows above point at the enrollment.
        session.execute(delete(Enrollment).where(Enrollment.id.in_(enrollment_ids)))
    if listing_ids:
        for model in (FeaturedListing, CatalogCollectionItem):
            session.execute(delete(model).where(model.listing_id.in_(listing_ids)))
        # A listing that dies with its course takes its reports and moderation history with it,
        # exactly as a deleted personal path does.
        for model in (ModerationReport, ModerationAudit):
            session.execute(delete(model).where(model.listing_id.in_(listing_ids)))
        session.execute(delete(CatalogListing).where(CatalogListing.id.in_(listing_ids)))
    session.execute(delete(CourseGrant).where(CourseGrant.course_id == course.id))
    session.execute(delete(CourseInvite).where(CourseInvite.course_id == course.id))
    # Draft proposals are the agent's staged operations on this draft; without the draft they
    # describe nothing, and their ops hold course content.
    session.execute(delete(DraftProposal).where(DraftProposal.course_id == course.id))
    _drop_index(session, course)
    # The owner's own command ledger: the stored result names the course it belongs to, which is
    # the only course key this table has. A command for another course is not touched.
    session.execute(
        delete(LearningCommand).where(
            LearningCommand.tenant_id == course.tenant_id,
            LearningCommand.actor_id == course.owner_id,
            LearningCommand.result["course_id"].astext == str(course.id),
        )
    )
    _drop_notifications(session, course, listing_ids)
    if release_ids:
        session.execute(delete(ReleaseAnswer).where(ReleaseAnswer.release_id.in_(release_ids)))
        session.execute(delete(CourseRelease).where(CourseRelease.id.in_(release_ids)))
    session.execute(delete(CourseDraft).where(CourseDraft.id == course.id))


def _drop_notifications(session, course, listing_ids):
    """Course and listing notices in the course's own tenant. Other tenants' rows are untouched."""
    from mytutoros.platform.notifications.models import Notification

    stale = [Notification.ref["course_id"].astext == str(course.id)]
    if listing_ids:
        stale.append(
            and_(
                Notification.ref["type"].astext == "listing",
                Notification.ref["id"].astext.in_([str(listing_id) for listing_id in listing_ids]),
            )
        )
    session.execute(
        delete(Notification).where(Notification.tenant_id == course.tenant_id, or_(*stale))
    )
