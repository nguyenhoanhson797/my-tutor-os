"""HTTP routes for agent settings, keys, limits and usage (contract 04).

Everything here works while ``PLATFORM_AGENT_ENABLED`` is false: a user can save a provider, a
model, a key and the caps before the agent is switched on. Only ``POST /agent/settings/test``
refuses, because it is the one route that would call a provider; it fails with
``503 provider_unavailable`` and ``details.reason = "disabled"``.

No response carries a key. ``settings_view`` reads metadata only; ``save_key`` answers with
``last4`` and the timestamp.
"""

from time import monotonic
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.dependencies import get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.ratelimit import enforce

from . import settings_service, usage_service

router = APIRouter(tags=["agent-settings"])
TEST_PER_HOUR_USER = 10
TEST_PER_HOUR_TENANT = 60
TEST_TIMEOUT_SECONDS = 10.0
HOUR_SECONDS = 3600


class SettingsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Partial update: an absent field is left unchanged, so saving only caps does not need to
    # repeat the pair. null is answered by the service: base_url clears the override, while
    # provider/model cannot be cleared and is a field error. tutor_backend is the tutor's
    # own-account backend choice; null restores the provider default. Its shape is validated
    # in the service, against live detection, where the field errors carry details.
    provider: str | None = Field(default=None, min_length=1, max_length=40)
    model: str | None = Field(default=None, min_length=1, max_length=200)
    base_url: str | None = Field(default=None, max_length=500)
    tutor_backend: dict | None = None
    limits: dict | None = None
    allow_platform_key: bool | None = None


class GlobalLimitsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # No gt constraint here on purpose: a constraint at this layer returns a bare Pydantic 422
    # with no field details. The service refuses a non-positive value with
    # details.fields = {"limits.global.daily_usd": "must_be_positive"}, which a client can show.
    daily_usd: float | None = Field(
        default=None, description="USD. Must be greater than zero; null restores the env default."
    )
    monthly_usd: float | None = Field(
        default=None, description="USD. Must be greater than zero; null restores the env default."
    )
    allow_platform_key: bool | None = None


class SpendLimitsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # One layer per call: scope says which, user_id names the member for a per-member save (a
    # "member" save without user_id is the workspace's member default). Every cap is optional;
    # null means "inherit" (clear the stored value). Zero and negative values are refused by
    # the service with a field error, not by a Pydantic constraint, for the same reason
    # GlobalLimitsInput documents above. daily_tasks is the daily task allowance; it is stored
    # with the run limits and resolved by run_limits.daily_task_limit.
    scope: str = Field(pattern="^(self|workspace|member_default|member)$")
    user_id: UUID | None = None
    daily_usd: float | None = None
    monthly_usd: float | None = None
    daily_tokens: int | None = None
    monthly_tokens: int | None = None
    daily_tasks: int | None = None
    # PR B (item 29): the credit price (workspace scope only) and the monthly credit
    # total / RPM caps, stored with the run limits and enforced for platform-funded
    # turns in ``spend_limits.enforce_credits_rpm``. No gt constraints on purpose: the
    # service refuses non-positive values with field details (see above).
    credits_per_1k_tokens: float | None = None
    monthly_credits: float | None = None
    rpm: int | None = None


class KeyInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope: str = Field(default="user", pattern="^(user|workspace)$")
    provider: str = Field(min_length=1, max_length=40)
    model: str | None = Field(default=None, max_length=200)
    base_url: str | None = Field(default=None, max_length=500)
    api_key: str = Field(min_length=1, max_length=settings_service.MAX_KEY_CHARS)


