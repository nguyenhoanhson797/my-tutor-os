"""Settings, keys, limits and audit for the agent (contract 04).

This module owns the write path. Three rules shape it:

- A read never decrypts. ``settings_view`` builds its answer from ``model_settings`` metadata, so a
  GET cannot fail because a key is unreadable, and cannot be slow because a key is opened.
- A key is write-only. Only ``last4`` and the timestamp leave the server; the audit row records
  field names, never values.
- Settings are writable while the agent is off. Only a model call waits for enablement, so a user
  can configure everything before launch.
"""

import asyncio
from dataclasses import dataclass
from datetime import UTC, datetime
import hmac
import os
from uuid import UUID

from sqlalchemy import func, select

from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import OPERATOR_PERMISSIONS
from mytutoros.services.subagent.backend_probe import (
    BackendHealth,
    invalidate_probe_cache,
    probe_backends,
    selectable_for_tutor,
)

from . import (
    backend_prefs,
    keyvault,
    model_settings,
    provider_catalog,
    provider_profiles,
    run_limits,
    spend_limits,
)
from .models import AgentModelPrice, AgentModelSettings, AgentPolicySettings, AgentSettingsAudit
from .network_guard import require_safe_endpoint, validate_base_url

GLOBAL = "global"
TENANT = "tenant"
USER = "user"
WORKSPACE = "workspace"
#: The sub-section of ``limits`` that carries run limits instead of daily caps.
RUN = "run"
#: The sub-section that carries the daily task allowance.
DAILY = "daily_tasks"
#: The tutor backend stored in a row: the platform's own API provider (the default,
#: stored as all-null columns) or a detected own-account CLI tool.
TUTOR_BACKEND_PROVIDER = "provider"
TUTOR_BACKEND_CLI = "cli"
#: The stored kind for a choice that names one of the owner's own provider profiles (R1b). It is
#: a distinct stored value so it never reads as the API-provider default; the wire shape reports
#: it as ``provider`` with a ``profile_id``, since a profile is a provider the owner configured.
TUTOR_BACKEND_PROFILE = "profile"
#: Sentinel for "the caller did not send this field", so null (clear) and absent differ.
_UNSET = object()
ADMIN_ROLES = frozenset({"owner", "admin"})
MAX_KEY_CHARS = 4000
AUDIT_RETENTION_DAYS = 365
CAP_FIELDS = ("daily_usd", "monthly_usd", "daily_tokens")
TENANT_LIMIT_FIELDS = frozenset(f"limits.tenant.{name}" for name in CAP_FIELDS)
RUN_LIMIT_CHANGED = frozenset(
    f"limits.run.{scope}.{field}" for scope in (TENANT, USER) for field in run_limits.SPECS
) | frozenset(f"limits.daily_tasks.{scope}" for scope in (TENANT, USER))
CHANGED_FIELDS = (
    frozenset(
        {
            "provider",
            "model",
            "base_url",
            "api_key",
            "tutor_backend",
            "limits.tenant.daily_usd",
            "limits.tenant.monthly_usd",
            "limits.tenant.daily_tokens",
            "limits.global.daily_usd",
            "limits.global.monthly_usd",
            "allow_platform_key",
        }
    )
    | RUN_LIMIT_CHANGED
    | frozenset(
        f"limits.spend.{scope}.{name}"
        for scope in spend_limits.SCOPES
        for name in (*spend_limits.FIELDS, spend_limits.DAILY_TASKS, *spend_limits.CREDIT_FIELDS)
    )
    | frozenset(backend_prefs.AUDIT_FIELDS)
    | provider_profiles.AUDIT_FIELDS
)


@dataclass(frozen=True)
class Actor:
    """The parts of ``ActorContext`` this service needs, so tests can pass a stub."""

    user_id: object
    tenant_id: object
    roles: frozenset = frozenset()
    permissions: frozenset = frozenset()


def _actor(actor):
    return Actor(
        actor.user_id,
        actor.tenant_id,
        frozenset(getattr(actor, "roles", ()) or ()),
        frozenset(getattr(actor, "permissions", ()) or ()),
    )


def is_platform_admin(actor) -> bool:
    actor = _actor(actor)
    return OPERATOR_PERMISSIONS <= actor.permissions


def is_workspace_admin(actor) -> bool:
    actor = _actor(actor)
    return is_platform_admin(actor) or bool(actor.roles & ADMIN_ROLES)


def permissions_for(actor) -> dict:
    admin = is_workspace_admin(actor)
    return {
        "can_edit_settings": admin,
        "can_write_workspace_key": admin,
        "can_edit_global": is_platform_admin(actor),
        # Spend caps: the workspace layers and any member's row are admin actions; a member
        # may always edit their own caps, bounded by the layers above them.
        "can_edit_workspace_caps": admin,
        "can_edit_member_caps": admin,
        "can_edit_own_caps": True,
    }


def require_settings_admin(actor):
    if not is_workspace_admin(actor):
        raise PlatformError("forbidden", "Only a workspace admin can change agent settings")


def require_global_admin(actor):
    if not is_platform_admin(actor):
        raise PlatformError("forbidden", "Only a platform admin can change global limits")


def require_scope(actor, scope):
    """A workspace key needs a workspace admin; a personal key needs only the caller."""
    if scope == USER:
        return
    if scope != WORKSPACE:
        raise PlatformError("validation_error", details={"fields": {"scope": "invalid"}})
    if not is_workspace_admin(actor):
        raise PlatformError("forbidden", "Only a workspace admin can change the workspace key")


def _number(value):
    return float(value) if value is not None else None


def _iso(value):
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _env_float(environ, name, default):
    try:
        return float((environ.get(name) or "").strip() or default)
    except ValueError:
        return default


def global_defaults(environ=None) -> tuple[float, float]:
    source = os.environ if environ is None else environ
    return (
        _env_float(source, "PLATFORM_AGENT_GLOBAL_DAILY_USD", 15.00),
        _env_float(source, "PLATFORM_AGENT_GLOBAL_MONTHLY_USD", 200.00),
    )


