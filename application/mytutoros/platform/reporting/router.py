from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from mytutoros.platform.context import ActorContext
from mytutoros.platform.dependencies import get_actor, get_session
from mytutoros.platform.reporting.service import organization_report

router = APIRouter(tags=["reporting"])


@router.get("/organizations/{tenant_id}/reporting")
def report(
    tenant_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return organization_report(session, actor, tenant_id)


def register(registry):
    registry.register_domain("reporting", router)
