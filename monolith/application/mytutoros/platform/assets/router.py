from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse

from mytutoros.api.utils.http_headers import user_file_headers
from mytutoros.platform.assets.service import (
    asset_view,
    get_asset,
    list_assets,
    remaining_bytes,
    request_asset_scan,
    resolve_asset,
    scan_worker,
    upload_asset,
)
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.ratelimit import enforce

router = APIRouter()


@router.post("/assets", status_code=201)
async def upload(
    request: Request, session=Depends(get_session), actor=Depends(require_verified_actor)
):
    storage = request.app.state.storage
    if storage is None:
        raise PlatformError("service_unavailable")
    settings = request.app.state.settings
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError("service_unavailable", "Rate limit store unavailable")
    enforce(limiter, f"upload:{actor.user_id}", settings.uploads_per_minute, 60)
    limit = settings.max_asset_bytes
    quota = settings.max_user_asset_bytes
    # Refuse a full or clearly oversized upload before buffering the body. The exact size
    # is checked again in upload_asset once the stream has been read.
    remaining = remaining_bytes(session, actor, quota)
    if remaining is not None:
        if remaining <= 0:
            raise PlatformError("validation_error", "Storage quota exceeded")
        declared = request.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > remaining:
            raise PlatformError("validation_error", "Storage quota exceeded")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > limit:
            raise PlatformError("validation_error", "Asset too large")
    asset = upload_asset(
        session,
        actor,
        request.headers.get("x-filename", "upload"),
        request.headers.get("content-type", "").split(";")[0],
        bytes(data),
        storage,
        limit,
        quota,
    )
    # The studio posts /assets/{id}/scan the moment this response lands. Commit before the
    # bytes leave; otherwise that read can answer 404 for a row that already exists (the
    # session dependency commits after the response, not before it).
    session.commit()
    return {"id": str(asset.id), "status": asset.status}


@router.get("/assets")
def assets(
    course_id: UUID | None = Query(None),
    mine: bool = Query(False),
    limit: int = Query(25, ge=1, le=100),
    cursor: str | None = None,
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    return list_assets(session, actor, course_id, mine, limit, cursor)


@router.get("/assets/{asset_id}")
def metadata(asset_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return asset_view(session, actor, asset_id)


@router.get("/assets/{asset_id}/content")
def content(
    asset_id: UUID, request: Request, session=Depends(get_session), actor=Depends(require_actor)
):
    asset = get_asset(session, actor, asset_id)
    if request.app.state.storage is None:
        raise PlatformError("service_unavailable")
    body = request.app.state.storage.read(asset.object_key)

    def chunks():
        try:
            while chunk := body.read(65536):
                yield chunk
        finally:
            body.close()

    return StreamingResponse(
        chunks(),
        media_type=asset.mime_type,
        headers=user_file_headers(
            {
                "Cache-Control": "private, no-store",
                "Content-Disposition": "attachment",
            }
        ),
    )


def register(registry):
    from mytutoros.platform.jobs.service import JobHandler

    registry.register_domain(
        "assets",
        router,
        {"asset": resolve_asset},
        {"asset.scan": JobHandler("asset.write", scan_worker)},
    )


@router.post("/assets/{asset_id}/scan", status_code=202)
def request_scan(
    asset_id: UUID,
    idempotency_key: str = Header(alias="Idempotency-Key"),
    session=Depends(get_session),
    actor=Depends(require_actor),
):
    from mytutoros.platform.jobs.router import job_view

    job = request_asset_scan(session, actor, asset_id, idempotency_key)
    # The client polls /jobs/{id} as soon as this response lands; the job row must be visible
    # to that read, so commit before the response instead of after it.
    session.commit()
    return job_view(job)
