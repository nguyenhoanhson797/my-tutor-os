"""Read-only detection of the own-account agent backends (0.0.8 slice 1).

``GET /agent/backends`` answers the settings page's first question — what is
installed here and signed in — without a provider form. It is behind
``PLATFORM_AGENT_BACKENDS_ENABLED`` (default off), read once per request from
``app.state.settings`` so a deployment can keep the route dark until the web
side consumes it.

The route only reads: it runs each CLI's own version/status/model commands and
returns what they say. No token file, prompt or login flow is involved, and no
response is cached, because the answer changes the moment the user signs in.

The answer describes the *host*, not a tenant: it is meant for the local and
desktop profiles, where the machine is the learner's own. That is why it stays
off by default in a shared deployment.
"""

from fastapi import APIRouter, Depends, Request, Response

from mytutoros.platform.dependencies import get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.services.subagent.backend_probe import probe_backends

router = APIRouter(tags=["agent-backends"])


@router.get("/agent/backends")
async def list_backends(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    del session, actor  # auth is the dependency's job; this route reads no row
    response.headers["Cache-Control"] = "no-store"
    if not request.app.state.settings.agent_backends_enabled:
        # The route does not exist for this deployment: a 404 is the same answer
        # an older build gives, so the web side can probe once and fall back.
        raise PlatformError("not_found", "Not found")
    return {"backends": [health.to_dict() for health in await probe_backends()]}


def register(registry):
    registry.register_domain("agent_backends", router)