def _no_store(response: Response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


@router.get("/agent/settings")
def get_settings(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    return settings_service.settings_view(session, actor, settings=request.app.state.settings)


@router.put("/agent/settings")
def put_settings(
    body: SettingsInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    return settings_service.save_settings(
        session,
        actor,
        body.model_dump(exclude_unset=True),
        settings=request.app.state.settings,
    )


@router.put("/agent/settings/global")
def put_global_limits(
    body: GlobalLimitsInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    """Platform-wide ceilings and the platform-key flag; platform admin only.

    Separate from ``PUT /agent/settings`` because that route is tenant-scoped, and a global edit
    must not be reachable through a tenant admin's screen.
    """
    _no_store(response)
    return settings_service.save_global_limits(
        session,
        actor,
        body.model_dump(exclude_unset=True),
        settings=request.app.state.settings,
    )


@router.patch("/agent/settings/limits")
def patch_spend_limits(
    body: SpendLimitsInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    """Save one layered spend cap: self, workspace, or member.

    A member saves their own caps; the workspace layer and any member's row need a workspace
    admin. ``member`` without a ``user_id`` is the workspace's member default; with one, it is
    that member's row. Null inherits, zero is refused, and a value above the bound the
    operator ceiling leaves for the layer is refused with ``above_ceiling``.
    """
    _no_store(response)
    return settings_service.save_spend_limits(
        session,
        actor,
        body.model_dump(exclude_unset=True),
        settings=request.app.state.settings,
    )


@router.put("/agent/settings/key")
def put_key(
    body: KeyInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    # The body is metadata (provider, last4, timestamp), but it is still key-derived.
    _no_store(response)
    return settings_service.save_key(session, actor, body.model_dump(exclude_unset=True))


@router.delete("/agent/settings/key", status_code=204)
def delete_key(
    request: Request,
    scope: str = Query("user", pattern="^(user|workspace)$"),
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    settings_service.delete_key(session, actor, scope)
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.post("/agent/settings/test")
def test_connection(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    """One cheap provider call. No retries, bounded timeout, no provider body is echoed."""
    _no_store(response)
    settings = request.app.state.settings
    if not settings.agent_enabled:
        raise PlatformError(
            "provider_unavailable",
            "The agent is not enabled yet",
            details={"reason": "disabled"},
        )
    limiter = request.app.state.rate_limiter
    if limiter is None:
        raise PlatformError(
            "service_unavailable",
            "Rate limit store is not configured",
            details={"reason": "rate_limit_store_missing"},
        )
    enforce(limiter, f"agent-settings-test:{actor.user_id}", TEST_PER_HOUR_USER, HOUR_SECONDS)
    enforce(
        limiter,
        f"agent-settings-test-tenant:{actor.tenant_id}",
        TEST_PER_HOUR_TENANT,
        HOUR_SECONDS,
    )
    resolved, base_url = settings_service.resolved_endpoint(session, actor, settings=settings)
    return _probe(resolved, base_url)


def _probe(resolved, base_url, *, resolver=None, inner=None):
    import httpx

    from mytutoros.services.llm.pinned_transport import pinned_sync_transport

    provider = str(resolved.provider or "").lower()
    headers = {"accept": "application/json"}
    if provider == "anthropic":
        headers["x-api-key"] = resolved.api_key or ""
        headers["anthropic-version"] = "2023-06-01"
    else:
        headers["authorization"] = f"Bearer {resolved.api_key or ''}"
    url = base_url.rstrip("/") + "/models"
    started = monotonic()
    try:
        # trust_env=False keeps HTTP(S)_PROXY out of the path: a proxy would connect to a
        # different address than the one the SSRF guard just approved. The pinned transport
        # makes the same guarantee for DNS: the connect goes to an address this client
        # resolved and judged public, never to a second answer after the endpoint check.
        with httpx.Client(
            timeout=TEST_TIMEOUT_SECONDS,
            follow_redirects=False,
            trust_env=False,
            transport=pinned_sync_transport(httpx.Client, resolver=resolver, inner=inner),
        ) as client:
            reply = client.get(url, headers=headers)
    except httpx.TimeoutException:
        return {"ok": False, "code": "provider_unavailable", "reason": "timeout"}
    except httpx.HTTPError:
        return {"ok": False, "code": "provider_unavailable", "reason": "request_failed"}
    latency_ms = int((monotonic() - started) * 1000)
    if reply.status_code in (401, 403):
        return {"ok": False, "code": "provider_unavailable", "reason": "invalid_key"}
    if reply.status_code == 404:
        return {"ok": False, "code": "provider_unavailable", "reason": "model_not_found"}
    if 200 <= reply.status_code < 300:
        return {"ok": True, "latency_ms": latency_ms}
    # The status is enough to debug with; the body may repeat the key and is never read.
    return {"ok": False, "code": "provider_unavailable", "reason": "provider_error"}


@router.get("/agent/usage")
def get_usage(
    request: Request,
    response: Response,
    tz: str = Query("UTC", max_length=64),
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    return usage_service.usage_view(session, actor, tz=tz, settings=request.app.state.settings)


def register(registry):
    registry.register_domain("agent_settings", router)
