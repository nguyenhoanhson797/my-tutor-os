from sqlalchemy import func, select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, User
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.organizations.service import manage


def organization_report(session, actor, tenant_id):
    actor = manage(session, actor)
    if tenant_id != actor.tenant_id:
        raise PlatformError("not_found")
    # Fixed aggregate projection. Never join attempts, notes, reflection or
    # memory, and never include learner identifiers or personal workspaces.
    row = session.execute(
        select(
            func.count(Enrollment.id),
            func.count(Enrollment.id).filter(Enrollment.status == "completed"),
            func.coalesce(func.avg(Enrollment.progress_percent), 0),
        )
        .join(
            Membership,
            (Membership.tenant_id == Enrollment.tenant_id)
            & (Membership.user_id == Enrollment.learner_id),
        )
        .join(User, User.id == Enrollment.learner_id)
        .where(
            Enrollment.tenant_id == tenant_id,
            Membership.revoked_at.is_(None),
            User.disabled.is_(False),
            User.deleted_at.is_(None),
        )
    ).one()
    return {
        "tenant_id": str(tenant_id),
        "enrollments": row[0],
        "completed_enrollments": row[1],
        "average_progress_percent": round(float(row[2]), 2),
        "privacy_policy": "organization_active_members_aggregate_only.v1",
    }
