"""HTTP routes for per-mode/per-agent settings (item 77, slice B, memo §10).

Every route here is gated by ``PLATFORM_AGENT_AGENT_SETTINGS_ENABLED`` (default off):
while the flag is off the handler answers ``404 not_found`` exactly like the backends
routes, after authentication, so behaviour on main is unchanged. ``GET /agent/settings``
keeps its existing shape and lives in ``settings_router`` untouched. Effective values
come from the slice-A resolver (``run_models.resolve_run_models``) only; this module
never recomputes the fallback matrix. It adds the write-side checks the memo puts on
the API (params per §4.2 through the shared ``agent_params`` validator, an enabled
provider with a sealed key, a listed model) and then calls the slice-A services.

PATCH semantics, stated once for every route here: an omitted field is unchanged; for
``guideline`` an explicit ``null`` clears it and for ``config`` an explicit ``null``
resets it to the defaults; ``params`` when sent replaces the binding's whole params
map (``null`` clears it where a binding already exists or is being written);
``provider_id``/``model`` cannot be nulled (the DELETE binding routes remove a
binding); ``enabled`` must be a real boolean when sent. A mode's ``config`` object,
when sent, is merged over the stored config key by key.
"""

import hashlib
import re
from types import SimpleNamespace
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select

from mytutoros.platform.dependencies import get_session
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.verification import require_verified_actor
from mytutoros.platform.ratelimit import enforce

from . import (
    agent_files,
    agent_params,
    keyvault,
    modes,
    run_models,
    settings_router,
    subagents_service,
)
from .models import (
    AgentBinding,
    AgentModeSetting,
    AgentSubagent,
    ProviderModel,
    ProviderProfile,
)
from .network_guard import require_safe_endpoint

router = APIRouter(tags=["agent-agent-settings"])

_MODE_LABELS = {"chat": "Chat", "build": "Build", "teach": "Teach"}


class ModePatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str | None = None
    model: str | None = None
    params: dict | None = None
    guideline: str | None = None
    config: dict | None = None


class BindingInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_id: str
    model: str
    params: dict | None = None


class AgentCreateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_text: str


class AgentPatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_text: str | None = None
    # Not typed bool: a non-boolean must reach the must_be_boolean refusal below.
    enabled: object = None


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"


def _settings(request: Request):
    settings = getattr(request.app.state, "settings", None)
    if settings is None:
        from mytutoros.platform.config import PlatformSettings

        settings = PlatformSettings()
    return settings


def _require_enabled(request: Request) -> None:
    if not getattr(_settings(request), "agent_agent_settings_enabled", False):
        raise PlatformError("not_found", "Not found")


def _validation(fields: dict[str, str], message: str = "The setting was refused") -> PlatformError:
    return PlatformError("validation_error", message, details={"fields": fields})


def _binding_view(row) -> dict | None:
    if row is None:
        return None
    return {
        "provider_id": str(row.provider_id),
        "model": row.model,
        "params": dict(row.params or {}),
    }


def _flat_binding(row) -> dict:
    return {
        "key": row.agent_key,
        "provider_id": str(row.provider_id),
        "model": row.model,
        "params": dict(row.params or {}),
    }


def _load_bindings(session, actor) -> dict[str, AgentBinding]:
    rows = session.scalars(
        select(AgentBinding).where(
            AgentBinding.tenant_id == actor.tenant_id,
            AgentBinding.user_id == actor.user_id,
        )
    ).all()
    return {row.agent_key: row for row in rows if run_models.valid_agent_key(row.agent_key)}


def _load_mode_settings(session, actor) -> dict[str, AgentModeSetting]:
    rows = session.scalars(
        select(AgentModeSetting).where(
            AgentModeSetting.tenant_id == actor.tenant_id,
            AgentModeSetting.user_id == actor.user_id,
        )
    ).all()
    return {row.mode: row for row in rows}


def _resolve_first(session, actor, sub_definitions=()):
    """The resolver's own answer, trying each start mode in order.

    A successful call resolves every available mode (and preflights subs), so the first
    success is the whole picture; the loop only matters when the canonical start cannot
    run at all. Returns (resolved, start_mode, {mode: reason} for failed starts).
    """
    reasons: dict[str, str] = {}
    for start in modes.MODES:
        try:
            resolved = run_models.resolve_run_models(
                session, actor, run_models.RunNeed(start, tuple(sub_definitions))
            )
            return resolved, start, reasons
        except PlatformError as exc:
            if exc.code != "provider_unavailable":
                raise
            reasons[start] = str(exc.details.get("reason") or "mode_model_unconfigured")
    return None, None, reasons