def load_rows(session, *, tenant_id, user_id):
    """The member's row and the tenant's row, without decrypting anything."""
    rows = session.scalars(
        select(AgentModelSettings).where(
            AgentModelSettings.tenant_id == tenant_id,
            AgentModelSettings.scope.in_((USER, WORKSPACE)),
        )
    ).all()
    user_row = next((row for row in rows if row.scope == USER and row.user_id == user_id), None)
    workspace_row = next((row for row in rows if row.scope == WORKSPACE), None)
    return user_row, workspace_row


def load_policy(session, *, tenant_id, user_id):
    rows = session.scalars(
        select(AgentPolicySettings).where(
            (AgentPolicySettings.scope == GLOBAL)
            | (
                (AgentPolicySettings.scope.in_((TENANT, USER, run_limits.MEMBER_DEFAULT)))
                & (AgentPolicySettings.tenant_id == tenant_id)
            )
        )
    ).all()
    return {row.scope: row for row in rows if row.scope != USER or row.user_id == user_id}


def allow_platform_key(session) -> bool:
    """The platform-wide flag. A missing row means "not allowed", the safe default."""
    row = session.scalar(select(AgentPolicySettings).where(AgentPolicySettings.scope == GLOBAL))
    return bool(row and row.allow_platform_key)


def price_row(session, provider, model):
    if not provider or not model:
        return None
    return session.scalar(
        select(AgentModelPrice).where(
            AgentModelPrice.provider == str(provider).lower(),
            AgentModelPrice.model == model,
        )
    )


def limits_view(
    session,
    *,
    tenant_id,
    user_id,
    settings=None,
    environ=None,
    byok=False,
    provider=None,
    model=None,
    include_members=False,
) -> dict:
    settings = settings or PlatformSettings()
    policy = load_policy(session, tenant_id=tenant_id, user_id=user_id)
    rails = run_limits.model_rails(provider, model, byok=byok, environ=environ)
    global_daily_default, global_monthly_default = global_defaults(environ)
    global_row = policy.get(GLOBAL)
    tenant_row = policy.get(TENANT)
    user_row = policy.get(USER)
    global_set = bool(
        global_row and (global_row.daily_usd is not None or global_row.monthly_usd is not None)
    )
    tenant_set = bool(
        tenant_row
        and (
            tenant_row.daily_usd is not None
            or tenant_row.monthly_usd is not None
            or tenant_row.daily_tokens is not None
        )
    )
    user_set = bool(
        user_row
        and (
            user_row.daily_usd is not None
            or user_row.monthly_usd is not None
            or user_row.daily_tokens is not None
        )
    )
    return {
        "global": {
            "daily_usd": _number(global_row.daily_usd) if global_set else global_daily_default,
            "monthly_usd": _number(global_row.monthly_usd)
            if global_set
            else global_monthly_default,
            "source": GLOBAL if global_set else "env",
        },
        "tenant": {
            "daily_usd": _number(tenant_row.daily_usd) if tenant_set else None,
            "monthly_usd": _number(tenant_row.monthly_usd) if tenant_set else None,
            "daily_tokens": int(tenant_row.daily_tokens)
            if tenant_row is not None and tenant_row.daily_tokens is not None
            else None,
            "source": TENANT if tenant_set else "unset",
        },
        "user": {
            "daily_usd": _number(user_row.daily_usd)
            if user_set
            else float(settings.agent_daily_usd),
            "daily_tokens": int(user_row.daily_tokens)
            if user_row and user_row.daily_tokens is not None
            else int(settings.agent_daily_tokens),
            "source": USER if user_set else "default",
        },
        # Run limits are a separate section: they are per run, not per day, and the daily caps
        # above stay exactly as they were for clients that already read them.
        "run": run_limits.view(rows=policy, byok=byok, rails=rails),
        # The read-only size line: the per-run input and output sizes a turn uses now, resolved
        # from the selected model, the workspace row and the member's own row. No route here
        # writes them; the screen shows them read-only.
        "model_limits": _model_limits_view(policy, byok=byok, rails=rails),
        # The layered spend caps (self / member default / workspace / ceiling) with the resolved
        # minimum a turn is actually held to. The daily sections above keep their old shape.
        "spend": spend_limits.view(
            session,
            tenant_id=tenant_id,
            user_id=user_id,
            environ=environ,
            include_members=include_members,
        ),
    }


#: The fields the size line shows: what a caller may paste and what one run may return.
MODEL_LIMIT_FIELDS = (
    "max_input_chars",
    "prompt_max_chars",
    "message_max_chars",
    "max_output_tokens",
)


def _model_limits_view(policy, *, byok, rails) -> dict:
    resolved = run_limits.resolve(
        None,
        tenant_id=None,
        user_id=None,
        task_type="home_chat",
        byok=byok,
        rows=policy,
        rails=rails,
    )
    return {
        **{name: int(resolved.values[name]) for name in MODEL_LIMIT_FIELDS},
        "sources": {
            name: resolved.sources.get(name, run_limits.DEFAULT) for name in MODEL_LIMIT_FIELDS
        },
    }


def settings_view(session, actor, *, settings=None, environ=None) -> dict:
    raw_actor = actor
    actor = _actor(actor)
    settings = settings or PlatformSettings()
    user_row, workspace_row = load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    resolved = model_settings.resolve_metadata(
        model_settings.Layer.from_row(user_row),
        model_settings.Layer.from_row(workspace_row),
        allow_platform_key=allow_platform_key(session),
        environ=environ,
    )
    winning = user_row if resolved.key_source == USER else workspace_row
    price = price_row(session, resolved.provider, resolved.model)
    target_url = model_settings.Layer.from_row(_target_row(user_row, workspace_row)).base_url
    return {
        "configured": resolved.configured,
        "provider": resolved.provider,
        "model": resolved.model,
        "base_url": resolved.base_url,
        # The form edits whichever row PUT writes (the caller's own row when it exists), so it
        # gets that row's override and the layer the displayed base_url came from. Without them
        # a caller with a personal row sees a resolved value the form cannot own, and the field
        # snaps back after a save.
        "base_url_override": target_url,
        "base_url_source": resolved.base_url_source,
        # The tutor's own-account backend choice. Only a caller who may drive a local CLI right
        # now reads one (item 548); within that, a personal row wins, a member with no own row
        # never inherits a workspace CLI choice (item 538), and an admin/owner still reads the
        # workspace row their save writes.
        "tutor_backend": _tutor_backend_view(
            _tutor_backend_row(user_row, workspace_row, raw_actor)
        ),
        "key_source": resolved.key_source,
        "key_last4": resolved.key_last4,
        "key_updated_at": _iso(winning.key_updated_at) if winning is not None else None,
        "prices": model_settings.prices_view(price, settings=settings),
        "limits": limits_view(
            session,
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            settings=settings,
            environ=environ,
            byok=resolved.key_source in (model_settings.USER, model_settings.WORKSPACE),
            provider=resolved.provider,
            model=resolved.model,
            include_members=is_workspace_admin(actor),
        ),
        "allow_platform_key": allow_platform_key(session),
        "agent_enabled": bool(settings.agent_enabled),
        "permissions": permissions_for(actor),
        "providers": provider_catalog.listing(environ),
    }


