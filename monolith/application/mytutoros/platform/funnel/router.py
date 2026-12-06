from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.clientip import client_ip
from mytutoros.platform.dependencies import check_csrf, get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.funnel import service
from mytutoros.platform.identity.service import load_session
from mytutoros.platform.ratelimit import enforce

router = APIRouter(tags=["funnel"])

# One screen change is one small request, so a wave-1 visit cannot come near this. The cap
# exists so a broken or hostile client cannot fill the table from one address.
PER_MINUTE_PER_IP = 60
RATE_WINDOW_SECONDS = 60


class FunnelEventInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_type: str = Field(min_length=1, max_length=40)
    screen: str = Field(min_length=1, max_length=120)
    visit_id: str | None = Field(default=None, min_length=8, max_length=64)
    props: dict | None = None


class FunnelBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    events: list[FunnelEventInput] = Field(min_length=1, max_length=service.MAX_BATCH)


def funnel_actor(request: Request, session=Depends(get_session)):
    check_csrf(request, session)
    return load_session(session, request.cookies.get("mt_session"))


@router.post("/funnel/events", status_code=202)
def record_events(
    body: FunnelBatch,
    request: Request,
    session=Depends(get_session),
    actor=Depends(funnel_actor),
):
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError("service_unavailable", "Rate limit store unavailable")
    enforce(limiter, f"funnel-ip:{client_ip(request)}", PER_MINUTE_PER_IP, RATE_WINDOW_SECONDS)
    accepted = service.append(session, actor.user_id, [event.model_dump() for event in body.events])
    return {"accepted": accepted}


def register(registry):
    registry.register_domain("funnel", router)
