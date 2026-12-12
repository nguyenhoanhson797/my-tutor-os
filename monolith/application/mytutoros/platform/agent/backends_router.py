"""Read-only detection of the own-account agent backends (0.0.8 slice 1), plus
the per-engine prefs the AI & Models page writes (slice 2c).

``GET /agent/backends`` answers the settings page's first question — what is
installed here and signed in — without a provider form. It is behind
``PLATFORM_AGENT_BACKENDS_ENABLED`` (default off), read once per request from
``app.state.settings`` so a deployment can keep the route dark until the web
side consumes it.

The GET only reads: it runs each CLI's own version/status/model commands and
returns what they say, with this owner's prefs merged onto each row. No token
file, prompt or login flow is involved. The probe result is cached briefly
(30 s, item 253) so repeat loads do not respawn every CLI command; a sign-in
or install is picked up at the latest when that TTL expires, and the
save-time probe in settings invalidates the cache first.

The answer describes the *host*, not a tenant: it is meant for the local and
desktop profiles, where the machine is the learner's own. That is why it stays
off by default in a shared deployment.

``PUT /agent/backends/{backend_id}/prefs`` is the one write: the enable toggle
and the display name of one engine row (a probe id, or ``"provider"`` for the
API provider row). It is flag-gated with the GET and admin-gated like the other
tutor-backend writes.
"""

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict

from mytutoros.platform.agent import backend_prefs
from mytutoros.platform.dependencies import get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.services.subagent.backend_probe import probe_backends, selectable_for_tutor

router = APIRouter(tags=["agent-backends"])


class BackendPrefsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Partial update: an absent field is left unchanged. `enabled` must be a real
    # boolean when sent (null is a client bug, not a "clear"); `display_name`
    # null clears the name back to the detection label. The service validates
    # the backend id against the probe specs, so a typo cannot store a row the
    # page can never show.
    enabled: bool | None = None
    display_name: str | None = None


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
    return {"backends": [_selection(health) for health in await probe_backends()]}


@router.get("/agent/backends/prefs")
def get_backends_prefs(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    response.headers["Cache-Control"] = "no-store"
    if not request.app.state.settings.agent_backends_enabled:
        raise PlatformError("not_found", "Not found")
    stored = backend_prefs.prefs_map(session, actor)
    return {
        "prefs": stored,
        # prefs_map values are already the wire shape; never re-wrap one.
        "provider_prefs": stored.get(backend_prefs.PROVIDER_BACKEND_ID)
        or backend_prefs.default_prefs(),
    }


@router.put("/agent/backends/{backend_id}/prefs")
def save_backend_prefs(
    backend_id: str,
    body: BackendPrefsInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    response.headers["Cache-Control"] = "no-store"
    if not request.app.state.settings.agent_backends_enabled:
        raise PlatformError("not_found", "Not found")
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise PlatformError("validation_error", details={"fields": {"prefs": "required"}})
    return backend_prefs.save_backend_prefs(session, actor, backend_id, changes)


def _selection(health):
    """One row of the wire contract, plus the save-side answer.

    ``selectable`` is the server's terms verdict applied to the probe (docs/design/82),
    so the web side never has to guess from ids: a row the tutor may not use is
    selectable=false with the reason, whatever its health says.
    """
    selectable, reason = selectable_for_tutor(health)
    row = health.to_dict()
    row["selectable"] = selectable
    row["selectable_reason"] = reason
    return row


def register(registry):
    registry.register_domain("agent_backends", router)
