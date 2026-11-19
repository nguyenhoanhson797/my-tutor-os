from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from mytutoros.platform.catalog import service
from mytutoros.platform.clientip import client_ip
from mytutoros.platform.context import ActorContext
from mytutoros.platform.dependencies import get_actor, get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.ratelimit import enforce

router = APIRouter(tags=["catalog"])

PUBLIC_READS_PER_MINUTE = 120


class ListingInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["course", "path"] = "course"
    release_id: UUID | None = None
    path_id: UUID | None = None
    category: str = Field(min_length=1, max_length=80)
    language: str = Field(min_length=1, max_length=20)
    topic: str | None = Field(default=None, min_length=1, max_length=80)
    level: str | None = Field(default=None, pattern="^(beginner|intermediate|advanced)$")
    duration_minutes: int | None = Field(default=None, ge=1, le=100000)


class ReviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rating: int = Field(ge=1, le=5, strict=True)
    text: str = Field(min_length=1, max_length=2000)


def optional_actor(request: Request, session: Session = Depends(get_session)):
    """The signed-in actor, or None for an anonymous caller.

    A stale cookie, or a tenant header the user does not belong to, counts as anonymous.
    Public reads then answer as they do for anyone else instead of returning 404.
    """
    if not request.cookies.get("mt_session"):
        return None
    try:
        return require_actor(request, session)
    except PlatformError as error:
        if error.code in {"unauthenticated", "not_found"}:
            return None
        raise


def _limit_anonymous(request: Request):
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError("service_unavailable", "Rate limit store unavailable")
    enforce(limiter, f"catalog-public:{client_ip(request)}", PUBLIC_READS_PER_MINUTE, 60)


@router.get("/catalog/listings")
def search(
    request: Request,
    q: str = Query("", max_length=200),
    category: str | None = None,
    language: str | None = None,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    topic: list[str] = Query(default=[], alias="topic[]"),
    level: list[Literal["beginner", "intermediate", "advanced"]] = Query(
        default=[], alias="level[]"
    ),
    duration: str | None = Query(None, pattern="^(lt60|60to180|180to360|gt360)$"),
    min_rating: float | None = Query(None, ge=0, le=5),
    sort: str | None = Query(None, pattern="^(popular|newest|rating)$"),
    kind: Literal["course", "path"] | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext | None = Depends(optional_actor),
):
    if actor is None:
        _limit_anonymous(request)
    return service.search(
        session,
        actor,
        q,
        category,
        language,
        limit=limit,
        cursor=cursor,
        topics=topic,
        levels=level,
        duration=duration,
        min_rating=min_rating,
        sort=sort,
        kind=kind,
    )


@router.post("/catalog/listings", status_code=201)
def submit(
    body: ListingInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    if body.kind == "course":
        if body.release_id is None or body.path_id is not None:
            raise PlatformError("validation_error", "A course listing requires release_id")
        return service.submit_listing(
            session,
            actor,
            body.release_id,
            body.category,
            body.language,
            topic=body.topic,
            level=body.level,
            duration_minutes=body.duration_minutes,
        )
    if body.path_id is None or body.release_id is not None:
        raise PlatformError("validation_error", "A path listing requires path_id")
    return service.submit_path_listing(
        session,
        actor,
        body.path_id,
        body.category,
        body.language,
        topic=body.topic,
        level=body.level,
        duration_minutes=body.duration_minutes,
    )


@router.get("/catalog/my-listings")
def mine(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.my_listings(session, actor, limit, cursor)


@router.get("/catalog/listings/{listing_id}")
def preview(
    listing_id: UUID,
    request: Request,
    session: Session = Depends(get_session),
    actor: ActorContext | None = Depends(optional_actor),
):
    if actor is None:
        _limit_anonymous(request)
    return service.detail(session, actor, listing_id)


@router.delete("/catalog/listings/{listing_id}")
def withdraw(
    listing_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.withdraw_listing(session, actor, listing_id)


@router.get("/catalog/listings/{listing_id}/reviews")
def reviews(
    listing_id: UUID,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.list_reviews(session, actor, listing_id, limit, cursor)


@router.post("/catalog/listings/{listing_id}/reviews", status_code=201)
def review(
    listing_id: UUID,
    body: ReviewInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.review_listing(session, actor, listing_id, body.rating, body.text)


@router.get("/catalog/creators/{creator_id}")
def creator(
    creator_id: UUID,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return service.creator_page(session, actor, creator_id, limit, cursor)


def register(registry):
    registry.register_domain("catalog", router)
    from mytutoros.platform.catalog.curation import register as register_curation

    register_curation(registry)
