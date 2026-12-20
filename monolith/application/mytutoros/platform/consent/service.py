from sqlalchemy import and_, select

from mytutoros.platform.consent.models import ConsentRecord
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

TEXT_VERSION = "2026-12-20"
SERVICE = "service"
AI_TUTOR = "ai_tutor"
PRODUCT_EMAIL = "product_email"
MARKETPLACE = "marketplace"
# Stored identifier, not the current age: the purpose id was written when the
# minimum was 16. Keep it so existing consent rows stay readable; the minimum
# age itself is 18 since 2026-12-20 (owner decision, item 504 D4).
AGE_CONFIRMATION = "age_16_plus"
OPTIONAL_PURPOSES = (AI_TUTOR, PRODUCT_EMAIL, MARKETPLACE)
MINIMUM_AGE_MESSAGE = (
    "You must be 18 or older to create an account. We do not offer a way for a parent or "
    "guardian to consent on a learner's behalf yet, so this account cannot be created "
    "without confirming that you are 18 or older."
)


def record_signup(session, user_id, *, optional, age_confirmed, when=None):
    """Write one row per purpose shown at signup. Refuses before anything is stored."""
    if age_confirmed is not True:
        raise PlatformError("age_requirement_not_met", MINIMUM_AGE_MESSAGE, status_code=403)
    when = when or utcnow()
    rows = [(SERVICE, True), (AGE_CONFIRMATION, True)]
    rows += [(purpose, purpose in optional) for purpose in OPTIONAL_PURPOSES]
    for purpose, granted in rows:
        session.add(
            ConsentRecord(
                user_id=user_id,
                purpose=purpose,
                granted=granted,
                text_version=TEXT_VERSION,
                granted_at=when if granted else None,
                created_at=when,
            )
        )
    session.flush()


def active_grant(session, user_id, purpose):
    return session.scalar(
        select(ConsentRecord).where(
            and_(
                ConsentRecord.user_id == user_id,
                ConsentRecord.purpose == purpose,
                ConsentRecord.granted.is_(True),
                ConsentRecord.withdrawn_at.is_(None),
            )
        )
    )


def withdraw(session, user_id, purpose, when=None):
    """Stamp the active grant as withdrawn. The row stays; nothing is deleted."""
    if purpose not in OPTIONAL_PURPOSES:
        raise PlatformError("validation_error", "This consent cannot be withdrawn here")
    row = active_grant(session, user_id, purpose)
    if row is None:
        raise PlatformError("not_found", "No active consent for this purpose")
    row.withdrawn_at = when or utcnow()
    session.flush()
    return row


def grant(session, user_id, purpose, when=None):
    """Re-grant an optional purpose: a new row, so the earlier withdrawal stays on record."""
    if purpose not in OPTIONAL_PURPOSES:
        raise PlatformError("validation_error", "This consent cannot be granted here")
    if active_grant(session, user_id, purpose) is not None:
        return None
    when = when or utcnow()
    row = ConsentRecord(
        user_id=user_id,
        purpose=purpose,
        granted=True,
        text_version=TEXT_VERSION,
        granted_at=when,
        created_at=when,
    )
    session.add(row)
    session.flush()
    return row


def state(session, user_id):
    rows = session.scalars(
        select(ConsentRecord)
        .where(ConsentRecord.user_id == user_id)
        .order_by(ConsentRecord.created_at, ConsentRecord.id)
    ).all()
    latest = {row.purpose: row for row in rows}
    return {
        purpose: {
            "granted": bool(row.granted and row.withdrawn_at is None),
            "text_version": row.text_version,
            "granted_at": row.granted_at.isoformat() if row.granted_at else None,
            "withdrawn_at": row.withdrawn_at.isoformat() if row.withdrawn_at else None,
        }
        for purpose, row in latest.items()
    }
