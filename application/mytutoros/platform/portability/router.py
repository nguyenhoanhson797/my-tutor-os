from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request
from fastapi.responses import Response

from mytutoros.platform.content.registry import StrictModel
from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.portability import service

router = APIRouter(tags=["portability"])


class ImportInput(StrictModel):
    upload_id: UUID


def _configure(request, session):
    session.info["platform_storage"] = getattr(request.app.state, "storage", None)
    session.info["platform_scanner"] = getattr(request.app.state, "scanner", None)


@router.post("/releases/{release_id}/exports")
def export(
    release_id: UUID,
    session=Depends(get_session),
    actor=Depends(require_actor),
    idempotency_key: str = Header(alias="Idempotency-Key"),
):
    job = service.export_release(session, actor, release_id, idempotency_key)
    return {"id": str(job.id), "state": job.state}


@router.post("/packages/imports")
def import_package(
    body: ImportInput,
    session=Depends(get_session),
    actor=Depends(require_actor),
    idempotency_key: str = Header(alias="Idempotency-Key"),
):
    job = service.import_package(session, actor, body.upload_id, idempotency_key)
    return {"id": str(job.id), "state": job.state}


@router.get("/packages/results/{result_id}")
def result(result_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    result = service.get_result(session, actor, result_id)
    return {"id": str(result.id), "operation": result.operation, **result.report}


@router.get("/packages/results/{result_id}/download")
def download(
    result_id: UUID, request: Request, session=Depends(get_session), actor=Depends(require_actor)
):
    _configure(request, session)
    result = service.get_result(session, actor, result_id)
    if result.operation != "export":
        from mytutoros.platform.errors import PlatformError

        raise PlatformError("not_found")
    data = service._read(service._storage(session), result.object_key)
    return Response(
        data,
        media_type="application/zip",
        headers={
            "Content-Disposition": 'attachment; filename="course.coursepkg"',
            "Cache-Control": "no-store",
        },
    )
