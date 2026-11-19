from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy.orm import Session

from mytutoros.platform.catalog.router import _limit_anonymous, optional_actor
from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses.service import parse_revision
from mytutoros.platform.dependencies import get_actor, get_session

from . import service
from .schemas import PathCreate, PathUpdate

router = APIRouter(tags=["paths"])


@router.get("/paths")
def list_paths(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    visibility: str | None = Query(None, pattern="^(private|unlisted|public)$"),
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.list_paths(session, actor, limit, cursor, visibility)


@router.get("/paths/following")
def following(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.following(session, actor, limit, cursor)


@router.post("/paths", status_code=201)
def create(
    body: PathCreate,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.create_path(
        session,
        actor,
        body.title,
        description=body.description,
        cover_asset_id=body.cover_asset_id,
        topic=body.topic,
        level=body.level,
        visibility=body.visibility,
        items=[item.model_dump() for item in body.items],
    )


@router.get("/paths/{path_id}")
def detail(
    path_id: UUID,
    request: Request,
    session: Session = Depends(get_session),
    actor: ActorContext | None = Depends(optional_actor),
):
    if actor is None:
        _limit_anonymous(request)
    return service.get_path(session, actor, path_id)


@router.patch("/paths/{path_id}")
def update(
    path_id: UUID,
    body: PathUpdate,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
    if_match: str = Header(alias="If-Match"),
):
    return service.update_path(session, actor, path_id, parse_revision(if_match), body)


@router.delete("/paths/{path_id}")
def remove(
    path_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.delete_path(session, actor, path_id)


@router.post("/paths/{path_id}/follow")
def follow(
    path_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.follow_path(session, actor, path_id)


@router.delete("/paths/{path_id}/follow")
def unfollow(
    path_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.unfollow_path(session, actor, path_id)


def register(registry):
    registry.register_domain("paths", router)