def _own_profile_or_404(session, actor, provider_id) -> ProviderProfile:
    try:
        parsed = UUID(str(provider_id))
    except (ValueError, AttributeError, TypeError):
        raise PlatformError("not_found", "Not found") from None
    profile = session.scalar(
        select(ProviderProfile).where(
            ProviderProfile.id == parsed,
            ProviderProfile.tenant_id == actor.tenant_id,
            ProviderProfile.user_id == actor.user_id,
        )
    )
    if profile is None:
        raise PlatformError("not_found", "Not found")
    return profile


def _check_profile_usable(actor, profile: ProviderProfile) -> None:
    """The write-side provider gate for the resolver's own reasons: enabled and keyed."""
    if not profile.enabled:
        raise _validation({"provider_id": "provider_disabled"})
    if not profile.key_ciphertext:
        raise _validation({"provider_id": "key_missing"})
    try:
        kek = keyvault.load_kek()
        keyvault.open_sealed(
            kek,
            profile.key_ciphertext,
            aad=keyvault.generation(actor.tenant_id, profile.id, "profile"),
        )
    except keyvault.KeyVaultError:
        raise _validation({"provider_id": "key_unreadable"}) from None


def _check_binding_target(session, actor, provider_id, model) -> UUID:
    """Write-side provider gate: own (404), enabled and keyed, model listed.

    Reasons are the resolver's (``provider_disabled``, ``key_missing``,
    ``key_unreadable``, ``model_disabled``); a hidden model is listed and
    therefore writable.
    """
    profile = _own_profile_or_404(session, actor, provider_id)
    _check_profile_usable(actor, profile)
    cleaned_model = str(model or "").strip()
    if not cleaned_model or len(cleaned_model) > 200:
        raise _validation({"model": "required"})
    listed = session.scalar(
        select(ProviderModel.id).where(
            ProviderModel.profile_id == profile.id,
            ProviderModel.model_id == cleaned_model,
        )
    )
    if listed is None:
        raise _validation({"model": "model_disabled"})
    return profile.id


def _builtin_definitions():
    from .deepagents_runner import SUBAGENT_SAFE_TOOLS

    return agent_files.builtin_agents(SUBAGENT_SAFE_TOOLS)


def _builtin_names() -> frozenset[str]:
    return frozenset(item.name for item in _builtin_definitions())


def _clean_params(params) -> dict:
    """Binding params through the shared validator, with API field details.

    The validator's error keeps its legacy ``{"field": key}`` details for the runtime
    caller; here the machine reason becomes ``details.fields`` (``unknown_param``
    for a key outside §4.2), matching the other settings refusals.
    """
    try:
        return agent_params.validate_sampling(params)
    except PlatformError as exc:
        field = str(exc.details.get("field") or "params")
        reason = str(getattr(exc, "reason_code", None) or "invalid")
        fields = {"params": reason} if field == "params" else {f"params.{field}": reason}
        if reason == "unknown_param":
            fields["params"] = "unknown_param"
        raise PlatformError(
            "validation_error", exc.message, details={"field": field, "fields": fields}
        ) from None


def _save_binding_checked(session, actor, key, provider_id, model, params):
    cleaned_params = _clean_params(params)
    profile_id = _check_binding_target(session, actor, provider_id, model)
    return run_models.save_binding(
        session,
        actor,
        key,
        provider_id=profile_id,
        model=model,
        params=cleaned_params,
        builtin_names=_builtin_names(),
    )


def _own_subagent_row(session, actor, slug):
    return session.scalar(
        select(AgentSubagent).where(
            AgentSubagent.tenant_id == actor.tenant_id,
            AgentSubagent.user_id == actor.user_id,
            AgentSubagent.name == str(slug or "").strip(),
        )
    )


def _agent_exists(session, actor, slug) -> bool:
    return slug in _builtin_names() or _own_subagent_row(session, actor, slug) is not None


# -- Modes -----------------------------------------------------------------------