def _audit(session, actor, *, action, scope, provider=None, model=None, changed=()):
    """Append one audit row. Values are never recorded; unknown field names are a code error."""
    unknown = set(changed) - CHANGED_FIELDS
    if unknown:
        raise ValueError(f"audit field names outside the vocabulary: {sorted(unknown)}")
    session.add(
        AgentSettingsAudit(
            tenant_id=actor.tenant_id,
            actor_id=actor.user_id,
            actor_role=next(iter(sorted(actor.roles)), "")[:24],
            action=action,
            scope=scope,
            provider=(provider or None),
            model=(model or None),
            changed_fields=sorted(set(changed)),
        )
    )


def _clean_provider(provider, environ=None):
    cleaned = str(provider or "").strip().lower()
    if not cleaned or not provider_catalog.known_provider(cleaned, environ):
        raise PlatformError(
            "validation_error",
            "Unknown provider",
            details={"fields": {"provider": "unknown_provider"}},
        )
    if len(cleaned) > 40:
        raise PlatformError("validation_error", details={"fields": {"provider": "too_long"}})
    return cleaned


def _clean_model(model):
    cleaned = str(model or "").strip()
    if not cleaned or len(cleaned) > 200:
        raise PlatformError("validation_error", details={"fields": {"model": "required"}})
    return cleaned


def _clean_base_url(base_url, environ=None):
    if base_url is None or not str(base_url).strip():
        return None
    return validate_base_url(str(base_url).strip())


def _reseal_row_key(row, *, tenant_id, scope_id, provider, environ):
    """A key's AAD names its provider, so a provider change re-seals instead of orphaning it.

    ``scope_id`` is the tenant for a workspace row and the user for a personal row; the key card
    seals with the same value, so a provider edit on either row must use it.
    If the old value cannot be opened, it is left alone: the next turn fails closed with
    ``key_unreadable`` and the admin is asked to save the key again. Deleting a key we cannot read
    would be a silent loss of the only copy.
    """
    try:
        plaintext = keyvault.open_sealed(
            keyvault.load_kek(environ),
            row.key_ciphertext,
            aad=keyvault.generation(tenant_id, scope_id, row.provider),
        )
        row.key_ciphertext = keyvault.seal(
            keyvault.load_kek(environ),
            plaintext,
            aad=keyvault.generation(tenant_id, scope_id, provider),
        )
    except keyvault.KeyVaultError:
        return


def _resolved_base_url(user_row, workspace_row, environ):
    """The base URL the view shows, so an echoed value can be told from a change.

    A dev environment commonly uses a loopback or plain-http URL that the SSRF validator refuses.
    An echoed value is not a change, so it is never revalidated; only a value the caller actually
    differs on is.
    """
    resolved = model_settings.resolve_metadata(
        model_settings.Layer.from_row(user_row),
        model_settings.Layer.from_row(workspace_row),
        allow_platform_key=False,
        environ=environ,
    )
    return resolved.base_url


def _target_row(user_row, workspace_row):
    """The row ``PUT /agent/settings`` writes: the caller's own row when they have one.

    The read path resolves provider/model/base_url user-first (owner decision), so writing the
    workspace row while a personal row exists would store values that never win and the form
    would snap back. The form therefore edits the row that wins.
    """
    return user_row if user_row is not None else workspace_row


def _may_drive_cli(actor) -> bool:
    """Whether ``actor`` may drive a local CLI tutor backend right now (item 548).

    True for a workspace admin (owner/admin role or platform operator permissions, the same
    predicate the save gate uses; the desktop local owner is created with role ``owner``) or for
    a caller that carries no workspace roles/permissions but an ``is_admin``/``role`` attribute
    judged admin by ``may_drive_local_cli``. Anything else, including a missing attribute or an
    error while evaluating the gate, fails closed: driving a host CLI is never opened by default.
    """
    try:
        if is_workspace_admin(actor):
            return True
        # A caller that already carries workspace roles/permissions (the Actor shape every
        # workspace request and job uses) is judged on those alone. Only a caller with no such
        # attributes but an ``is_admin``/``role`` attribute (e.g. a TokenPayload-shaped caller)
        # is handed to the shared subagent CLI gate.
        if hasattr(actor, "roles") or hasattr(actor, "permissions"):
            return False
        if getattr(actor, "is_admin", None) is None and not hasattr(actor, "role"):
            return False
        from mytutoros.services.subagent.access import may_drive_local_cli

        return bool(may_drive_local_cli(actor))
    except Exception:
        return False


def _tutor_backend_row(user_row, workspace_row, actor):
    """The row the tutor backend view and saved choice read for this caller.

    A caller who may not drive a local CLI right now (``_may_drive_cli``: a demoted member, or an
    actor with no admin role/permission) never reads a CLI choice, even when their own personal
    row still holds one saved while they were an admin (item 548): both readers then give the
    provider default. A personal provider-profile choice is the provider path, not a CLI, and
    stays visible to its owner (R1b). A caller who may drive a CLI keeps the #551 rule: a
    personal row wins, and a caller with no personal row may read the workspace row's choice only
    when they are a workspace admin (owner/admin or platform operator). A member with no own row
    never inherits the workspace row's choice on the read or turn path (item 538). An admin with
    no personal row is unchanged because that workspace row is the one their save writes.
    """
    if _may_drive_cli(actor):
        if user_row is not None:
            return user_row
        return workspace_row if is_workspace_admin(actor) else None
    if (
        user_row is not None
        and getattr(user_row, "tutor_backend_kind", None) == TUTOR_BACKEND_PROFILE
    ):
        return user_row
    return None


