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

from . import provider_catalog, provider_profiles

router = APIRouter(tags=["agent-providers"])


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, max_length=80)
    base_url: str | None = Field(default=None, max_length=500)
    # Not typed as bool: Pydantic would coerce "false" to False before provider_profiles checks
    # the value, so a non-boolean would be saved instead of refused with must_be_boolean.
    enabled: object = None
    # The endpoint protocol (provider_registry.API_FORMAT_VALUES), and the only protocol field
    # on the wire: the OpenAI ``wire_api`` is derived from it, never sent separately. Absent on
    # PATCH keeps the stored value; explicit null clears it back to "auto". The value set is
    # checked in provider_profiles, which answers 422 with a coded field error.
    api_format: str | None = Field(default=None, max_length=20)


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


class ModelPatchEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # Partial per-model update (item 77 slice B): absent fields keep stored values.
    # The model id is the path segment and is never renamed through this route.
    display_name: str | None = Field(default=None, max_length=200)
    context_window: int | None = None
    max_output_tokens: int | None = None
    multimodal: bool | None = None
    favourite: bool | None = None
    hidden: bool | None = None
    reasoning_effort: str | None = None
    extra_params: dict | None = None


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


def _agent_settings_enabled(request: Request) -> bool:
    settings = getattr(request.app.state, "settings", None)
    if settings is None:
        from mytutoros.platform.config import PlatformSettings

        settings = PlatformSettings()
    return bool(getattr(settings, "agent_agent_settings_enabled", False))


def _require_agent_settings_enabled(request: Request) -> None:
    """The slice-B per-model/provider-kinds routes dark until the flag flips."""
    if not _agent_settings_enabled(request):
        raise PlatformError("not_found", "Not found")


@router.get("/agent/provider-kinds")
def list_provider_kinds(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    del session, actor  # auth is the dependency's job; the catalog reads no row
    _no_store(response)
    _require_agent_settings_enabled(request)
    return {"kinds": provider_catalog.listing()}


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
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    provider_profiles.delete_profile(
        session,
        actor,
        _profile_id(profile_id),
        check_bindings=_agent_settings_enabled(request),
    )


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


@router.post("/agent/providers/{profile_id}/models", status_code=201)
def add_provider_model(
    profile_id: str,
    body: ModelEntry,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_agent_settings_enabled(request)
    return provider_profiles.add_model(session, actor, _profile_id(profile_id), body.model_dump())


@router.patch("/agent/providers/{profile_id}/models/{model_id:path}")
def update_provider_model(
    profile_id: str,
    model_id: str,
    body: ModelPatchEntry,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_agent_settings_enabled(request)
    return provider_profiles.update_model(
        session,
        actor,
        _profile_id(profile_id),
        model_id,
        body.model_dump(exclude_unset=True),
    )


@router.delete("/agent/providers/{profile_id}/models/{model_id:path}", status_code=204)
def delete_provider_model(
    profile_id: str,
    model_id: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_agent_settings_enabled(request)
    provider_profiles.delete_model(session, actor, _profile_id(profile_id), model_id)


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
