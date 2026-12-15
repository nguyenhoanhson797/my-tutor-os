"""Stable process-local identity for session stores and turn runtimes."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True, slots=True)
class StoreScope:
    """A storage backend as seen by one authenticated workspace owner."""

    backend: str
    resource: str
    owner_id: str

    @property
    def cache_key(self) -> str:
        return f"{self.backend}:{self.resource}:{self.owner_id}"


def current_owner_id() -> str:
    from mytutoros.multi_user.context import get_current_user

    return str(get_current_user().id or "local-admin")


def current_principal_id() -> str:
    """The authenticated account asking right now, or ``""`` when unreadable.

    Unlike :func:`current_owner_id`, this never substitutes the local
    administrator: a missing identity stays empty so fail-closed checks can
    refuse instead of silently acting as admin (audit #80).
    """
    from mytutoros.multi_user.context import get_current_user_or_none

    user = get_current_user_or_none()
    return str(user.id or "") if user is not None else ""


def user_may_act_on_principal(principal_id: str) -> bool:
    """Whether the caller may act on a turn recorded for *principal_id*.

    Fail closed, mirroring the K5a/K6 exec gate: with authentication on, a
    turn with no recorded principal (a legacy row) or an unreadable caller
    identity is refused. The explicit AUTH-off single-user mode keeps the
    historical behaviour via the same ``auth_enabled()`` helper.
    """
    from mytutoros.multi_user.context import auth_enabled

    if not auth_enabled():
        return True
    principal_id = str(principal_id or "")
    if not principal_id:
        return False
    return current_principal_id() == principal_id


def turn_row_may_act(turn: Any) -> bool:
    """Whether the caller may act on a loaded turn row (audit #80).

    Rows from stores without a principal column (PocketBase scopes every
    row server-side by its captured store scope) carry no ``principal_id``
    key; those fall back to the store-level gate the caller already passed.
    SQLite rows always carry the key, so an empty principal is a legacy
    row and fails closed with auth on.
    """
    if not isinstance(turn, dict) or "principal_id" not in turn:
        return True
    return user_may_act_on_principal(str(turn.get("principal_id") or ""))


# Trusted-internal marker for turn reads (audit #80 successor, item 426).
# Census of permitted users: TurnRecoveryService._recover_turn
# (runtime/coordination/recovery.py) only — leader-only background recovery
# of lease-expired turns, writes gated by fencing-token CAS. Every other
# reader keys off an installed principal (request context, or the context
# copied into the owning execution): app/service entry points, the
# TurnLifecycle execution/subscribe paths, learning_adapter, mastery
# choices recovery, and request_preparer. Do not add a caller here without
# recording why no identity can be installed.
_internal_turn_reads: ContextVar[bool] = ContextVar("mytutoros_internal_turn_reads", default=False)


@contextmanager
def internal_turn_read_scope() -> Iterator[None]:
    """Mark turn reads by this task as trusted-internal (unscoped).

    Only the census above may enter. Absent identity alone never grants
    this: see ``SQLiteSessionStore._turn_read_owner``.
    """
    token = _internal_turn_reads.set(True)
    try:
        yield
    finally:
        _internal_turn_reads.reset(token)


def in_internal_turn_read_scope() -> bool:
    return _internal_turn_reads.get()


def pocketbase_scope(url: str) -> StoreScope:
    from mytutoros.services.workspace.context import current_workspace_id

    return StoreScope(
        backend="pocketbase",
        resource=f"{str(url or '').rstrip('/')}#workspace={current_workspace_id()}",
        owner_id=current_owner_id(),
    )


def store_scope(store: Any) -> StoreScope:
    explicit = getattr(store, "store_scope", None)
    if isinstance(explicit, StoreScope):
        return explicit

    db_path = getattr(store, "db_path", None)
    if db_path is not None:
        return StoreScope(
            backend="sqlite",
            resource=str(Path(db_path).resolve()),
            owner_id=current_owner_id(),
        )

    return StoreScope(
        backend=f"custom:{type(store).__module__}.{type(store).__qualname__}",
        resource=str(getattr(store, "scope_key", "default")),
        owner_id=current_owner_id(),
    )


def store_owner_id(store: Any) -> str:
    """The account a store instance is bound to, or ``""`` when unbound.

    PocketBase stores carry their captured :class:`StoreScope`; the SQLite
    store records the owning account in the database itself (``store_meta``)
    and exposes it as ``captured_owner_id``. An empty value means the store is
    not identity-bound: the explicit AUTH-off single-user mode, or an internal
    caller that named a scope on purpose (audit #80).
    """
    explicit = getattr(store, "store_scope", None)
    if isinstance(explicit, StoreScope):
        return str(explicit.owner_id or "")
    return str(getattr(store, "captured_owner_id", "") or "")


def store_belongs_to_caller(store: Any) -> bool:
    """Whether *store* may act for the request identity asking right now.

    This is the turn-lifecycle ownership gate: a store shared between
    accounts (or a runtime built on top of one) must not accept a turn id it
    can merely name. Unbound stores and AUTH-off mode keep the historical
    behaviour.
    """
    owner = store_owner_id(store)
    if not owner:
        return True
    from mytutoros.multi_user.context import auth_enabled, get_current_user_or_none

    if not auth_enabled():
        return True
    user = get_current_user_or_none()
    return user is not None and str(user.id) == owner


__all__ = [
    "StoreScope",
    "current_owner_id",
    "current_principal_id",
    "in_internal_turn_read_scope",
    "internal_turn_read_scope",
    "pocketbase_scope",
    "store_belongs_to_caller",
    "store_owner_id",
    "store_scope",
    "turn_row_may_act",
    "user_may_act_on_principal",
]