def _tutor_backend_view(row) -> dict:
    """The saved tutor backend of the row a PUT writes, as the wire shape.

    All-null columns are the provider default. A saved CLI tool shows its id and model. Every
    ``kind: provider`` answer carries ``profile_id``: null is the API provider path, a string is
    a saved provider profile (R1b) with the model the choice starts from. The picker lists the
    profile's models and the turn picks one, so the stored model is a default, not a pin.
    """
    if row is None:
        return {"kind": TUTOR_BACKEND_PROVIDER, "profile_id": None}
    if row.tutor_backend_kind == TUTOR_BACKEND_PROFILE and row.tutor_backend_profile_id:
        return {
            "kind": TUTOR_BACKEND_PROVIDER,
            "profile_id": str(row.tutor_backend_profile_id),
            "model": row.tutor_backend_model,
        }
    if row.tutor_backend_kind != TUTOR_BACKEND_CLI:
        return {"kind": TUTOR_BACKEND_PROVIDER, "profile_id": None}
    return {
        "kind": TUTOR_BACKEND_CLI,
        "id": row.tutor_backend_id,
        "model": row.tutor_backend_model,
    }


def saved_tutor_backend(session, actor) -> dict | None:
    """Return this actor's saved CLI tutor choice, or ``None`` for the provider path.

    Read the same winning row as ``settings_view`` (``_tutor_backend_row``): only a caller who
    may drive a local CLI right now reads a CLI choice at all (item 548), then a personal row
    wins and a workspace row counts only for a workspace admin with no personal row. A member
    therefore gets ``None`` (the provider path), never a personal CLI choice saved before a
    demotion or the workspace row's CLI choice (items 538/548). Both tenant and user are part of
    the query, so a workspace or member choice can never cross the task's actor boundary.
    """
    raw_actor = actor
    actor = _actor(actor)
    user_row, workspace_row = load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    choice = _tutor_backend_view(_tutor_backend_row(user_row, workspace_row, raw_actor))
    return choice if choice.get("kind") == TUTOR_BACKEND_CLI else None


def saved_profile_choice(session, actor) -> dict | None:
    """This actor's saved provider-profile tutor choice, or ``None``.

    The profile choice lives on the caller's own row only (see ``save_settings``), so this reads
    the row a save writes (``_target_row``) and answers only when that row names a profile.
    Scoped to the actor's tenant and user like every read here.
    """
    actor = _actor(actor)
    user_row, workspace_row = load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    row = _target_row(user_row, workspace_row)
    # ``getattr`` keeps this read path usable against a settings row from an older schema and
    # against the stub rows the unit tests hand ``resolve_turn``.
    if row is None or getattr(row, "tutor_backend_kind", None) != TUTOR_BACKEND_PROFILE:
        return None
    profile_id = getattr(row, "tutor_backend_profile_id", None)
    if profile_id is None:
        return None
    return {
        "profile_id": str(profile_id),
        "model": getattr(row, "tutor_backend_model", None),
    }


def _run_backend_probe() -> list[BackendHealth]:
    """Detection, live, for one save. The settings route runs sync in a worker thread.

    ``probe_backends`` is a coroutine function in production; a scripted probe in
    tests may answer synchronously, so both shapes are accepted here. The brief
    probe cache is invalidated first so a save never acts on a stale sign-in
    answer (item 253).
    """
    invalidate_probe_cache()
    result = probe_backends()
    if asyncio.iscoroutine(result):
        return asyncio.run(result)
    return result


def _tutor_names_own_profile(value) -> bool:
    """True when a tutor choice is shaped as a provider-profile choice.

    A shape check only, used to decide the admin gate; ownership is verified by
    ``_clean_profile_choice`` under the caller's own tenant and user.
    """
    return isinstance(value, dict) and str(value.get("kind") or "").strip().lower() == (
        TUTOR_BACKEND_PROFILE
    )


def _clean_tutor_backend(
    value, *, settings, probe, session=None, actor=None
) -> tuple[str, str | None, str | None, UUID | None] | None:
    """Validate the tutor backend choice against what detection reports right now.

    Returns the four column values (kind, backend id, model, profile id), or ``None`` for the
    provider default (an explicit clear). A CLI choice must be a backend this machine actually
    reports, selectable under the terms verdict (docs/design/82), and its model must be one the
    tool itself listed. A tool that lists no models yet (claude, until the ACP client lands) is
    saved with ``model = null``: the turn uses the tool's own model. A profile choice (R1b) must
    name one of the actor's OWN profiles; it is stored under the owner's row only, never the
    workspace row. Nothing is stored when validation refuses.
    """
    if value is None:
        return None
    if not isinstance(value, dict):
        raise PlatformError("validation_error", details={"fields": {"tutor_backend": "invalid"}})
    kind = str(value.get("kind") or "").strip().lower()
    if kind == TUTOR_BACKEND_PROFILE:
        return _clean_profile_choice(value, session=session, actor=actor)
    if kind not in (TUTOR_BACKEND_PROVIDER, TUTOR_BACKEND_CLI):
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "invalid_kind"}}
        )
    if kind == TUTOR_BACKEND_PROVIDER:
        return None
    if not settings.agent_backends_enabled:
        # The deployment has not turned the own-account backends on — the same answer
        # the backends route gives (a 404 there, a field error here).
        raise PlatformError("validation_error", details={"fields": {"tutor_backend": "disabled"}})
    backend_id = str(value.get("id") or "").strip().lower()
    if not backend_id or len(backend_id) > 20:
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "unknown_backend"}}
        )
    model = value.get("model")
    model = str(model).strip() if model is not None else ""
    if len(model) > 200:
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "unknown_model"}}
        )
    health = next((item for item in probe() if item.id == backend_id), None)
    if health is None or not health.installed:
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "unknown_backend"}}
        )
    allowed, reason = selectable_for_tutor(health)
    if not allowed:
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": reason or "not_available"}}
        )
    if health.models:
        if not model:
            raise PlatformError(
                "validation_error", details={"fields": {"tutor_backend": "model_required"}}
            )
        if model not in {entry["id"] for entry in health.models}:
            raise PlatformError(
                "validation_error", details={"fields": {"tutor_backend": "unknown_model"}}
            )
        return (TUTOR_BACKEND_CLI, backend_id, model, None)
    if model:
        # The tool lists no models, so this id was never reported by the tool: refusing
        # keeps the stored choice exactly what detection saw.
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "unknown_model"}}
        )
    return (TUTOR_BACKEND_CLI, backend_id, None, None)


