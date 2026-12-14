"""Exec gate under APPLICATION isolation fails closed without identity (K6).

Audit #101 (X-06865f825f): the APPLICATION branch of ``_exec_allowed``
returned ``True`` when the caller identity was absent or its lookup raised.
Only the explicit AUTH-off single-user mode may grant host subprocess exec
by omission; with authentication on, an absent identity is non-admin. This
shares the K5a ``auth_enabled()`` helper so the two gates cannot drift.

Audit #58 follow-up (K20): this file's old contract - a partner turn keeps
the owner's exec authority at APPLICATION - is deliberately changed. A
partner turn is a different human from the process identity, so without OS
isolation it may not run host subprocess exec on a multi-user deployment;
the explicit single-user AUTH-off mode is the only exception.
"""

from __future__ import annotations

from contextlib import contextmanager
from types import SimpleNamespace

import pytest

from mytutoros.agents.loop.pipeline import AgenticLoopPipeline
from mytutoros.services.sandbox import IsolationLevel


class _Sandbox:
    def __init__(self, level: IsolationLevel) -> None:
        self._level = level

    async def isolation_level(self) -> IsolationLevel:
        return self._level


@pytest.fixture
def no_current_user():
    from mytutoros.multi_user.context import _current_user

    token = _current_user.set(None)
    try:
        yield
    finally:
        _current_user.reset(token)


@pytest.fixture
def pipeline() -> AgenticLoopPipeline:
    # ``_exec_allowed`` reads no instance state beyond the turn's metadata,
    # so the constructor's LLM/config wiring is not needed here.
    return AgenticLoopPipeline.__new__(AgenticLoopPipeline)


@pytest.fixture
def chat_turn():
    return SimpleNamespace(metadata={})


@pytest.fixture
def partner_turn():
    return SimpleNamespace(metadata={"source": "partner"})


@pytest.fixture
def as_user():
    """Push a real ``CurrentUser`` onto the request-local contextvar."""

    from mytutoros.multi_user.context import reset_current_user, set_current_user
    from mytutoros.multi_user.models import CurrentUser
    from mytutoros.multi_user.paths import scope_for_user

    @contextmanager
    def _scope(uid: str, *, role: str = "user"):
        user = CurrentUser(
            id=uid,
            username=uid,
            role=role,  # type: ignore[arg-type]
            scope=scope_for_user(uid, is_admin=role == "admin"),
        )
        token = set_current_user(user)
        try:
            yield
        finally:
            reset_current_user(token)

    return _scope


def _patch_level(monkeypatch, level: IsolationLevel) -> None:
    monkeypatch.setattr("mytutoros.services.sandbox.get_sandbox_service", lambda: _Sandbox(level))


def _set_auth_enabled(monkeypatch, enabled: bool) -> None:
    monkeypatch.setattr("mytutoros.services.auth.AUTH_ENABLED", enabled)


@pytest.mark.asyncio
async def test_application_without_identity_is_denied_when_auth_is_on(
    pipeline, chat_turn, no_current_user, monkeypatch
) -> None:
    """#101: absent context must not fall through to exec with auth on."""
    _patch_level(monkeypatch, IsolationLevel.APPLICATION)
    _set_auth_enabled(monkeypatch, True)
    assert await pipeline._exec_allowed(chat_turn) is False


@pytest.mark.asyncio
async def test_application_without_identity_allows_explicit_auth_off_mode(
    pipeline, chat_turn, no_current_user, monkeypatch
) -> None:
    """The AUTH-off single-user mode is the one explicit exception."""
    _patch_level(monkeypatch, IsolationLevel.APPLICATION)
    _set_auth_enabled(monkeypatch, False)
    assert await pipeline._exec_allowed(chat_turn) is True


@pytest.mark.asyncio
async def test_application_denies_a_regular_user(pipeline, chat_turn, as_user, monkeypatch) -> None:
    _patch_level(monkeypatch, IsolationLevel.APPLICATION)
    _set_auth_enabled(monkeypatch, True)
    with as_user("u_alice", role="user"):
        assert await pipeline._exec_allowed(chat_turn) is False


@pytest.mark.asyncio
async def test_application_allows_an_admin(pipeline, chat_turn, as_user, monkeypatch) -> None:
    _patch_level(monkeypatch, IsolationLevel.APPLICATION)
    _set_auth_enabled(monkeypatch, True)
    with as_user("u_root", role="admin"):
        assert await pipeline._exec_allowed(chat_turn) is True


@pytest.mark.asyncio
async def test_application_partner_turn_is_denied_when_auth_is_on(
    pipeline, partner_turn, no_current_user, monkeypatch, caplog
) -> None:
    """#58 follow-up: no host exec for a partner without OS isolation."""
    _patch_level(monkeypatch, IsolationLevel.APPLICATION)
    _set_auth_enabled(monkeypatch, True)

    assert await pipeline._exec_allowed(partner_turn) is False
    assert "MYTUTOROS_SANDBOX_RUNNER_URL" in caplog.text
    assert "MYTUTOROS_SANDBOX_ALLOW_SUBPROCESS" in caplog.text


@pytest.mark.asyncio
async def test_application_partner_turn_allowed_only_in_auth_off_mode(
    pipeline, partner_turn, no_current_user, monkeypatch
) -> None:
    """The single-user local install keeps its documented subprocess path."""
    _patch_level(monkeypatch, IsolationLevel.APPLICATION)
    _set_auth_enabled(monkeypatch, False)
    assert await pipeline._exec_allowed(partner_turn) is True


@pytest.mark.asyncio
async def test_application_lookup_failure_is_denied_with_auth_on(
    pipeline, chat_turn, monkeypatch
) -> None:
    """#101: an identity lookup that raises is non-admin, not a free pass."""
    _patch_level(monkeypatch, IsolationLevel.APPLICATION)
    _set_auth_enabled(monkeypatch, True)

    import mytutoros.multi_user.context as context_mod

    def _boom():
        raise RuntimeError("identity store unavailable")

    monkeypatch.setattr(context_mod, "get_current_user", _boom)
    assert await pipeline._exec_allowed(chat_turn) is False


@pytest.mark.asyncio
async def test_application_lookup_failure_allows_auth_off_mode(
    pipeline, chat_turn, monkeypatch
) -> None:
    _patch_level(monkeypatch, IsolationLevel.APPLICATION)
    _set_auth_enabled(monkeypatch, False)

    import mytutoros.multi_user.context as context_mod

    def _boom():
        raise RuntimeError("identity store unavailable")

    monkeypatch.setattr(context_mod, "get_current_user", _boom)
    assert await pipeline._exec_allowed(chat_turn) is True


@pytest.mark.asyncio
async def test_system_isolation_keeps_the_grant_rule(pipeline, chat_turn, monkeypatch) -> None:
    _patch_level(monkeypatch, IsolationLevel.SYSTEM)
    monkeypatch.setattr("mytutoros.multi_user.tool_access.exec_override", lambda: None)
    assert await pipeline._exec_allowed(chat_turn) is True
    monkeypatch.setattr("mytutoros.multi_user.tool_access.exec_override", lambda: False)
    assert await pipeline._exec_allowed(chat_turn) is False


@pytest.mark.asyncio
async def test_no_sandbox_isolation_never_allows_exec(pipeline, chat_turn, monkeypatch) -> None:
    _patch_level(monkeypatch, IsolationLevel.OFF)
    assert await pipeline._exec_allowed(chat_turn) is False
