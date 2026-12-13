"""Absent-context identities must fail closed outside AUTH-off mode (K5a).

The pre-fix behaviour granted the synthetic local administrator whenever no
user was installed in the context (``get_current_user`` fallback, partner
detection swallowing exceptions, ``ImportError`` granting setup-admin, and
owner resolution defaulting to ``LOCAL_ADMIN_ID``). These tests pin the rule
that the AUTH-off single-user synthetic admin is the *only* such fallback:
with authentication on, a missing context is an error, never admin.
"""

from __future__ import annotations

import pytest


@pytest.fixture
def no_current_user():
    from mytutoros.multi_user.context import _current_user

    token = _current_user.set(None)
    try:
        yield
    finally:
        _current_user.reset(token)


def _set_auth_enabled(monkeypatch, enabled: bool) -> None:
    monkeypatch.setattr("mytutoros.services.auth.AUTH_ENABLED", enabled)


# ---------------------------------------------------------------------------
# Shared decision helper: multi_user.context
# ---------------------------------------------------------------------------


def test_absent_context_fails_closed_when_auth_enabled(no_current_user, monkeypatch):
    from mytutoros.multi_user.context import (
        get_current_user,
        get_current_user_or_none,
        user_from_token_payload,
    )

    _set_auth_enabled(monkeypatch, True)
    assert get_current_user_or_none() is None
    with pytest.raises(LookupError):
        get_current_user()
    with pytest.raises(LookupError):
        user_from_token_payload(None)


def test_absent_context_is_synthetic_admin_only_when_auth_disabled(
    no_current_user, monkeypatch
):
    from mytutoros.multi_user.context import get_current_user, user_from_token_payload
    from mytutoros.multi_user.models import LOCAL_ADMIN_ID

    _set_auth_enabled(monkeypatch, False)
    user = get_current_user()
    assert user.id == LOCAL_ADMIN_ID
    assert user.is_admin
    assert user_from_token_payload(None).id == LOCAL_ADMIN_ID


def test_installed_user_is_returned_regardless_of_auth_mode(no_current_user, as_user, monkeypatch):
    from mytutoros.multi_user.context import get_current_user

    _set_auth_enabled(monkeypatch, True)
    with as_user("u_alice", role="user"):
        assert get_current_user().id == "u_alice"
        assert not get_current_user().is_admin


# ---------------------------------------------------------------------------
# Owner/workspace resolution: multi_user.paths
# ---------------------------------------------------------------------------


def test_owner_resolution_fails_closed_without_context_when_auth_enabled(
    mu_isolated_root, no_current_user, monkeypatch
):
    from mytutoros.multi_user.paths import (
        current_owner_id,
        get_account_path_service,
        get_owner_path_service,
    )

    _set_auth_enabled(monkeypatch, True)
    with pytest.raises(LookupError):
        current_owner_id()
    with pytest.raises(LookupError):
        get_owner_path_service()
    # Workspace resolution doubles as deployment bootstrap (import-time
    # settings paths), so it keeps returning the default instance; only
    # authority-bearing resolution (identity/owner above) fails closed.
    from mytutoros.services.path_service import PathService

    assert get_account_path_service() is PathService.get_instance()


def test_owner_resolution_keeps_deployment_identity_when_auth_disabled(
    mu_isolated_root, no_current_user, monkeypatch
):
    from mytutoros.multi_user.paths import current_owner_id, get_account_path_service
    from mytutoros.multi_user.models import LOCAL_ADMIN_ID
    from mytutoros.services.path_service import PathService

    _set_auth_enabled(monkeypatch, False)
    assert current_owner_id() == LOCAL_ADMIN_ID
    assert get_account_path_service() is PathService.get_instance()


def test_partner_scope_resolves_to_its_recorded_owner(mu_isolated_root, monkeypatch):
    from mytutoros.multi_user.context import reset_current_user, set_current_user
    from mytutoros.multi_user.models import CurrentUser, UserScope
    from mytutoros.multi_user.paths import current_owner_id, get_owner_path_service
    from mytutoros.services.partners.scope import partner_user

    owner_scope = UserScope(
        kind="user",
        user_id="u_owner",
        root=(mu_isolated_root / "data" / "users" / "u_owner").resolve(),
    )
    owner = CurrentUser(id="u_owner", username="owner", role="user", scope=owner_scope)
    monkeypatch.setattr(
        "mytutoros.multi_user.partner_access.partner_owner_id", lambda _pid: "u_owner"
    )
    monkeypatch.setattr(
        "mytutoros.services.partners.interaction.actor_for_account", lambda _uid: owner
    )
    _set_auth_enabled(monkeypatch, True)

    token = set_current_user(partner_user("ada"))
    try:
        assert current_owner_id() == "u_owner"
        assert get_owner_path_service().get_user_root() == (owner_scope.root / "user")
    finally:
        reset_current_user(token)