def _clean_profile_choice(value, *, session, actor) -> tuple[str, None, str | None, UUID]:
    """A tutor choice naming one of the actor's own provider profiles (R1b).

    The profile must belong to the actor: a profile id that is someone else's, or does not exist,
    is refused the same way, so the answer cannot reveal another owner's profiles. The model is
    optional: absent means the profile's first model. A model the profile does not list is
    refused, so the stored default always names a model the owner configured.
    """
    if actor is None or session is None:
        raise PlatformError("validation_error", details={"fields": {"tutor_backend": "invalid"}})
    profile_id = provider_profiles.own_profile_id(value.get("profile_id"))
    if profile_id is None:
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "unknown_profile"}}
        )
    model = str(value.get("model") or "").strip()
    if len(model) > provider_profiles.MAX_MODEL_ID_CHARS:
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "unknown_model"}}
        )
    listed = provider_profiles.profile_model_ids(session, actor, profile_id)
    if listed is None:
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "unknown_profile"}}
        )
    if not model:
        model = listed[0] if listed else ""
    if model and model not in listed:
        raise PlatformError(
            "validation_error", details={"fields": {"tutor_backend": "unknown_model"}}
        )
    return (TUTOR_BACKEND_PROFILE, None, model or None, profile_id)


def _base_url_change(body, *, effective):
    """``_UNSET`` when the field was not sent or merely echoes the current value.

    A blank value clears the override; anything else must pass the SSRF validator.
    """
    if "base_url" not in body:
        return _UNSET
    raw = str(body.get("base_url") or "").strip()
    if not raw:
        return None
    if effective and raw.rstrip("/") == effective:
        return _UNSET
    return validate_base_url(raw)