def _mode_cards(session, actor) -> list[dict]:
    settings_by_mode = _load_mode_settings(session, actor)
    bindings = _load_bindings(session, actor)
    resolved, _start, reasons = _resolve_first(session, actor)
    available = {item.mode: item for item in resolved.modes} if resolved else {}
    unavailable = (
        {item.mode: item.reason for item in resolved.unavailable_modes} if resolved else reasons
    )
    cards = []
    for mode in modes.MODES:
        setting = settings_by_mode.get(mode)
        binding_row = bindings.get(f"main:{mode}")
        resolution = available.get(mode)
        if resolution is not None:
            effective = {
                "provider_id": str(resolution.binding.provider_id),
                "model": resolution.binding.model,
                "params": dict(resolution.binding.params),
                "source": resolution.source,
            }
        else:
            effective = {
                "provider_id": None,
                "model": None,
                "params": {},
                "source": "mode" if binding_row is not None else "default",
                "reason": unavailable.get(mode, "mode_model_unconfigured"),
            }
        cards.append(
            {
                "mode": mode,
                "label": _MODE_LABELS[mode],
                "guideline": (setting.guideline if setting else "") or "",
                "config": run_models.clean_mode_config(
                    setting.config if setting else None, strict=False
                ),
                "binding": _binding_view(binding_row),
                "effective": effective,
                "fixed": {"tools": sorted(modes.tools_for_mode(mode))},
            }
        )
    return cards


