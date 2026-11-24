"""Settings, keys, limits and audit for the agent (contract 04).

This module owns the write path. Three rules shape it:

- A read never decrypts. ``settings_view`` builds its answer from ``model_settings`` metadata, so a
  GET cannot fail because a key is unreadable, and cannot be slow because a key is opened.
- A key is write-only. Only ``last4`` and the timestamp leave the server; the audit row records
  field names, never values.
- Settings are writable while the agent is off. Only a model call waits for enablement, so a user
  can configure everything before launch.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
import hmac
import os

from sqlalchemy import func, select

from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import OPERATOR_PERMISSIONS

from . import keyvault, model_settings, provider_catalog
from .models import AgentModelPrice, AgentModelSettings, AgentPolicySettings, AgentSettingsAudit
from .network_guard import require_safe_endpoint, validate_base_url

GLOBAL = "global"
TENANT = "tenant"
USER = "user"
WORKSPACE = "workspace"
#: Sentinel for "the caller did not send this field", so null (clear) and absent differ.
_UNSET = object()
ADMIN_ROLES = frozenset({"owner", "admin"})
MAX_KEY_CHARS = 4000
AUDIT_RETENTION_DAYS = 365
CHANGED_FIELDS = frozenset(
    {
        "provider",
        "model",
        "base_url",
        "api_key",
        "limits.tenant.daily_usd",
        "limits.tenant.monthly_usd",
        "limits.tenant.daily_tokens",
        "limits.global.daily_usd",
        "limits.global.monthly_usd",
        "allow_platform_key",
    }
)
TENANT_LIMIT_FIELDS = frozenset(
    {"limits.tenant.daily_usd", "limits.tenant.monthly_usd", "limits.tenant.daily_tokens"}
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
                (AgentPolicySettings.scope.in_((TENANT, USER)))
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


def limits_view(session, *, tenant_id, user_id, settings=None, environ=None) -> dict:
    settings = settings or PlatformSettings()
    policy = load_policy(session, tenant_id=tenant_id, user_id=user_id)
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
    }


def settings_view(session, actor, *, settings=None, environ=None) -> dict:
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
) -> dict:
    """Save the provider/model/base URL and the tenant caps, partially.

    ``body`` is a mapping: ``provider``, ``model``, optional ``base_url`` and optional ``limits``
    with a ``tenant`` layer only. An absent field is left unchanged, so a caps-only save does not
    need to repeat the provider and model. ``base_url: null`` clears the override; an echoed
    value that already matches what the view shows is ignored rather than revalidated. Global
    ceilings and ``allow_platform_key`` are platform-wide and have their own route
    (``save_global_limits``), because this route is tenant-scoped.

    The endpoint row is the caller's own row when it exists, else the workspace row: the read
    path resolves user-first, so writing the other row would store values that never win
    (``_target_row``). Key columns are never written here.
    """
    actor = _actor(actor)
    require_settings_admin(actor)
    limits = body.get("limits") or {}
    if not isinstance(limits, dict):
        raise PlatformError("validation_error", details={"fields": {"limits": "invalid"}})
    if set(limits) - {TENANT}:
        raise PlatformError(
            "validation_error",
            "Global ceilings have their own route",
            details={"fields": {"limits.global": "separate_route"}},
        )
    if "allow_platform_key" in body:
        raise PlatformError(
            "validation_error",
            "The platform-key flag has its own route",
            details={"fields": {"allow_platform_key": "separate_route"}},
        )

    changed = []
    user_row, workspace_row = load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    target_row = _target_row(user_row, workspace_row)
    if target_row is None:
        target_row = AgentModelSettings(
            tenant_id=actor.tenant_id,
            user_id=None,
            scope=WORKSPACE,
        )
        session.add(target_row)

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
    target_row.updated_by = actor.user_id
    target_row.updated_at = utcnow()

    limits_changed = _save_limits(
        session,
        actor,
        limits,
        changed=changed,
        environ=environ,
    )
    if changed:
        only_limits = limits_changed and not (set(changed) - TENANT_LIMIT_FIELDS)
        _audit(
            session,
            actor,
            action="limits_saved" if only_limits else "settings_saved",
            scope=target_row.scope,
            provider=target_row.provider,
            model=target_row.model,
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


def _save_limits(session, actor, limits, *, changed, environ=None):
    """Write the tenant layer only; each changed cap is recorded by its own field name."""
    changed_any = False
    for scope, payload in limits.items():
        if scope != TENANT:
            raise PlatformError(
                "validation_error",
                details={"fields": {f"limits.{scope}": "separate_route"}},
            )
        if not isinstance(payload, dict):
            raise PlatformError(
                "validation_error",
                details={"fields": {f"limits.{scope}": "invalid"}},
            )
        unknown = set(payload) - {"daily_usd", "monthly_usd", "daily_tokens"}
        if unknown:
            raise PlatformError(
                "validation_error",
                details={"fields": {f"limits.{scope}": "unknown_field"}},
            )
        row = _policy_row(
            session,
            scope=scope,
            tenant_id=actor.tenant_id,
            user_id=actor.user_id if scope == USER else None,
        )
        fields = []
        for name in ("daily_usd", "monthly_usd", "daily_tokens"):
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
                        details={"fields": {f"limits.{scope}.{name}": "must_be_positive"}},
                    )
            if getattr(row, name) != value:
                setattr(row, name, value)
                fields.append(name)
        if fields:
            row.updated_by = actor.user_id
            row.updated_at = utcnow()
            changed.extend(f"limits.{scope}.{name}" for name in fields)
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