def save_settings(
    session,
    actor,
    body,
    *,
    settings=None,
    environ=None,
    backend_probe=None,
) -> dict:
    """Save the provider/model/base URL, the tutor backend, the tenant caps and the run limits.

    ``body`` is a mapping: ``provider``, ``model``, optional ``base_url``, optional
    ``tutor_backend`` and optional ``limits``. ``limits.tenant`` carries the workspace daily
    caps and run limits; ``limits.run.user`` carries the caller's own run limits. An absent
    field is left unchanged, so a caps-only save does not need to repeat the provider and
    model. ``base_url: null`` clears the override; an echoed value that already matches what
    the view shows is ignored rather than revalidated. ``tutor_backend`` is the tutor's
    own-account backend choice (0.0.8): ``{"kind": "provider"}`` or ``null`` restores the
    provider default, ``{"kind": "cli", "id": ..., "model": ...}`` selects a detected tool,
    validated against live detection (``backend_probe``, a zero-argument callable returning
    the probed backends; the default probes this machine).

    A workspace cap or run limit, and any endpoint change, needs a workspace admin. A member may
    still set their own run limits, which apply only while their own key pays for the run
    (``run_limits.resolve``). Global ceilings and ``allow_platform_key`` have their own route.

    The endpoint row is the caller's own row when it exists, else the workspace row: the read
    path resolves user-first, so writing the other row would store values that never win
    (``_target_row``). Key columns are never written here.
    """
    actor = _actor(actor)
    limits = body.get("limits") or {}
    if not isinstance(limits, dict):
        raise PlatformError("validation_error", details={"fields": {"limits": "invalid"}})
    if GLOBAL in limits:
        raise PlatformError(
            "validation_error",
            "Global ceilings have their own route",
            details={"fields": {"limits.global": "separate_route"}},
        )
    unknown_scopes = set(limits) - {TENANT, RUN, DAILY}
    if unknown_scopes:
        raise PlatformError(
            "validation_error",
            "Unknown limit section",
            details={"fields": {f"limits.{name}": "invalid" for name in sorted(unknown_scopes)}},
        )
    run = limits.get(RUN) or {}
    if not isinstance(run, dict):
        raise PlatformError("validation_error", details={"fields": {"limits.run": "invalid"}})
    unknown_run = set(run) - {TENANT, USER}
    if unknown_run:
        raise PlatformError(
            "validation_error",
            "Run limits are set for the workspace or the caller",
            details={"fields": {f"limits.run.{name}": "invalid" for name in sorted(unknown_run)}},
        )
    daily = limits.get(DAILY) or {}
    if not isinstance(daily, dict):
        raise PlatformError("validation_error", details={"fields": {f"limits.{DAILY}": "invalid"}})
    unknown_daily = set(daily) - {TENANT, USER}
    if unknown_daily:
        raise PlatformError(
            "validation_error",
            "The daily task cap is set for the workspace or the caller",
            details={
                "fields": {f"limits.{DAILY}.{name}": "invalid" for name in sorted(unknown_daily)}
            },
        )
    if "allow_platform_key" in body:
        raise PlatformError(
            "validation_error",
            "The platform-key flag has its own route",
            details={"fields": {"allow_platform_key": "separate_route"}},
        )
    # A workspace cap or run limit is an admin action, and so is the endpoint pair. A member's
    # own run limits are not: they only ever apply to a run their own key pays for. A tutor
    # choice naming the caller's OWN provider profile is personal (owner decision, R1b): it is
    # the one tutor write a member may make without the admin gate, because it writes only their
    # own row and only names a profile they own.
    tutor_is_own_profile = _tutor_names_own_profile(body.get("tutor_backend"))
    if (
        TENANT in limits
        or TENANT in run
        or TENANT in daily
        or (set(body) - {"limits"} - ({"tutor_backend"} if tutor_is_own_profile else set()))
    ):
        require_settings_admin(actor)

    changed = []
    user_row, workspace_row = load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    endpoint_change = bool(set(body) & {"provider", "model", "base_url", "tutor_backend"})
    target_row = _target_row(user_row, workspace_row)
    profile_choice = _tutor_names_own_profile(body.get("tutor_backend"))
    if profile_choice and (user_row is None):
        # A profile is personal (R1b): its tutor choice lives on the member's own row, never on
        # the workspace row, so a member with no row yet gets their own before the choice is set.
        target_row = AgentModelSettings(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            scope=USER,
        )
        session.add(target_row)
    elif target_row is None and endpoint_change:
        target_row = AgentModelSettings(
            tenant_id=actor.tenant_id,
            user_id=None,
            scope=WORKSPACE,
        )
        session.add(target_row)

    # Validated before anything is written: the choice must match what this machine
    # reports right now, so a stale screen cannot save a tool that is gone.
    tutor_backend: tuple[str, str | None, str | None, UUID | None] | None = None
    if "tutor_backend" in body:
        tutor_backend = _clean_tutor_backend(
            body["tutor_backend"],
            settings=settings or PlatformSettings(),
            probe=backend_probe or _run_backend_probe,
            session=session,
            actor=actor,
        )
        if (
            tutor_backend is not None
            and tutor_backend[0] == TUTOR_BACKEND_CLI
            and not backend_prefs.backend_enabled(session, actor, tutor_backend[1])
        ):
            # The owner turned this engine off on the AI & Models page: the picker no
            # longer offers it, so a save that restored it would disagree with the
            # toggle the same screen shows. A profile is not a detected engine, so it has
            # no prefs toggle and skips this check.
            raise PlatformError(
                "validation_error",
                details={"fields": {"tutor_backend": "backend_turned_off"}},
            )

    updates = {}
    if "provider" in body:
        if body["provider"] is None:
            raise PlatformError("validation_error", details={"fields": {"provider": "required"}})
        updates["provider"] = _clean_provider(body["provider"], environ)
    if "model" in body:
        updates["model"] = _clean_model(body["model"])
    base_url = _base_url_change(
        body, effective=_resolved_base_url(user_row, workspace_row, environ)
    )
    if base_url is not _UNSET:
        updates["base_url"] = base_url

    if target_row is not None:
        provider = updates.get("provider", target_row.provider)
        if (
            target_row.key_ciphertext
            and target_row.provider
            and provider
            and target_row.provider != provider
        ):
            scope_id = actor.user_id if target_row.scope == USER else actor.tenant_id
            _reseal_row_key(
                target_row,
                tenant_id=actor.tenant_id,
                scope_id=scope_id,
                provider=provider,
                environ=environ,
            )
        for name, value in updates.items():
            if getattr(target_row, name) != value:
                setattr(target_row, name, value)
                changed.append(name)
        if "tutor_backend" in body:
            new_kind, new_id, new_model, new_profile = tutor_backend or (None, None, None, None)
            stored = (
                target_row.tutor_backend_kind,
                target_row.tutor_backend_id,
                target_row.tutor_backend_model,
                target_row.tutor_backend_profile_id,
            )
            if stored != (new_kind, new_id, new_model, new_profile):
                target_row.tutor_backend_kind = new_kind
                target_row.tutor_backend_id = new_id
                target_row.tutor_backend_model = new_model
                target_row.tutor_backend_profile_id = new_profile
                changed.append("tutor_backend")
        target_row.updated_by = actor.user_id
        target_row.updated_at = utcnow()

    limits_changed = _save_limits(
        session,
        actor,
        limits.get(TENANT) or {},
        changed=changed,
        environ=environ,
    )
    run_changed = _save_run_limits(
        session,
        actor,
        run,
        daily,
        changed=changed,
        rails_by_scope=_rails_for_save(user_row, workspace_row, target_row, environ),
    )
    if changed:
        only_limits = (limits_changed or run_changed) and not (
            set(changed) - (TENANT_LIMIT_FIELDS | RUN_LIMIT_CHANGED)
        )
        if target_row is not None:
            scope = target_row.scope
        else:
            scope = USER if (USER in run or USER in daily) else TENANT
        _audit(
            session,
            actor,
            action="limits_saved" if only_limits else "settings_saved",
            scope=scope,
            provider=target_row.provider if target_row is not None else None,
            model=target_row.model if target_row is not None else None,
            changed=changed,
        )
    session.flush()
    return settings_view(session, actor, settings=settings, environ=environ)


def save_global_limits(session, actor, body, *, settings=None, environ=None) -> dict:
    """Platform-wide ceilings and the platform-key flag. Platform admin only.

    ``body``: optional ``daily_usd``, ``monthly_usd``, ``allow_platform_key``. ``None`` means
    "inherit the environment default"; values must be greater than zero. Zero is not a "no
    dollar ceiling" value: the config refuses a zero ceiling and no turn path reads these rows
    yet, so it is refused with ``must_be_positive`` instead of being stored as a cap with no
    effect.
    """
    actor = _actor(actor)
    require_global_admin(actor)
    unknown = set(body) - {"daily_usd", "monthly_usd", "allow_platform_key"}
    if unknown:
        raise PlatformError(
            "validation_error",
            "Unknown global setting",
            details={"fields": {name: "unknown_field" for name in sorted(unknown)}},
        )
    row = _policy_row(session, scope=GLOBAL, tenant_id=None, user_id=None)
    changed = []
    for name in ("daily_usd", "monthly_usd"):
        if name not in body:
            continue
        value = body[name]
        if value is not None:
            value = float(value)
            if value <= 0:
                # Zero is not "no ceiling" yet: saved caps are not consumed by enforcement, and
                # the config itself refuses a zero ceiling. Accepting it would document a state
                # that has no effect. Positive values only until the resolver reads this table.
                raise PlatformError(
                    "validation_error",
                    "Global ceilings must be greater than zero",
                    details={"fields": {f"limits.global.{name}": "must_be_positive"}},
                )
        if _number(getattr(row, name)) != value:
            setattr(row, name, value)
            changed.append(f"limits.global.{name}")
    if body.get("allow_platform_key") is not None:
        value = bool(body["allow_platform_key"])
        if row.allow_platform_key != value:
            row.allow_platform_key = value
            changed.append("allow_platform_key")
    if changed:
        row.updated_by = actor.user_id
        row.updated_at = utcnow()
        _audit(session, actor, action="limits_saved", scope=GLOBAL, changed=changed)
    session.flush()
    return settings_view(session, actor, settings=settings, environ=environ)


