"""Featured listings, curated collections and organization public profiles.

Only operators curate featured items and collections. An organization profile is readable
publicly once published and managed by an operator or by that organization's own admins.
Every public read filters to approved listings, so unpublished or taken-down data never leaks.
"""

import base64
import re
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.orm import Session

from mytutoros.platform.admin.service import require_operator
from mytutoros.platform.catalog.models import (
    CatalogCollection,
    CatalogCollectionItem,
    CatalogCurationAudit,
    CatalogListing,
    FeaturedListing,
    OrganizationProfile,
)
from mytutoros.platform.catalog.router import _limit_anonymous, optional_actor
from mytutoros.platform.catalog.service import (
    _creator,
    approved_query,
    creators_map,
    current,
    listing_view,
)
from mytutoros.platform.context import ActorContext
from mytutoros.platform.dependencies import get_actor, get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Tenant, User, utcnow

MAX_FEATURED = 50
MAX_COLLECTION_ITEMS = 100
SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
URL_PREFIXES = ("http://", "https://")


def _validate_slug(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 80 or not SLUG.fullmatch(value):
        raise PlatformError("validation_error", "Invalid slug")
    return value


def _validate_text(value, limit, *, required=False):
    if value is None:
        if required:
            raise PlatformError("validation_error")
        return None
    if not isinstance(value, str) or (required and not value.strip()) or len(value) > limit:
        raise PlatformError("validation_error")
    return value.strip()


def _validate_url(value):
    if value is None:
        return None
    value = _validate_text(value, 500)
    if not value:
        return None
    if not value.startswith(URL_PREFIXES):
        raise PlatformError("validation_error", "URL must be http or https")
    return value


def _validate_id_list(values, maximum):
    if not isinstance(values, list) or len(values) > maximum:
        raise PlatformError("validation_error")
    if any(not isinstance(value, UUID) for value in values):
        raise PlatformError("validation_error")
    if len(set(values)) != len(values):
        raise PlatformError("validation_error", "Duplicate listings are not allowed")
    return values


def _pair_cursor(value):
    if value is None:
        return None
    try:
        decoded = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4)).decode()
        position, raw = decoded.split(":", 1)
        return int(position), UUID(raw)
    except (ValueError, UnicodeError) as error:
        raise PlatformError("validation_error", "Invalid cursor") from error


def _pair_next(record):
    return base64.urlsafe_b64encode(f"{record.position}:{record.id}".encode()).decode().rstrip("=")


def _after(statement, model, cursor):
    pair = _pair_cursor(cursor)
    if pair is None:
        return statement
    position, identifier = pair
    return statement.where(
        or_(
            model.position > position,
            and_(model.position == position, model.id > identifier),
        )
    )


def _approved_listing(session, listing_id):
    record = session.get(CatalogListing, listing_id)
    if record is None or record.state != "approved":
        raise PlatformError("validation_error", "Featured items must be approved listings")
    return record


def _audit(session, actor, action, entity_kind, entity_id=None, detail=None):
    """Every curation write leaves one durable row with the acting operator."""
    session.add(
        CatalogCurationAudit(
            actor_id=actor.user_id,
            action=action,
            entity_kind=entity_kind,
            entity_id=entity_id,
            detail=detail or {},
        )
    )
    session.flush()


def audit_view(record):
    return {
        "id": str(record.id),
        "source": "curation",
        "action": record.action,
        "entity_kind": record.entity_kind,
        "entity_id": str(record.entity_id) if record.entity_id else None,
        "detail": record.detail,
        "actor_id": str(record.actor_id),
        "created_at": record.created_at.isoformat(),
    }


