from sqlalchemy import select

from mytutoros.platform.admin.service import require_operator
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.catalog.service import _id, approved_listing, current, listing_view
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.moderation.models import ModerationAudit, ModerationReport
from mytutoros.platform.notifications.service import notify


def _reason(text):
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 2000:
        raise PlatformError("validation_error")
    return text.strip()


def _lock(session, listing_id):
    listing = session.scalar(
        select(CatalogListing)
        .where(CatalogListing.id == _id(listing_id))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if listing is None:
        raise PlatformError("not_found")
    return listing


def _transition(session, actor, listing, action, state, reason):
    previous = listing.state
    listing.state, listing.updated_at = state, utcnow()
    session.add(
        ModerationAudit(
            listing_id=listing.id,
            actor_id=actor.user_id,
            action=action,
            reason=reason,
            previous_state=previous,
            new_state=state,
        )
    )
    session.flush()
    # Domain change, durable audit and outbox are atomic. Operator active tenant
    # scopes the event, not an invented membership in the creator workspace.
    from uuid import uuid4

    from mytutoros.platform.context import ResourceRef
    from mytutoros.platform.events.outbox import append_event

    append_event(
        session,
        actor,
        "catalog.moderated.v1",
        ResourceRef("catalog_listing", listing.id, actor.tenant_id),
        str(uuid4()),
        {"listing_id": str(listing.id), "action": action, "state": state},
    )
    return listing_view(listing)


def decide_listing(session, actor, listing_id, decision, reason):
    actor = require_operator(session, actor)
    reason = _reason(reason)
    listing = _lock(session, listing_id)
    states = {
        "approve": "approved",
        "reject": "rejected",
        "suspend": "suspended",
        "restore": "approved",
    }
    if decision not in states:
        raise PlatformError("validation_error")
    if (
        decision in {"approve", "reject"}
        and listing.state not in {"pending", "appealed"}
        or decision == "suspend"
        and listing.state != "approved"
        or decision == "restore"
        and listing.state not in {"removed", "suspended"}
    ):
        raise PlatformError("conflict", "Listing is not in the required moderation state")
    result = _transition(session, actor, listing, decision, states[decision], reason)
    # Every decision that changes public visibility tells the creator. Suspend removes the listing
    # from the public catalog (approved_query), so it notifies like takedown does.
    if decision in {"approve", "reject", "suspend", "restore"}:
        _notify_creator(session, listing, decision)
    return result


# Creator notice per decision. Same transaction as the decision, so the notice and the state agree.
CREATOR_NOTICES = {
    "approve": ("listing_approved", "Listing approved"),
    "reject": ("listing_rejected", "Listing not approved"),
    "takedown": ("listing_removed", "Listing removed"),
    "suspend": ("listing_suspended", "Listing suspended"),
    "restore": ("listing_restored", "Listing restored"),
}


def _notify_creator(session, listing, decision):
    """Same transaction as the decision. The automated-check path must call this too."""
    kind, title = CREATOR_NOTICES[decision]
    notify(
        session,
        listing.tenant_id,
        listing.creator_id,
        kind,
        title,
        listing.title,
        {"type": "listing", "id": str(listing.id)},
        # updated_at moves with each transition, so a repeat decision on the same listing is not deduped away.
        dedupe_key=f"listing:{listing.id}:{decision}:{listing.updated_at.isoformat()}",
    )


def report_view(record):
    return {
        "id": str(record.id),
        "listing_id": str(record.listing_id),
        "reason": record.reason,
        "description": record.description,
        "state": record.state,
        "created_at": record.created_at.isoformat(),
    }


def report_listing(session, actor, listing_id, reason, description):
    actor = current(session, actor)
    listing = approved_listing(session, actor, listing_id, lock=True)
    if reason not in {"copyright", "unsafe", "misleading", "abuse", "other"}:
        raise PlatformError("validation_error")
    description = _reason(description)
    if session.scalar(
        select(ModerationReport.id).where(
            ModerationReport.listing_id == listing.id,
            ModerationReport.reporter_id == actor.user_id,
            ModerationReport.state == "open",
        )
    ):
        raise PlatformError("conflict", "You already have an open report")
    report = ModerationReport(
        listing_id=listing.id,
        reporter_id=actor.user_id,
        tenant_id=actor.tenant_id,
        reason=reason,
        description=description,
    )
    session.add(report)
    session.flush()
    return report_view(report)


def resolve_report(session, actor, report_id, decision, reason):
    actor = require_operator(session, actor)
    reason = _reason(reason)
    report = session.scalar(
        select(ModerationReport).where(ModerationReport.id == report_id).with_for_update()
    )
    if report is None:
        raise PlatformError("not_found")
    if report.state != "open":
        raise PlatformError("conflict")
    if decision not in {"dismiss", "takedown"}:
        raise PlatformError("validation_error")
    listing = _lock(session, report.listing_id)
    # Only an approved listing is public. Taking down anything else would send a removal notice
    # for a listing nobody could see, so the operator must dismiss the report instead.
    if decision == "takedown" and listing.state != "approved":
        raise PlatformError("conflict", "Listing is not public; dismiss the report instead")
    if decision == "dismiss":
        # A dismissal changes only the report. The listing, its updated_at and the audit log stay as they are.
        report.state = "dismissed"
        return report_view(report)
    report.state = "actioned"
    _transition(session, actor, listing, decision, "removed", reason)
    _notify_creator(session, listing, "takedown")
    return report_view(report)


def appeal_listing(session, actor, listing_id, reason):
    actor = current(session, actor)
    reason = _reason(reason)
    listing = _lock(session, listing_id)
    if listing.creator_id != actor.user_id or listing.tenant_id != actor.tenant_id:
        raise PlatformError("not_found")
    if listing.state not in {"suspended", "rejected", "removed"}:
        raise PlatformError("conflict")
    return _transition(session, actor, listing, "appeal", "appealed", reason)


def audit_view(record):
    return {
        "id": str(record.id),
        "source": "moderation",
        "listing_id": str(record.listing_id),
        "action": record.action,
        "reason": record.reason,
        "previous_state": record.previous_state,
        "new_state": record.new_state,
        "created_at": record.created_at.isoformat(),
    }
