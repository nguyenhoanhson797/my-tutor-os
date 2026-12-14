"""Who may let the setup agent change what.

Two rules, both inherited from where the settings files already live rather
than invented here:

*Personal* rows are the ones :class:`~mytutoros.services.path_service.PathService`
already resolves per user — a write lands in the caller's own
``settings/interface.json`` and is invisible to everyone else. Any signed-in
person may therefore change their own.

*Global* rows are the shared deployment settings under
``data/user/settings`` (``get_runtime_settings_dir`` does not go through the
per-user path service). Changing one changes it for every account on the
install, which is exactly the boundary
:func:`mytutoros.api.routers.settings._require_settings_admin` already guards —
so the capability requires the same administrator role rather than inventing a
softer rule for the chat surface than the settings page enforces.

A **partner is refused outright**, for either scope. A partner is a synthetic
user whose owner is a real account: its turns resolve ownership to that person
(:func:`~mytutoros.multi_user.paths.get_owner_path_service`), so honouring a
configuration request from an IM-facing companion would mean letting whoever is
chatting with it reconfigure the owner's MyTutorOS — including, if the owner is
an administrator, the whole deployment.
"""

from __future__ import annotations

from dataclasses import dataclass

from mytutoros.services.config.settings_spec import Scope


@dataclass(frozen=True, slots=True)
class AccessDecision:
    """Whether a write may proceed, and what to tell the model when it may not.

    ``reason`` is written for the model to relay to the user, so it names the
    human remedy ("ask an administrator") rather than the internal rule.
    """

    allowed: bool
    reason: str = ""


def _auth_enabled() -> bool:
    try:
        from mytutoros.multi_user.context import auth_enabled

        return auth_enabled()
    except Exception:  # noqa: BLE001 - unreadable mode: fail closed
        return True


def _is_partner_turn() -> bool:
    try:
        from mytutoros.core.identities import is_partner_user_id
        from mytutoros.multi_user.context import get_current_user

        return bool(is_partner_user_id(get_current_user().id))
    except Exception:  # noqa: BLE001 - unresolvable identity
        # Partner detection must never grant by failing. Only the AUTH-off
        # single-user mode — whose sole identity is the synthetic admin, so
        # never a partner — may treat an unresolved turn as a person's.
        return _auth_enabled()


def _is_admin() -> bool:
    """Whether the caller may change deployment-wide settings.

    The only grant without a resolved administrator identity is the AUTH-off
    single-user mode, whose sole identity is the synthetic local
    administrator. An unimportable identity layer or an unresolvable
    identity is a refusal: granting administrator rights on a broken read is
    the wrong way to be wrong, and the caller still keeps their personal
    preferences either way (partner turns are refused outright before this
    is even consulted).
    """
    try:
        from mytutoros.multi_user.context import get_current_user
    except ImportError:
        return not _auth_enabled()
    try:
        return bool(get_current_user().is_admin)
    except Exception:  # noqa: BLE001 - unresolvable identity: refuse, do not grant
        return False


def can_write(scope: Scope) -> AccessDecision:
    """Decide whether the current turn may write a row of the given scope."""
    if _is_partner_turn():
        return AccessDecision(
            allowed=False,
            reason=(
                "Configuration cannot be changed from a partner conversation. "
                "The owner can make this change in MyTutorOS directly."
            ),
        )
    if scope == "personal":
        return AccessDecision(allowed=True)
    if _is_admin():
        return AccessDecision(allowed=True)
    return AccessDecision(
        allowed=False,
        reason=(
            "This is a deployment-wide setting that applies to every account, so only an "
            "administrator can change it. Personal preferences (interface language, reply "
            "language, theme) can still be changed here."
        ),
    )


def writable_scopes() -> tuple[Scope, ...]:
    """Scopes the current turn may write — used to describe the surface up front."""
    scopes: tuple[Scope, ...] = ("personal", "global")
    return tuple(scope for scope in scopes if can_write(scope).allowed)


__all__ = ["AccessDecision", "can_write", "writable_scopes"]