def save_spend_limits(session, actor, body, *, settings=None, environ=None) -> dict:
    """Save one layered spend cap (``PATCH /agent/settings/limits``); see ``spend_limits``.

    The scope selects the layer: ``self`` (the caller's own caps), ``workspace`` and
    ``member_default`` (admin actions) or ``member`` (an admin sets one member's caps). The
    permission, bound and zero rules live in ``spend_limits.save_spend_limits``; this wrapper
    keeps the route calling the service, like every other write here.
    """
    return spend_limits.save_spend_limits(session, actor, body, environ=environ)


def _policy_row(session, *, scope, tenant_id, user_id):
    statement = select(AgentPolicySettings).where(AgentPolicySettings.scope == scope)
    if scope == GLOBAL:
        statement = statement.where(AgentPolicySettings.tenant_id.is_(None))
    else:
        statement = statement.where(AgentPolicySettings.tenant_id == tenant_id)
    if scope == USER:
        statement = statement.where(AgentPolicySettings.user_id == user_id)
    row = session.scalar(statement)
    if row is None:
        row = AgentPolicySettings(
            scope=scope,
            tenant_id=None if scope == GLOBAL else tenant_id,
            user_id=user_id if scope == USER else None,
        )
        session.add(row)
        session.flush()
    return row


def _save_limits(session, actor, payload, *, changed, environ=None):
    """Write the tenant caps; each changed cap is recorded by its own field name."""
    if not payload:
        return False
    if not isinstance(payload, dict):
        raise PlatformError(
            "validation_error",
            details={"fields": {f"limits.{TENANT}": "invalid"}},
        )
    unknown = set(payload) - set(CAP_FIELDS)
    if unknown:
        raise PlatformError(
            "validation_error",
            details={
                "fields": {f"limits.{TENANT}.{name}": "unknown_field" for name in sorted(unknown)}
            },
        )
    row = _policy_row(
        session,
        scope=TENANT,
        tenant_id=actor.tenant_id,
        user_id=None,
    )
    fields = []
    for name in CAP_FIELDS:
        if name not in payload:
            continue
        value = payload[name]
        if value is not None:
            value = float(value) if name != "daily_tokens" else int(value)
            if value <= 0:
                # null means inherit; zero is a distinct value that caps everything at zero
                # and reads as a mistake, and the global route refuses it for the same reason.
                raise PlatformError(
                    "validation_error",
                    details={"fields": {f"limits.{TENANT}.{name}": "must_be_positive"}},
                )
        if getattr(row, name) != value:
            setattr(row, name, value)
            fields.append(name)
    if fields:
        row.updated_by = actor.user_id
        row.updated_at = utcnow()
        changed.extend(f"limits.{TENANT}.{name}" for name in fields)
        return True
    return False


def _rails_for_save(user_row, workspace_row, target_row, environ):
    """The ceilings a save is checked against, per scope: the selected model and who pays.

    A workspace limit is checked against the workspace's model and key; a member's own limit
    against the member's. Uses the rows this request already loaded (and the row it is writing)
    so a save adds no query.
    """

    if target_row is not None:
        if target_row.scope == USER:
            user_row = target_row
        elif target_row.scope == WORKSPACE:
            workspace_row = target_row

    def rails_for(user, workspace):
        resolved = model_settings.resolve_metadata(
            model_settings.Layer.from_row(user),
            model_settings.Layer.from_row(workspace),
            allow_platform_key=True,
            environ=environ,
        )
        byok = resolved.key_source in (model_settings.USER, model_settings.WORKSPACE)
        return run_limits.model_rails(resolved.provider, resolved.model, byok=byok, environ=environ)

    return {USER: rails_for(user_row, workspace_row), TENANT: rails_for(None, workspace_row)}


def _save_run_limits(session, actor, run, daily, *, changed, rails_by_scope=None):
    """Merge run limits and the daily cap into the workspace row and/or the caller's own row.

    The caller already checked that a workspace edit is an admin action. A member's own row is
    theirs to set; ``run_limits.resolve`` decides whether a billable number applies to a run.
    The column holds only names this row overrides, so merging keeps the rest intact.
    """
    changed_any = False
    for scope in (TENANT, USER):
        values = run.get(scope) if isinstance(run, dict) else None
        if values is not None and not isinstance(values, dict):
            raise PlatformError(
                "validation_error",
                details={"fields": {f"limits.run.{scope}": "invalid"}},
            )
        scope_rails = (rails_by_scope or {}).get(scope)
        updates = {}
        for name, raw in (values or {}).items():
            if name not in run_limits.SPECS:
                raise PlatformError(
                    "validation_error",
                    details={"fields": {f"limits.run.{scope}.{name}": "unknown_field"}},
                )
            try:
                updates[name] = run_limits.parse(name, raw, rails=scope_rails)
            except ValueError as error:
                raise PlatformError(
                    "validation_error",
                    "Agent limits must stay inside the safety rails",
                    details={"fields": {f"limits.run.{scope}.{name}": str(error)}},
                ) from None
        if isinstance(daily, dict) and scope in daily:
            try:
                updates[run_limits.DAILY_TASKS] = run_limits.parse(
                    run_limits.DAILY_TASKS, daily[scope], rails=scope_rails
                )
            except ValueError as error:
                raise PlatformError(
                    "validation_error",
                    "The daily task cap must stay inside its rail",
                    details={"fields": {f"limits.{DAILY}.{scope}": str(error)}},
                ) from None
        if not updates:
            continue
        row = _policy_row(
            session,
            scope=scope,
            tenant_id=actor.tenant_id,
            user_id=actor.user_id if scope == USER else None,
        )
        merged = dict(row.limits or {})
        fields = []
        for name, value in updates.items():
            if value is None:
                if name in merged:
                    merged.pop(name)
                    fields.append(name)
            elif merged.get(name) != value:
                merged[name] = value
                fields.append(name)
        if fields:
            row.limits = merged
            row.updated_by = actor.user_id
            row.updated_at = utcnow()
            for name in fields:
                if name == run_limits.DAILY_TASKS:
                    changed.append(f"limits.{DAILY}.{scope}")
                else:
                    changed.append(f"limits.run.{scope}.{name}")
            changed_any = True
    return changed_any


