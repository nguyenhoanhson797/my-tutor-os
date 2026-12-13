"""Resolve the provider, model, key and price a turn may use (BYOK contract 04).

Precedence, per field: the member's own row, then the tenant's row, then the environment.
The key follows the same order, except that the environment (platform) key is used only when a
platform admin has allowed it for everyone.

Two entry points keep secrets out of the read path:

- ``resolve_metadata`` returns provider/model/base_url/source/last4 and never decrypts, so
  ``GET /agent/settings`` cannot touch a key.
- ``resolve_credential`` decrypts exactly the winning layer, and only at the moment a turn or an
  explicit test-connection needs it.

Nothing here logs or formats a key. ``ResolvedModel.api_key`` is ``repr=False``.
"""

from dataclasses import dataclass, field
import os

from sqlalchemy import select

from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError

from .keyvault import KeyVaultError, generation, load_kek, open_sealed
from .models import AgentModelSettings

USER = "user"
WORKSPACE = "workspace"
PLATFORM = "platform"
ENV = "env"
NONE = "none"
ADMIN_ROLES = frozenset({"owner", "admin"})
# Display/estimate only. A USD cap may never rely on these values (owner decision, gate C2).
FALLBACK_PRICE_IN = 0.15
FALLBACK_PRICE_OUT = 0.60


@dataclass(frozen=True)
class Layer:
    """One row's contribution. Every field is optional: rows may set only a key."""

    provider: str | None = None
    model: str | None = None
    base_url: str | None = None
    key_ciphertext: str | None = None
    key_last4: str | None = None

    @classmethod
    def from_row(cls, row):
        if row is None:
            return cls()
        return cls(
            provider=(row.provider or "").strip() or None,
            model=(row.model or "").strip() or None,
            base_url=(row.base_url or "").strip() or None,
            key_ciphertext=row.key_ciphertext or None,
            key_last4=row.key_last4 or None,
        )


@dataclass(frozen=True)
class ResolvedModel:
    provider: str | None
    model: str | None
    base_url: str | None
    key_source: str
    key_last4: str | None
    # Which layer supplied ``base_url``: "user", "workspace", "env" or "none". The settings
    # screen edits the workspace override, so it needs this to tell an inherited value from one
    # it owns; the value alone cannot say which layer it came from.
    base_url_source: str = NONE
    api_key: str | None = field(default=None, repr=False)
    price_in: float | None = None
    price_out: float | None = None

    @property
    def configured(self) -> bool:
        return bool(self.provider and self.model and self.key_source != NONE)


def env_layer(environ=None) -> Layer:
    source = os.environ if environ is None else environ
    return Layer(
        provider=(source.get("PLATFORM_LLM_PROVIDER") or "").strip() or None,
        model=(source.get("PLATFORM_LLM_MODEL") or "").strip() or None,
        base_url=(source.get("PLATFORM_LLM_BASE_URL") or "").strip().rstrip("/") or None,
        key_ciphertext=None,
        key_last4=None,
    )


def _first(*values):
    for value in values:
        if value:
            return value
    return None


def _first_source(*pairs):
    """Like ``_first``, but also names the layer that won."""
    for value, source in pairs:
        if value:
            return value, source
    return None, NONE


def resolve_metadata(user: Layer, workspace: Layer, *, allow_platform_key: bool, environ=None):
    """The read path: precedence without decrypting anything."""
    env = env_layer(environ)
    if user.key_ciphertext:
        source, last4 = USER, user.key_last4
    elif workspace.key_ciphertext:
        source, last4 = WORKSPACE, workspace.key_last4
    elif (
        allow_platform_key
        and (os.environ if environ is None else environ).get("PLATFORM_LLM_API_KEY", "").strip()
    ):
        source, last4 = PLATFORM, None
    else:
        source, last4 = NONE, None
    base_url, base_url_source = _first_source(
        (user.base_url, USER),
        (workspace.base_url, WORKSPACE),
        (env.base_url, ENV),
    )
    return ResolvedModel(
        provider=_first(user.provider, workspace.provider, env.provider),
        model=_first(user.model, workspace.model, env.model),
        base_url=base_url,
        base_url_source=base_url_source,
        key_source=source,
        key_last4=last4,
    )


#: Trust order of the layers that can supply a base URL or a key: a member's own row is the
#: least trusted, the operator's environment the most. A key may be sent to a URL some other
#: layer chose only when that layer is at least as trusted as the key's layer: the member's own
#: key may go to the workspace or environment endpoint the deployment resolved for the turn
#: (contract 04 per-field precedence), but a workspace or platform key must never follow a
#: member-chosen URL, or the member could point the higher layer's key at a server they control.
_LAYER_TRUST = {USER: 0, WORKSPACE: 1, PLATFORM: 2, ENV: 2}


def _require_key_url_binding(metadata):
    """Refuse a credential whose base URL came from a less trusted layer than its key.

    An absent base URL (``NONE``) is not a mismatch: the send sites fall back to the provider
    catalog default, an endpoint no layer chose. The refusal names no URL and no key.
    """
    if metadata.key_source == NONE or metadata.base_url_source == NONE:
        return
    if _LAYER_TRUST.get(metadata.base_url_source, 0) < _LAYER_TRUST.get(metadata.key_source, 0):
        raise PlatformError(
            "provider_unavailable",
            "The saved provider key cannot be used with this endpoint",
            details={"reason": "key_url_layer_mismatch"},
        )


