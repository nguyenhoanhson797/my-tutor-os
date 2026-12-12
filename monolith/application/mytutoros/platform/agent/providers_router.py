"""HTTP routes for the owner's personal provider profiles (0.0.8 slice 2d, R1b).

``/agent/providers`` is the member's own list of named custom providers. Every route is scoped to
the verified actor: a profile is personal, so nothing here is admin-gated. The one route that
changes a turn's provider is the tutor choice, which lives on ``PUT /agent/settings`` and is
validated against the caller's own profiles there.

No response carries a key: ``has_key``, ``key_last4`` and the timestamp are the only key facts that
leave the server, and a key is written only through ``PUT /agent/providers/{id}/key``.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from mytutoros.platform.dependencies import get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor

from . import provider_profiles

router = APIRouter(tags=["agent-providers"])


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, max_length=80)
    base_url: str | None = Field(default=None, max_length=500)
    # Not typed as bool: Pydantic would coerce "false" to False before provider_profiles checks
    # the value, so a non-boolean would be saved instead of refused with must_be_boolean.
    enabled: object = None


class ModelEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model_id: str = Field(min_length=1, max_length=200)
    display_name: str | None = Field(default=None, max_length=200)
    context_window: int | None = None
    max_output_tokens: int | None = None
    multimodal: bool = False
    favourite: bool = False
    hidden: bool = False
    reasoning_effort: str | None = None
    extra_params: dict | None = None


class ModelsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    models: list[ModelEntry] = Field(max_length=200)


class KeyInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    api_key: str = Field(max_length=4000)


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


def _profile_id(raw: str) -> UUID:
    try:
        return UUID(raw)
    except ValueError:
        raise PlatformError("not_found", "Not found") from None


@router.get("/agent/providers")
def list_providers(
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    return {"providers": provider_profiles.list_profiles(session, actor)}


@router.get("/agent/models")
def list_chat_models(
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    return provider_profiles.list_chat_models(session, actor)


@router.post("/agent/providers", status_code=201)
def create_provider(
    body: ProfileInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    return provider_profiles.create_profile(session, actor, body.model_dump(exclude_unset=True))


@router.patch("/agent/providers/{profile_id}")
def update_provider(
    profile_id: str,
    body: ProfileInput,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    return provider_profiles.update_profile(
        session, actor, _profile_id(profile_id), body.model_dump(exclude_unset=True)
    )


@router.delete("/agent/providers/{profile_id}", status_code=204)
def delete_provider(
    profile_id: str,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    provider_profiles.delete_profile(session, actor, _profile_id(profile_id))


@router.put("/agent/providers/{profile_id}/models")
def save_provider_models(
    profile_id: str,
    body: ModelsInput,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    entries = [entry.model_dump() for entry in body.models]
    return provider_profiles.save_models(session, actor, _profile_id(profile_id), entries)


@router.put("/agent/providers/{profile_id}/key")
def save_provider_key(
    profile_id: str,
    body: KeyInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    return provider_profiles.save_profile_key(
        session,
        actor,
        _profile_id(profile_id),
        body.model_dump(),
        environ=None,
    )


def register(registry):
    registry.register_domain("agent_providers", router)