@router.get("/agent/modes")
def list_modes(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    return {"modes": _mode_cards(session, actor)}


@router.patch("/agent/modes/{mode}")
def patch_mode(
    mode: str,
    body: ModePatchInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    cleaned_mode = run_models.clean_mode(mode)
    data = body.model_dump(exclude_unset=True)

    guideline_value = None
    if "guideline" in data:
        guideline_value = (
            "" if data["guideline"] is None else run_models.clean_guideline(data["guideline"])
        )

    config_value = None
    if "config" in data:
        if data["config"] is None:
            config_value = dict(run_models.DEFAULT_MODE_CONFIG)
        else:
            # Validate the supplied object strictly, then merge it over the stored
            # config so an omitted config key keeps its stored value.
            run_models.clean_mode_config(data["config"], strict=True)
            stored = _load_mode_settings(session, actor).get(cleaned_mode)
            existing = run_models.clean_mode_config(stored.config if stored else None, strict=False)
            config_value = {**existing, **data["config"]}

    binding_write = None
    if "provider_id" in data or "model" in data or "params" in data:
        if "provider_id" in data and data["provider_id"] is None:
            raise _validation({"provider_id": "required"})
        if "model" in data and data["model"] is None:
            raise _validation({"model": "required"})
        existing_binding = _load_bindings(session, actor).get(f"main:{cleaned_mode}")
        target_provider = (
            data.get("provider_id")
            if "provider_id" in data
            else (existing_binding.provider_id if existing_binding else None)
        )
        target_model = (
            data.get("model")
            if "model" in data
            else (existing_binding.model if existing_binding else None)
        )
        if target_provider is None:
            raise _validation({"provider_id": "required"})
        # Resolve ownership before the model shape so a foreign provider is the same
        # invisible 404 here as on every other write, never a 422 shape hint.
        _check_profile_usable(actor, _own_profile_or_404(session, actor, target_provider))
        if target_model is None:
            raise _validation({"model": "required"})
        if "params" in data and data["params"] is not None:
            target_params = data["params"]
        elif "params" in data:
            target_params = {}
        else:
            target_params = existing_binding.params if existing_binding else {}
        binding_write = (str(target_provider), str(target_model), target_params)

    if guideline_value is not None or config_value is not None:
        run_models.save_mode_settings(
            session,
            actor,
            cleaned_mode,
            guideline=guideline_value,
            config=config_value,
        )
    if binding_write is not None:
        provider_id, model, params = binding_write
        _save_binding_checked(session, actor, f"main:{cleaned_mode}", provider_id, model, params)

    card = next(item for item in _mode_cards(session, actor) if item["mode"] == cleaned_mode)
    return card


@router.delete("/agent/modes/{mode}/binding", status_code=204)
def delete_mode_binding(
    mode: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    cleaned_mode = run_models.clean_mode(mode)
    run_models.delete_binding(session, actor, f"main:{cleaned_mode}")
    return Response(status_code=204, headers={"Cache-Control": "no-store", "Pragma": "no-cache"})


# -- Default and the raw binding view --------------------------------------------


@router.get("/agent/default")
def get_default(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    return {"binding": _binding_view(_load_bindings(session, actor).get("default"))}


@router.put("/agent/default")
def put_default(
    body: BindingInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    row = _save_binding_checked(
        session, actor, "default", body.provider_id, body.model, body.params
    )
    return {"binding": _binding_view(row)}


@router.get("/agent/bindings")
def list_bindings(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    bindings = _load_bindings(session, actor)
    return {"bindings": [_flat_binding(bindings[key]) for key in sorted(bindings)]}


@router.put("/agent/bindings/{key}")
def put_binding(
    key: str,
    body: BindingInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    cleaned_key = run_models.clean_agent_key(key)
    row = _save_binding_checked(
        session, actor, cleaned_key, body.provider_id, body.model, body.params
    )
    return _flat_binding(row)


@router.delete("/agent/bindings/{key}", status_code=204)
def delete_binding(
    key: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    cleaned_key = run_models.clean_agent_key(key)
    if cleaned_key.startswith("sub:") and not _agent_exists(
        session, actor, cleaned_key[len("sub:") :]
    ):
        raise PlatformError(
            "not_found",
            "No such sub-agent",
            details={"fields": {"key": "unknown_subagent"}},
        )
    run_models.delete_binding(session, actor, cleaned_key)
    return Response(status_code=204, headers={"Cache-Control": "no-store", "Pragma": "no-cache"})


# -- Agents ------------------------------------------------------------------------


def _agent_entries(session, actor):
    """(card, name, row_id) per agent: built-ins first, then the actor's user subs.

    Two bulk reads (user rows, bindings) plus the resolver's own bulk reads; the
    definitions are file parses cached by the services, never a per-agent query.
    """
    user_rows = list(
        session.scalars(
            select(AgentSubagent)
            .where(
                AgentSubagent.tenant_id == actor.tenant_id,
                AgentSubagent.user_id == actor.user_id,
            )
            .order_by(AgentSubagent.name)
        )
    )
    bindings = _load_bindings(session, actor)
    builtins = _builtin_definitions()
    user_definitions = []
    for row in user_rows:
        try:
            user_definitions.append(subagents_service.compiled_definition(row))
        except PlatformError:
            user_definitions.append(None)
    resolver_definitions = tuple(builtins) + tuple(
        item for item in user_definitions if item is not None
    )
    resolved, start, reasons = _resolve_first(session, actor, resolver_definitions)
    subs_ok = {item.key: item for item in resolved.subs} if resolved else {}
    subs_bad = {item.key: item.reason for item in resolved.unavailable_subs} if resolved else {}

    def effective_for(key: str, binding_row, document_model="inherit"):
        won = subs_ok.get(key)
        if won is not None:
            # ``won.source`` is "agent" (its binding's model), "document" (the AGENT.md wire
            # model, used when the binding names only a provider) or "main:<start mode>".
            return {"model": won.binding.model, "source": won.source}, True
        if binding_row is not None:
            source = "agent"
        elif document_model and document_model != "inherit":
            source = "document"
        else:
            source = f"main:{start or modes.DEFAULT_MODE}"
        return (
            {
                "model": None,
                "source": source,
                "reason": subs_bad.get(key)
                or reasons.get(modes.DEFAULT_MODE)
                or "mode_model_unconfigured",
            },
            False,
        )

    entries = []
    for definition in builtins:
        key = f"sub:{definition.name}"
        text = _definition_text(definition)
        binding_row = bindings.get(key)
        effective, resolves = effective_for(key, binding_row, definition.model)
        card = {
            "key": key,
            "name": definition.name,
            "description": definition.description,
            "builtin": True,
            "fixed": True,
            "enabled": True,
            "available": resolves,
            "source_sha": hashlib.sha256(text.encode("utf-8")).hexdigest(),
            "source_text": text,
            "binding": _binding_view(binding_row),
            "effective": effective,
            "tools": sorted(definition.tools),
            "skills": list(definition.skills),
            "modes": list(definition.modes),
        }
        entries.append((card, definition.name, None))
    for row, definition in zip(user_rows, user_definitions):
        key = f"sub:{row.name}"
        binding_row = bindings.get(key)
        if definition is not None:
            effective, resolves = effective_for(key, binding_row, definition.model)
            card = {
                "key": key,
                "name": definition.name,
                "description": definition.description,
                "builtin": False,
                "fixed": False,
                "enabled": bool(row.enabled),
                "available": bool(row.enabled and resolves),
                "source_sha": row.source_sha,
                "source_text": row.source_text,
                "binding": _binding_view(binding_row),
                "effective": effective,
                "tools": sorted(definition.tools),
                "skills": list(definition.skills),
                "modes": list(definition.modes),
            }
        else:
            card = {
                "key": key,
                "name": row.name,
                "description": row.description,
                "builtin": False,
                "fixed": False,
                "enabled": bool(row.enabled),
                "available": False,
                "source_sha": row.source_sha,
                "source_text": row.source_text,
                "binding": _binding_view(binding_row),
                "effective": {
                    "model": None,
                    "source": "agent",
                    "reason": "invalid_agent_file",
                },
                "tools": list(row.tools or []),
                "skills": list(row.skills or []),
                "modes": list(row.modes or []),
            }
        entries.append((card, row.name, row.id))
    return entries


def _definition_text(definition) -> str:
    return definition.source.read_text(encoding="utf-8")


def _find_user_card(session, actor, row_id):
    for card, _name, card_row_id in _agent_entries(session, actor):
        if card_row_id == row_id:
            return card
    raise PlatformError("not_found", "Not found")


def _portable_document(text: str, provider_ids) -> str:
    """The exportable document: no provider reference survives, whatever held it."""
    kept = []
    in_frontmatter = False
    seen_fence = False
    for line in text.splitlines(keepends=True):
        stripped = line.strip()
        if stripped == "---" and not seen_fence:
            seen_fence = True
            in_frontmatter = True
            kept.append(line)
            continue
        if in_frontmatter and stripped == "---":
            in_frontmatter = False
            kept.append(line)
            continue
        if in_frontmatter and re.match(r"\s*(provider_id|provider|api_key)\s*:", line):
            continue
        kept.append(line)
    portable = "".join(kept)
    for provider_id in provider_ids:
        if provider_id:
            portable = portable.replace(str(provider_id), "")
    return portable


@router.get("/agent/agents")
def list_agents(
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    return {"agents": [card for card, _name, _id in _agent_entries(session, actor)]}


@router.post("/agent/agents", status_code=201)
def create_agent(
    body: AgentCreateInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    row = subagents_service.create_subagent(session, actor, body.source_text)
    return _find_user_card(session, actor, row.id)


@router.patch("/agent/agents/{slug}")
def patch_agent(
    slug: str,
    body: AgentPatchInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    data = body.model_dump(exclude_unset=True)
    if "enabled" in data and not isinstance(data["enabled"], bool):
        raise _validation({"enabled": "must_be_boolean"})
    if "source_text" in data and data["source_text"] is None:
        raise _validation({"source_text": "required"})
    row = subagents_service.update_subagent(
        session,
        actor,
        slug,
        source_text=data.get("source_text"),
        enabled=data.get("enabled"),
    )
    return _find_user_card(session, actor, row.id)


@router.delete("/agent/agents/{slug}", status_code=204)
def delete_agent(
    slug: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    subagents_service.delete_subagent(session, actor, slug)
    return Response(status_code=204, headers={"Cache-Control": "no-store", "Pragma": "no-cache"})


@router.get("/agent/agents/{slug}/export")
def export_agent(
    slug: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    row = _own_subagent_row(session, actor, slug)
    bindings = _load_bindings(session, actor)
    binding_row = bindings.get(f"sub:{slug}")
    if row is not None:
        text = row.source_text
        provider_ids = [row.provider_id, binding_row.provider_id if binding_row else None]
    else:
        definition = next((item for item in _builtin_definitions() if item.name == slug), None)
        if definition is None:
            raise PlatformError("not_found", "Not found")
        text = _definition_text(definition)
        provider_ids = [binding_row.provider_id if binding_row else None]
    return {"source_text": _portable_document(text, provider_ids)}


@router.put("/agent/agents/{slug}/model")
def put_agent_model(
    slug: str,
    body: BindingInput,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    if not _agent_exists(session, actor, slug):
        raise PlatformError("not_found", "Not found")
    row = _save_binding_checked(
        session, actor, f"sub:{slug}", body.provider_id, body.model, body.params
    )
    return _flat_binding(row)


@router.delete("/agent/agents/{slug}/model", status_code=204)
def delete_agent_model(
    slug: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    if not _agent_exists(session, actor, slug):
        raise PlatformError("not_found", "Not found")
    run_models.delete_binding(session, actor, f"sub:{slug}")
    return Response(status_code=204, headers={"Cache-Control": "no-store", "Pragma": "no-cache"})


# -- Live test ---------------------------------------------------------------------


def _probe_binding(binding):
    """One provider-models probe for a resolved binding (the mockable seam).

    Mirrors ``POST /agent/settings/test``: the endpoint safety recheck runs first, no
    provider body is read, and the answer is the same ok/reason vocabulary. Profiles
    carry no provider kind, so the Anthropic header is chosen by endpoint host.
    """
    from urllib.parse import urlparse

    base_url = binding.base_url
    if not base_url:
        raise PlatformError(
            "provider_unavailable",
            "This provider needs a base URL",
            details={"reason": "not_configured"},
        )
    require_safe_endpoint(base_url)
    host = (urlparse(base_url).hostname or "").lower()
    provider = "anthropic" if "anthropic" in host else "custom"
    resolved = SimpleNamespace(provider=provider, api_key=binding.api_key)
    return settings_router._probe(resolved, base_url)


def _require_test_ready(request: Request, actor) -> None:
    settings = _settings(request)
    if not settings.agent_enabled:
        raise PlatformError(
            "provider_unavailable",
            "The agent is not enabled yet",
            details={"reason": "disabled"},
        )
    limiter = getattr(request.app.state, "rate_limiter", None)
    if limiter is None:
        raise PlatformError(
            "service_unavailable",
            "Rate limit store is not configured",
            details={"reason": "rate_limit_store_missing"},
        )
    enforce(
        limiter,
        f"agent-settings-test:{actor.user_id}",
        settings_router.TEST_PER_HOUR_USER,
        settings_router.HOUR_SECONDS,
    )
    enforce(
        limiter,
        f"agent-settings-test-tenant:{actor.tenant_id}",
        settings_router.TEST_PER_HOUR_TENANT,
        settings_router.HOUR_SECONDS,
    )


@router.post("/agent/modes/{mode}/test")
def test_mode(
    mode: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    cleaned_mode = run_models.clean_mode(mode)
    _require_test_ready(request, actor)
    try:
        resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed(cleaned_mode))
    except PlatformError as exc:
        if exc.code == "provider_unavailable":
            raise PlatformError(
                "provider_unavailable", exc.message, details=dict(exc.details)
            ) from None
        raise
    resolution = resolved.mode(cleaned_mode)
    assert resolution is not None  # the start mode resolved, or the call raised
    return _probe_binding(resolution.binding)


@router.post("/agent/agents/{slug}/test")
def test_agent(
    slug: str,
    request: Request,
    response: Response,
    session=Depends(get_session),
    actor=Depends(require_verified_actor),
):
    _no_store(response)
    _require_enabled(request)
    _require_test_ready(request, actor)
    row = _own_subagent_row(session, actor, slug)
    if row is not None:
        definition = subagents_service.compiled_definition(row)
    else:
        definition = next((item for item in _builtin_definitions() if item.name == slug), None)
        if definition is None:
            raise PlatformError("not_found", "Not found")
    resolved, _start, reasons = _resolve_first(session, actor, (definition,))
    if resolved is None:
        raise PlatformError(
            "provider_unavailable",
            "The agent's model is not configured",
            details={
                "reason": reasons.get(modes.DEFAULT_MODE, "mode_model_unconfigured"),
                "key": f"sub:{slug}",
            },
        )
    won = next((item for item in resolved.subs if item.key == f"sub:{slug}"), None)
    if won is None:
        broken = next(item for item in resolved.unavailable_subs if item.key == f"sub:{slug}")
        raise PlatformError(
            "provider_unavailable",
            "The agent's model is not configured",
            details={"reason": broken.reason, "key": broken.key},
        )
    return _probe_binding(won.binding)


def register(registry):
    registry.register_domain("agent_agent_settings", router)
