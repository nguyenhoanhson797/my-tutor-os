from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import StreamingResponse

from mytutoros.platform.assets.service import (
    asset_view,
    get_asset,
    list_assets,
    request_asset_scan,
    resolve_asset,
    scan_worker,
    upload_asset,
)
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor

router = APIRouter()


@router.post("/assets", status_code=201)
async def upload(
    request: Request, session=Depends(get_session), actor=Depends(require_verified_actor)
):
    storage = request.app.state.storage
    if storage is None:
        raise PlatformError("service_unavailable")
    limit = request.app.state.settings.max_asset_bytes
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
    )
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
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "attachment",
        },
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

    return job_view(request_asset_scan(session, actor, asset_id, idempotency_key))
