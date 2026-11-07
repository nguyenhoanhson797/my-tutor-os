from fastapi import APIRouter, Depends, Query

from mytutoros.platform.dependencies import get_session, require_actor

from . import service

router = APIRouter(tags=["search"])


@router.get("/search")
def search(
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=10, ge=1, le=100),
    actor=Depends(require_actor),
    session=Depends(get_session),
):
    return service.search(session, actor, q, limit)


def register(registry):
    registry.register_domain("search", router, {}, {})
