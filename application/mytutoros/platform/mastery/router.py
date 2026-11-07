from fastapi import APIRouter, Depends

from mytutoros.platform.dependencies import get_session, require_actor

from . import service

router = APIRouter(tags=["mastery"])


@router.get("/mastery/topics")
def topics(actor=Depends(require_actor), session=Depends(get_session)):
    return service.topics(session, actor)


def register(registry):
    registry.register_domain("mastery", router, {}, {})