def test_admin_managed_partner_owner_is_the_local_admin(mu_isolated_root, monkeypatch):
    from mytutoros.multi_user.context import reset_current_user, set_current_user
    from mytutoros.multi_user.models import LOCAL_ADMIN_ID
    from mytutoros.multi_user.paths import current_owner_id, get_admin_path_service, get_owner_path_service
    from mytutoros.services.partners.scope import partner_user

    monkeypatch.setattr("mytutoros.multi_user.partner_access.partner_owner_id", lambda _pid: "")
    _set_auth_enabled(monkeypatch, True)

    token = set_current_user(partner_user("ada"))
    try:
        assert current_owner_id() == LOCAL_ADMIN_ID
        assert get_owner_path_service().get_user_root() == (
            get_admin_path_service().get_user_root()
        )
    finally:
        reset_current_user(token)


def test_partner_with_unavailable_owner_fails_closed(mu_isolated_root, monkeypatch):
    from mytutoros.multi_user.context import reset_current_user, set_current_user
    from mytutoros.multi_user.paths import current_owner_id
    from mytutoros.services.partners.scope import partner_user

    monkeypatch.setattr(
        "mytutoros.multi_user.partner_access.partner_owner_id", lambda _pid: "u_gone"
    )
    monkeypatch.setattr(
        "mytutoros.services.partners.interaction.actor_for_account", lambda _uid: None
    )
    _set_auth_enabled(monkeypatch, True)

    token = set_current_user(partner_user("ada"))
    try:
        with pytest.raises(LookupError):
            current_owner_id()
    finally:
        reset_current_user(token)


# ---------------------------------------------------------------------------
# Partner workspace binding: services.partners.workspace_binding
# ---------------------------------------------------------------------------


def test_ownerless_partner_workspace_fails_closed_when_auth_enabled(monkeypatch):
    from mytutoros.services.partners.workspace_binding import workspace_owner
    from mytutoros.services.workspace import WorkspaceError

    _set_auth_enabled(monkeypatch, True)
    with pytest.raises(WorkspaceError, match="unavailable"):
        workspace_owner("")


def test_ownerless_partner_workspace_is_local_admin_when_auth_disabled(monkeypatch):
    from mytutoros.multi_user.models import LOCAL_ADMIN_ID
    from mytutoros.services.partners.workspace_binding import workspace_owner

    _set_auth_enabled(monkeypatch, False)
    assert workspace_owner("").id == LOCAL_ADMIN_ID


# ---------------------------------------------------------------------------
# Setup capability access: capabilities.setup.access
# ---------------------------------------------------------------------------


def test_setup_refuses_every_scope_without_context_when_auth_enabled(
    no_current_user, monkeypatch
):
    from mytutoros.capabilities.setup.access import can_write

    _set_auth_enabled(monkeypatch, True)
    assert can_write("personal").allowed is False
    assert can_write("global").allowed is False


def test_setup_allows_synthetic_admin_when_auth_disabled(no_current_user, monkeypatch):
    from mytutoros.capabilities.setup.access import can_write

    _set_auth_enabled(monkeypatch, False)
    assert can_write("personal").allowed is True
    assert can_write("global").allowed is True


def test_setup_personal_open_to_signed_in_user_global_admin_only(as_user, monkeypatch):
    from mytutoros.capabilities.setup.access import can_write

    _set_auth_enabled(monkeypatch, True)
    with as_user("u_alice", role="user"):
        assert can_write("personal").allowed is True
        assert can_write("global").allowed is False
    with as_user("u_root", role="admin"):
        assert can_write("personal").allowed is True
        assert can_write("global").allowed is True


def test_setup_partner_turn_refused_with_real_identity_resolution(
    mu_isolated_root, monkeypatch
):
    from mytutoros.capabilities.setup.access import can_write
    from mytutoros.multi_user.context import reset_current_user, set_current_user
    from mytutoros.services.partners.scope import partner_user

    _set_auth_enabled(monkeypatch, True)
    token = set_current_user(partner_user("ada"))
    try:
        assert can_write("personal").allowed is False
        assert can_write("global").allowed is False
    finally:
        reset_current_user(token)