def resolve_credential(
    user: Layer,
    workspace: Layer,
    *,
    tenant_id,
    user_id,
    allow_platform_key: bool,
    environ=None,
    kek=None,
):
    """The turn path: metadata plus the winning key, decrypted from its own row.

    A sealed value that fails to open is a configuration error, not a reason to fall back to a
    different layer: silently using another key would bill the wrong owner (gate R6). The winning
    key is likewise never sent to a base URL a less trusted layer supplied
    (:func:`_require_key_url_binding`): per-field precedence decides WHICH layer pays, this decides
    whether that layer's key may travel to the resolved endpoint at all.
    """
    metadata = resolve_metadata(
        user, workspace, allow_platform_key=allow_platform_key, environ=environ
    )
    _require_key_url_binding(metadata)
    if metadata.key_source == PLATFORM:
        api_key = (
            (os.environ if environ is None else environ).get("PLATFORM_LLM_API_KEY", "").strip()
        )
        return ResolvedModel(**{**metadata.__dict__, "api_key": api_key})
    if metadata.key_source == NONE:
        return metadata
    layer = user if metadata.key_source == USER else workspace
    scope_id = user_id if metadata.key_source == USER else tenant_id
    # The AAD records the provider saved with the key. A row that set no provider of its own was
    # sealed against the resolved one, which is the row's fallback here.
    provider_for_aad = layer.provider or metadata.provider or ""
    try:
        api_key = open_sealed(
            load_kek(environ) if kek is None else kek,
            layer.key_ciphertext,
            aad=generation(tenant_id, scope_id, provider_for_aad),
        )
    except KeyVaultError:
        raise PlatformError(
            "provider_unavailable",
            "The saved provider key could not be read",
            details={"reason": "key_unreadable"},
        ) from None
    return ResolvedModel(**{**metadata.__dict__, "api_key": api_key})


def price_for(prices, provider, model):
    """``(in, out)`` for a provider/model pair, or None when the table has no entry."""
    wanted = (str(provider or "").lower(), str(model or ""))
    for row in prices:
        if (str(row.provider).lower(), str(row.model)) == wanted:
            return float(row.in_per_mtok), float(row.out_per_mtok)
    return None


def _cap(settings, name):
    """A cap that may not exist on this branch's settings yet (global caps arrive with #16)."""
    return float(getattr(settings, name, 0) or 0)


def usd_capped(settings):
    """Does any USD ceiling apply? Zero means "no dollar ceiling" for that layer."""
    return (
        _cap(settings, "agent_daily_usd") > 0
        or _cap(settings, "agent_global_daily_usd") > 0
        or _cap(settings, "agent_global_monthly_usd") > 0
    )


def require_price(prices, provider, model, *, settings=None):
    """Refuse a turn when a USD cap applies and the model has no price (gate R5).

    Without a USD cap (a zero cap means "no dollar ceiling"), the token cap still holds and the
    missing price is not an error. The message names the fix, because this is an admin action, not
    a transient provider failure.
    """
    settings = settings or PlatformSettings()
    priced = price_for(prices, provider, model)
    if priced is not None:
        return priced
    if usd_capped(settings):
        raise PlatformError(
            "provider_unavailable",
            "This model has no price, so the USD caps cannot be enforced. "
            "Set the model price before using a dollar ceiling.",
            details={
                "reason": "unknown_price",
                "action": "set_model_price",
                "provider": provider,
                "model": model,
            },
        )
    return None


def prices_view(price, *, settings=None):
    """The price block of a settings read.

    A configured row is authoritative. Without a USD cap, the documented fallback is shown as an
    estimate and flagged ``source = "fallback"`` so no report mistakes it for a priced turn. Under
    a cap the model would be refused, so nothing is asserted about its price.
    """
    if price is not None:
        return {
            "in_per_mtok": float(price.in_per_mtok),
            "out_per_mtok": float(price.out_per_mtok),
            "source": "table",
        }
    if not usd_capped(settings or PlatformSettings()):
        return {
            "in_per_mtok": FALLBACK_PRICE_IN,
            "out_per_mtok": FALLBACK_PRICE_OUT,
            "source": "fallback",
        }
    return {"in_per_mtok": None, "out_per_mtok": None, "source": "unset"}


def permissions_for(role: str | None, *, platform_admin: bool = False):
    """What the settings screen may offer this caller."""
    return {
        "can_edit_settings": bool(platform_admin or (role or "") in ADMIN_ROLES),
        "can_write_workspace_key": bool(platform_admin or (role or "") in ADMIN_ROLES),
        "can_edit_global": bool(platform_admin),
    }


def load_layers(session, *, tenant_id, user_id):
    """Read the member's row and the tenant's row as ``Layer`` values (no decryption)."""
    rows = session.scalars(
        select(AgentModelSettings).where(
            AgentModelSettings.tenant_id == tenant_id,
            AgentModelSettings.scope.in_((USER, WORKSPACE)),
        )
    ).all()
    user_row = next((row for row in rows if row.scope == USER and row.user_id == user_id), None)
    workspace_row = next((row for row in rows if row.scope == WORKSPACE), None)
    return Layer.from_row(user_row), Layer.from_row(workspace_row)