def list_curation_audit(session, actor, limit=25, cursor=None):
    require_operator(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    from mytutoros.platform.courses.service import _cursor

    statement = select(CatalogCurationAudit).order_by(CatalogCurationAudit.id).limit(limit + 1)
    after = _cursor(cursor)
    if after:
        statement = statement.where(CatalogCurationAudit.id > after)
    rows = session.scalars(statement).all()
    items = [audit_view(record) for record in rows[:limit]]
    next_cursor = (
        base64.urlsafe_b64encode(str(rows[limit - 1].id).encode()).decode().rstrip("=")
        if len(rows) > limit
        else None
    )
    return {"items": items, "next_cursor": next_cursor}


def _featured_view(session, record, listing, public=False, *, creator=None):
    # ``creator`` pre-resolved by callers (batched via creators_map) so the
    # per-row _creator() round-trip stays opt-in for single-row callers.
    if creator is None:
        creator = _creator(session, listing)
    return {
        "position": record.position,
        "listing": listing_view(listing, creator, public=public),
    }


def all_featured(session, actor, limit=25, cursor=None):
    require_operator(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = (
        select(FeaturedListing, CatalogListing)
        .join(CatalogListing, CatalogListing.id == FeaturedListing.listing_id)
        .order_by(FeaturedListing.position, FeaturedListing.id)
        .limit(limit + 1)
    )
    statement = _after(statement, FeaturedListing, cursor)
    rows = session.execute(statement).all()
    creators = creators_map(session, [listing.creator_id for _, listing in rows[:limit]])
    items = [
        _featured_view(session, featured, listing, creator=creators.get(listing.creator_id))
        for featured, listing in rows[:limit]
    ]
    next_cursor = _pair_next(rows[limit - 1][0]) if len(rows) > limit else None
    return {"items": items, "next_cursor": next_cursor}


def public_featured(session, limit=25, cursor=None):
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = (
        approved_query()
        .join(FeaturedListing, FeaturedListing.listing_id == CatalogListing.id)
        .add_columns(FeaturedListing)
        .order_by(FeaturedListing.position, FeaturedListing.id)
        .limit(limit + 1)
    )
    statement = _after(statement, FeaturedListing, cursor)
    rows = session.execute(statement).all()
    creators = creators_map(session, [listing.creator_id for listing, _ in rows[:limit]])
    items = [
        _featured_view(
            session, featured, listing, public=True, creator=creators.get(listing.creator_id)
        )
        for listing, featured in rows[:limit]
    ]
    next_cursor = _pair_next(rows[limit - 1][1]) if len(rows) > limit else None
    return {"items": items, "next_cursor": next_cursor}


def replace_featured(session, actor, listing_ids):
    require_operator(session, actor)
    _validate_id_list(listing_ids, MAX_FEATURED)
    # One batched load (was a session.get per id). Approved check preserved.
    approved_ids = set(
        session.scalars(
            select(CatalogListing.id).where(
                CatalogListing.id.in_(listing_ids),
                CatalogListing.state == "approved",
            )
        ).all()
    )
    if any(listing_id not in approved_ids for listing_id in listing_ids):
        raise PlatformError("validation_error", "Featured items must be approved listings")
    session.execute(delete(FeaturedListing))
    for position, listing_id in enumerate(listing_ids):
        session.add(
            FeaturedListing(listing_id=listing_id, position=position, created_by=actor.user_id)
        )
    _audit(
        session,
        actor,
        "featured.replaced",
        "featured",
        detail={"listing_ids": [str(listing_id) for listing_id in listing_ids]},
    )
    return all_featured(session, actor, limit=max(1, min(100, len(listing_ids) or 1)))


def _item_count(session, collection_id):
    """Count only what the public collection view shows: approved, active-creator listings."""
    return int(
        session.scalar(
            select(func.count())
            .select_from(CatalogCollectionItem)
            .join(CatalogListing, CatalogListing.id == CatalogCollectionItem.listing_id)
            .join(User, User.id == CatalogListing.creator_id)
            .where(
                CatalogCollectionItem.collection_id == collection_id,
                CatalogListing.state == "approved",
                User.disabled.is_(False),
                User.deleted_at.is_(None),
            )
        )
        or 0
    )


def collection_view(session, record):
    return {
        "id": str(record.id),
        "slug": record.slug,
        "title": record.title,
        "description": record.description,
        "cover_url": record.cover_url,
        "published": record.published,
        "position": record.position,
        "item_count": _item_count(session, record.id),
        "created_at": record.created_at.isoformat(),
        "updated_at": record.updated_at.isoformat(),
    }


def _collection(session, collection_id, lock=False):
    statement = select(CatalogCollection).where(CatalogCollection.id == collection_id)
    if lock:
        statement = statement.with_for_update()
    record = session.scalar(statement)
    if record is None:
        raise PlatformError("not_found")
    return record


def create_collection(session, actor, slug, title, description="", cover_url=None):
    require_operator(session, actor)
    slug = _validate_slug(slug)
    title = _validate_text(title, 200, required=True)
    description = _validate_text(description or "", 5000) or ""
    cover_url = _validate_url(cover_url)
    if session.scalar(select(CatalogCollection.id).where(CatalogCollection.slug == slug)):
        raise PlatformError("conflict", "Collection slug already exists")
    highest = session.scalar(select(func.max(CatalogCollection.position)))
    position = 0 if highest is None else highest + 1
    record = CatalogCollection(
        slug=slug,
        title=title,
        description=description,
        cover_url=cover_url,
        position=position,
        created_by=actor.user_id,
    )
    session.add(record)
    session.flush()
    _audit(
        session,
        actor,
        "collection.created",
        "collection",
        record.id,
        {"slug": record.slug, "published": record.published},
    )
    return collection_view(session, record)


def update_collection(session, actor, collection_id, payload):
    require_operator(session, actor)
    record = _collection(session, collection_id, lock=True)
    fields = payload.model_dump(exclude_unset=True)
    if "title" in fields:
        record.title = _validate_text(fields["title"], 200, required=True)
    if "description" in fields:
        record.description = _validate_text(fields["description"] or "", 5000) or ""
    if "cover_url" in fields:
        record.cover_url = _validate_url(fields["cover_url"])
    if "position" in fields:
        if (
            isinstance(fields["position"], bool)
            or not isinstance(fields["position"], int)
            or fields["position"] < 0
        ):
            raise PlatformError("validation_error")
        record.position = fields["position"]
    record.updated_at = utcnow()
    _audit(
        session,
        actor,
        "collection.updated",
        "collection",
        record.id,
        {key: value for key, value in fields.items() if key != "items"},
    )
    return collection_view(session, record)


def delete_collection(session, actor, collection_id):
    require_operator(session, actor)
    record = _collection(session, collection_id, lock=True)
    session.execute(
        delete(CatalogCollectionItem).where(CatalogCollectionItem.collection_id == record.id)
    )
    _audit(
        session,
        actor,
        "collection.deleted",
        "collection",
        record.id,
        {"slug": record.slug},
    )
    session.delete(record)
    session.flush()
    return {"deleted": True}


def replace_collection_items(session, actor, collection_id, listing_ids):
    require_operator(session, actor)
    record = _collection(session, collection_id, lock=True)
    _validate_id_list(listing_ids, MAX_COLLECTION_ITEMS)
    approved_ids = set(
        session.scalars(
            select(CatalogListing.id).where(
                CatalogListing.id.in_(listing_ids),
                CatalogListing.state == "approved",
            )
        ).all()
    )
    if any(listing_id not in approved_ids for listing_id in listing_ids):
        raise PlatformError("validation_error", "Featured items must be approved listings")
    session.execute(
        delete(CatalogCollectionItem).where(CatalogCollectionItem.collection_id == record.id)
    )
    for position, listing_id in enumerate(listing_ids):
        session.add(
            CatalogCollectionItem(collection_id=record.id, listing_id=listing_id, position=position)
        )
    record.updated_at = utcnow()
    _audit(
        session,
        actor,
        "collection.items_replaced",
        "collection",
        record.id,
        {"listing_ids": [str(listing_id) for listing_id in listing_ids]},
    )
    return collection_detail(session, actor, record.slug, limit=MAX_COLLECTION_ITEMS)


def _set_published(session, actor, collection_id, published):
    require_operator(session, actor)
    record = _collection(session, collection_id, lock=True)
    record.published = published
    record.updated_at = utcnow()
    _audit(
        session,
        actor,
        "collection.published" if published else "collection.unpublished",
        "collection",
        record.id,
        {"published": published},
    )
    return collection_view(session, record)


def publish_collection(session, actor, collection_id):
    return _set_published(session, actor, collection_id, True)


def unpublish_collection(session, actor, collection_id):
    return _set_published(session, actor, collection_id, False)


def all_collections(session, actor, limit=25, cursor=None):
    require_operator(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = (
        select(CatalogCollection)
        .order_by(CatalogCollection.position, CatalogCollection.id)
        .limit(limit + 1)
    )
    statement = _after(statement, CatalogCollection, cursor)
    rows = session.scalars(statement).all()
    items = [collection_view(session, record) for record in rows[:limit]]
    next_cursor = _pair_next(rows[limit - 1]) if len(rows) > limit else None
    return {"items": items, "next_cursor": next_cursor}


def public_collections(session, limit=25, cursor=None):
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = (
        select(CatalogCollection)
        .where(CatalogCollection.published.is_(True))
        .order_by(CatalogCollection.position, CatalogCollection.id)
        .limit(limit + 1)
    )
    statement = _after(statement, CatalogCollection, cursor)
    rows = session.scalars(statement).all()
    items = [collection_view(session, record) for record in rows[:limit]]
    next_cursor = _pair_next(rows[limit - 1]) if len(rows) > limit else None
    return {"items": items, "next_cursor": next_cursor}


def collection_detail(session, actor, slug, limit=25, cursor=None):
    """Published collection with only approved items. Operators may open an unpublished draft."""
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    record = session.scalar(select(CatalogCollection).where(CatalogCollection.slug == slug))
    if record is None:
        raise PlatformError("not_found")
    if not record.published:
        if actor is None:
            raise PlatformError("not_found")
        # Unpublished collections look exactly like missing ones: anonymous and signed-in
        # non-operators get 404, so the slug's existence is never revealed. Operators keep access.
        try:
            require_operator(session, actor)
        except PlatformError:
            raise PlatformError("not_found") from None
    statement = (
        approved_query()
        .join(CatalogCollectionItem, CatalogCollectionItem.listing_id == CatalogListing.id)
        .add_columns(CatalogCollectionItem)
        .where(CatalogCollectionItem.collection_id == record.id)
        .order_by(CatalogCollectionItem.position, CatalogCollectionItem.id)
        .limit(limit + 1)
    )
    statement = _after(statement, CatalogCollectionItem, cursor)
    rows = session.execute(statement).all()
    public = record.published
    items = [
        listing_view(listing, _creator(session, listing), public=public)
        for listing, _ in rows[:limit]
    ]
    next_cursor = _pair_next(rows[limit - 1][1]) if len(rows) > limit else None
    return {
        "collection": collection_view(session, record),
        "items": items,
        "next_cursor": next_cursor,
    }


def _organization_tenant(session, tenant_id):
    tenant = session.get(Tenant, tenant_id)
    if tenant is None:
        raise PlatformError("not_found")
    if tenant.kind != "organization":
        raise PlatformError("validation_error", "Profiles belong to organization tenants")
    return tenant


def _require_org_manager(session, actor, tenant_id):
    from mytutoros.platform.identity.service import OPERATOR_PERMISSIONS

    actor = current(session, actor)
    if OPERATOR_PERMISSIONS <= actor.permissions:
        return actor
    if actor.tenant_id == tenant_id and actor.roles & {"admin", "owner"}:
        return actor
    raise PlatformError("forbidden")


def organization_view(record, *, admin=False):
    view = {
        "slug": record.slug,
        "display_name": record.display_name,
        "description": record.description,
        "website_url": record.website_url,
        "published": record.published,
        "created_at": record.created_at.isoformat(),
        "updated_at": record.updated_at.isoformat(),
    }
    if admin:
        view["id"] = str(record.id)
        view["tenant_id"] = str(record.tenant_id)
    return view


def upsert_organization(
    session, actor, tenant_id, slug, display_name, description="", website_url=None, published=False
):
    _organization_tenant(session, tenant_id)
    _require_org_manager(session, actor, tenant_id)
    slug = _validate_slug(slug)
    display_name = _validate_text(display_name, 120, required=True)
    description = _validate_text(description or "", 5000) or ""
    website_url = _validate_url(website_url)
    record = session.scalar(
        select(OrganizationProfile)
        .where(OrganizationProfile.tenant_id == tenant_id)
        .with_for_update()
    )
    conflict = session.scalar(
        select(OrganizationProfile.id).where(
            OrganizationProfile.slug == slug,
            OrganizationProfile.tenant_id != tenant_id,
        )
    )
    if conflict:
        raise PlatformError("conflict", "Organization slug already exists")
    if record is None:
        record = OrganizationProfile(tenant_id=tenant_id)
        session.add(record)
    record.slug = slug
    record.display_name = display_name
    record.description = description
    record.website_url = website_url
    record.published = bool(published)
    record.updated_at = utcnow()
    _audit(
        session,
        actor,
        "organization.profile_upserted",
        "organization",
        tenant_id,
        {"slug": slug, "published": record.published},
    )
    return organization_view(record, admin=True)


def all_organizations(session, actor, limit=25, cursor=None):
    require_operator(session, actor)
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    statement = select(OrganizationProfile).order_by(OrganizationProfile.id).limit(limit + 1)
    from mytutoros.platform.courses.service import _cursor

    after = _cursor(cursor)
    if after:
        statement = statement.where(OrganizationProfile.id > after)
    rows = session.scalars(statement).all()
    items = [organization_view(record, admin=True) for record in rows[:limit]]
    next_cursor = (
        base64.urlsafe_b64encode(str(rows[limit - 1].id).encode()).decode().rstrip("=")
        if len(rows) > limit
        else None
    )
    return {"items": items, "next_cursor": next_cursor}


def public_organization(session, slug, limit=25, cursor=None):
    if not 1 <= limit <= 100:
        raise PlatformError("validation_error")
    profile = session.scalar(
        select(OrganizationProfile).where(
            OrganizationProfile.slug == slug, OrganizationProfile.published.is_(True)
        )
    )
    if profile is None:
        raise PlatformError("not_found")
    statement = approved_query().where(CatalogListing.tenant_id == profile.tenant_id)
    from mytutoros.platform.courses.service import _cursor

    after = _cursor(cursor)
    if after:
        statement = statement.where(CatalogListing.id > after)
    rows = session.scalars(statement.order_by(CatalogListing.id).limit(limit + 1)).all()
    items = [
        listing_view(record, _creator(session, record), public=True) for record in rows[:limit]
    ]
    next_cursor = (
        base64.urlsafe_b64encode(str(rows[limit - 1].id).encode()).decode().rstrip("=")
        if len(rows) > limit
        else None
    )
    return {
        "organization": organization_view(profile),
        "items": items,
        "next_cursor": next_cursor,
    }


router = APIRouter(tags=["catalog-curation"])


class FeaturedInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    listing_ids: list[UUID] = Field(default_factory=list, max_length=MAX_FEATURED)


class CollectionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)
    cover_url: str | None = Field(default=None, max_length=500)


class CollectionPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    cover_url: str | None = Field(default=None, max_length=500)
    position: int | None = Field(default=None, ge=0)


class ItemsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    listing_ids: list[UUID] = Field(default_factory=list, max_length=MAX_COLLECTION_ITEMS)


class OrganizationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slug: str = Field(min_length=1, max_length=80)
    display_name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=5000)
    website_url: str | None = Field(default=None, max_length=500)
    published: bool = False


@router.get("/catalog/featured")
def featured(
    request: Request,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    actor: ActorContext | None = Depends(optional_actor),
    session: Session = Depends(get_session),
):
    if actor is None:
        _limit_anonymous(request)
    return public_featured(session, limit, cursor)


@router.get("/catalog/collections")
def collections(
    request: Request,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    actor: ActorContext | None = Depends(optional_actor),
    session: Session = Depends(get_session),
):
    if actor is None:
        _limit_anonymous(request)
    return public_collections(session, limit, cursor)


@router.get("/catalog/collections/{slug}")
def collection(
    slug: str,
    request: Request,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    actor: ActorContext | None = Depends(optional_actor),
    session: Session = Depends(get_session),
):
    if actor is None:
        _limit_anonymous(request)
    return collection_detail(session, actor, slug, limit, cursor)


@router.get("/organizations/{slug}/public")
def organization(
    slug: str,
    request: Request,
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    actor: ActorContext | None = Depends(optional_actor),
    session: Session = Depends(get_session),
):
    if actor is None:
        _limit_anonymous(request)
    return public_organization(session, slug, limit, cursor)


@router.get("/platform-admin/catalog/featured")
def admin_featured(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return all_featured(session, actor, limit, cursor)


@router.put("/platform-admin/catalog/featured")
def set_featured(
    body: FeaturedInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return replace_featured(session, actor, body.listing_ids)


@router.get("/platform-admin/catalog/collections")
def admin_collections(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return all_collections(session, actor, limit, cursor)


@router.post("/platform-admin/catalog/collections", status_code=201)
def create_collection_route(
    body: CollectionCreate,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return create_collection(
        session, actor, body.slug, body.title, body.description, body.cover_url
    )


@router.patch("/platform-admin/catalog/collections/{collection_id}")
def update_collection_route(
    collection_id: UUID,
    body: CollectionPatch,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return update_collection(session, actor, collection_id, body)


@router.delete("/platform-admin/catalog/collections/{collection_id}")
def delete_collection_route(
    collection_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return delete_collection(session, actor, collection_id)


@router.put("/platform-admin/catalog/collections/{collection_id}/items")
def replace_items_route(
    collection_id: UUID,
    body: ItemsInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return replace_collection_items(session, actor, collection_id, body.listing_ids)


@router.post("/platform-admin/catalog/collections/{collection_id}/publish")
def publish_route(
    collection_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return publish_collection(session, actor, collection_id)


@router.post("/platform-admin/catalog/collections/{collection_id}/unpublish")
def unpublish_route(
    collection_id: UUID,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return unpublish_collection(session, actor, collection_id)


@router.get("/platform-admin/catalog/organizations")
def admin_organizations(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return all_organizations(session, actor, limit, cursor)


def _save_organization(tenant_id, body, session, actor):
    return upsert_organization(
        session,
        actor,
        tenant_id,
        body.slug,
        body.display_name,
        body.description,
        body.website_url,
        body.published,
    )


@router.put("/platform-admin/catalog/organizations/{tenant_id}")
def set_organization(
    tenant_id: UUID,
    body: OrganizationInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return _save_organization(tenant_id, body, session, actor)


@router.put("/platform-admin/catalog/organizations/{tenant_id}/profile")
def set_organization_profile(
    tenant_id: UUID,
    body: OrganizationInput,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    """The documented route. The shorter route above is kept for existing callers."""
    return _save_organization(tenant_id, body, session, actor)


@router.get("/platform-admin/catalog/audit")
def curation_audit(
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session: Session = Depends(get_session),
    actor: ActorContext = Depends(get_actor),
):
    return list_curation_audit(session, actor, limit, cursor)


def register(registry):
    registry.register_domain("catalog-curation", router)
