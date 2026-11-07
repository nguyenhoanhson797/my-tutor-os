from uuid import UUID

from fastapi import APIRouter, Depends

from mytutoros.platform.dependencies import get_session, require_actor
from mytutoros.platform.jobs.service import cancel_job, get_job

router = APIRouter()


def job_view(job):
    return dict(
        id=str(job.id),
        kind=job.kind,
        state=job.state,
        attempt_count=job.attempt_count,
        result_ref=job.result_ref,
        error_code=job.error_code,
        created_at=job.created_at,
        updated_at=job.updated_at,
    )


@router.get("/jobs/{job_id}")
def read(job_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return job_view(get_job(session, actor, job_id))


@router.post("/jobs/{job_id}/cancel")
def cancel(job_id: UUID, session=Depends(get_session), actor=Depends(require_actor)):
    return job_view(cancel_job(session, actor, job_id))


def register(registry):
    registry.register_domain("jobs", router, {}, {})
