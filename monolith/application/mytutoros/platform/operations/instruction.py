"""Explicit retained-enrollment exception, never public access by deletion."""

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Tenant, User, utcnow
from mytutoros.platform.operations.models import InstructionDisposition


def guard_release(session, actor, release, *, action="release.read"):
    from mytutoros.platform.database import RELEASE_GUARD_CACHE

    cache = session.info.get(RELEASE_GUARD_CACHE)
    key = (actor.user_id, release.id, action)
    if cache is not None and key in cache:
        return cache[key]
    owner = session.get(User, release.owner_id)
    tenant = session.get(Tenant, release.tenant_id)
    ledger = session.info.get("deletion_ledger")
    suppressed = bool(owner and owner.deleted_at) or bool(
        ledger and ledger.contains(release.owner_id)
    )
    if not suppressed or tenant and tenant.kind == "organization":
        result = False
    else:
        disposition = session.get(InstructionDisposition, release.id)
        if (
            not disposition
            or disposition.state != "retained_instruction"
            or action != "release.read"
        ):
            raise PlatformError("not_found")
        from mytutoros.platform.learning.models import Enrollment

        enrolled = session.scalar(
            select(Enrollment.id).where(
                Enrollment.release_id == release.id,
                Enrollment.learner_id == actor.user_id,
                Enrollment.tenant_id == actor.tenant_id,
            )
        )
        if not enrolled:
            raise PlatformError("not_found")
        result = True
    session.info.setdefault(RELEASE_GUARD_CACHE, {})[key] = result
    return result


def classify_instruction(session, actor, release_id, state):
    if "platform.operator" not in actor.permissions:
        raise PlatformError("forbidden")
    if state not in {"retained_instruction", "takedown"}:
        raise PlatformError("validation_error")
    row = session.get(InstructionDisposition, release_id)
    if row is None:
        raise PlatformError("not_found")
    # Retention is only a reviewed declaration of non-personal instruction,
    # not an automated PII detector. A takedown cannot silently be reopened.
    if row.state == "takedown" and state != "takedown":
        raise PlatformError("conflict")
    row.state, row.reviewer_id, row.reviewed_at = state, actor.user_id, utcnow()
    row.reason_code = (
        "instruction_no_personal_data" if state == "retained_instruction" else "privacy_takedown"
    )
    return {"release_id": str(release_id), "state": state}