def save_key(session, actor, body, *, environ=None) -> dict:
    """Save or rotate a key. Returns metadata only; the key is sealed before it is stored."""
    actor = _actor(actor)
    scope = str(body.get("scope") or USER).strip().lower()
    require_scope(actor, scope)
    provider = _clean_provider(body.get("provider"), environ)
    api_key = str(body.get("api_key") or "").strip()
    if not api_key:
        raise PlatformError(
            "validation_error",
            "A provider key is required",
            details={"fields": {"api_key": "required"}},
        )
    if len(api_key) > MAX_KEY_CHARS:
        raise PlatformError(
            "validation_error",
            "The provider key is too long",
            details={"fields": {"api_key": "too_long"}},
        )
    try:
        last4 = keyvault.last4(api_key)
    except keyvault.KeyVaultError:
        raise PlatformError(
            "validation_error",
            "The provider key is too short",
            details={"fields": {"api_key": "too_short"}},
        ) from None
    model = None
    if body.get("model") is not None:
        model = _clean_model(body["model"])
    base_url = _clean_base_url(body.get("base_url"), environ)

    scope_id = actor.user_id if scope == USER else actor.tenant_id
    statement = select(AgentModelSettings).where(
        AgentModelSettings.tenant_id == actor.tenant_id,
        AgentModelSettings.scope == scope,
    )
    if scope == USER:
        statement = statement.where(AgentModelSettings.user_id == actor.user_id)
    row = session.scalar(statement)
    previous_key = None
    if row is not None and row.key_ciphertext:
        try:
            previous_key = keyvault.open_sealed(
                keyvault.load_kek(environ),
                row.key_ciphertext,
                aad=keyvault.generation(actor.tenant_id, scope_id, row.provider or provider),
            )
        except keyvault.KeyVaultError:
            # A row that cannot be opened is replaced, not trusted; the attempt is audited as a
            # rotation and the user is told to save the key again.
            previous_key = None
    if row is not None and previous_key and hmac.compare_digest(previous_key, api_key):
        return _key_metadata(row)

    if row is None:
        row = AgentModelSettings(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id if scope == USER else None,
            scope=scope,
        )
        session.add(row)
    action = "key_rotated" if previous_key else "key_saved"
    row.provider = provider
    row.key_ciphertext = keyvault.seal(
        keyvault.load_kek(environ) if environ is not None else keyvault.load_kek(),
        api_key,
        aad=keyvault.generation(actor.tenant_id, scope_id, provider),
    )
    row.key_last4 = last4
    row.key_updated_at = utcnow()
    row.updated_by = actor.user_id
    row.updated_at = utcnow()
    if model is not None:
        row.model = model
    if base_url is not None:
        row.base_url = base_url
    changed = ["api_key", *(["model"] if model else []), *(["base_url"] if base_url else [])]
    _audit(
        session,
        actor,
        action=action,
        scope=scope,
        provider=provider,
        model=row.model,
        changed=changed,
    )
    session.flush()
    return _key_metadata(row)


def _key_metadata(row):
    return {
        "provider": row.provider,
        "scope": row.scope,
        "last4": row.key_last4,
        "updated_at": _iso(row.key_updated_at),
    }


def delete_key(session, actor, scope=USER) -> None:
    """Remove the key, keeping the row so provider/model overrides survive. Idempotent."""
    actor = _actor(actor)
    scope = str(scope or USER).strip().lower()
    require_scope(actor, scope)
    statement = select(AgentModelSettings).where(
        AgentModelSettings.tenant_id == actor.tenant_id,
        AgentModelSettings.scope == scope,
    )
    if scope == USER:
        statement = statement.where(AgentModelSettings.user_id == actor.user_id)
    row = session.scalar(statement)
    if row is None or not row.key_ciphertext:
        return
    row.key_ciphertext = None
    row.key_last4 = None
    row.key_updated_at = None
    row.updated_by = actor.user_id
    row.updated_at = utcnow()
    _audit(
        session, actor, action="key_deleted", scope=scope, provider=row.provider, model=row.model
    )
    session.flush()


def resolved_endpoint(session, actor, *, settings=None, environ=None):
    """The credential and safe endpoint one test call may use, or a refusal."""
    actor = _actor(actor)
    user_row, workspace_row = load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    resolved = model_settings.resolve_credential(
        model_settings.Layer.from_row(user_row),
        model_settings.Layer.from_row(workspace_row),
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        allow_platform_key=allow_platform_key(session),
        environ=environ,
    )
    if not resolved.api_key or not resolved.provider:
        raise PlatformError(
            "provider_unavailable",
            "No provider key is configured",
            details={"reason": "not_configured"},
        )
    base_url = resolved.base_url or provider_catalog.default_base_url(resolved.provider)
    if not base_url:
        raise PlatformError(
            "provider_unavailable",
            "This provider needs a base URL",
            details={"reason": "not_configured"},
        )
    require_safe_endpoint(base_url)
    return resolved, base_url


def audit_retention_cutoff(now=None):
    """Rows older than the agreed 365 days may be purged by a maintenance job."""
    from datetime import timedelta

    return (now or datetime.now(UTC)) - timedelta(days=AUDIT_RETENTION_DAYS)


def ensure_tenant_can_be_removed(session, tenant_id):
    """Refuse a hard workspace delete that would erase audit history.

    The audit table has no cascade, so deleting a tenant with rows would raise an FK violation -
    a 500 on a user-reachable path. There is no hard tenant-delete flow in the codebase today
    (account deletion tombstones the user), so this exists for the service that adds one: call it
    before the delete and answer the typed conflict instead of a traceback.

    The product has no archive mechanism yet (``platform_tenants`` has no ``deleted_at``), so the
    message must not tell an operator to archive. It says the route does not delete this workspace
    and to contact the operator; adding an archive path and filtering reads is a separate change.
    """
    count = session.scalar(
        select(func.count())
        .select_from(AgentSettingsAudit)
        .where(AgentSettingsAudit.tenant_id == tenant_id)
    )
    if count:
        raise PlatformError(
            "conflict",
            "This workspace has agent settings history and is not deleted by this route. "
            "Contact the platform operator to close it.",
            details={"reason": "audit_history"},
        )
