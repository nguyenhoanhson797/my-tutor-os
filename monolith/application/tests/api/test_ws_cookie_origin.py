"""WebSocket cookie-origin check at upgrade (audit #55/#56, CSWSH).

``ws_require_auth`` accepts the ambient ``dt_token`` cookie on the
handshake. With ``cookie_secure`` on, the cookie is ``SameSite=None`` and a
malicious site visited by a signed-in victim can open a WebSocket that the
browser authenticates as the victim — reading and writing turns/books in
the victim account. Cookie-sourced upgrades must therefore carry an
``Origin`` (falling back to ``Referer``) inside the same explicit frontend
allowlist the HTTP CSRF guard uses. Credentials the client presents
explicitly (Sec-WebSocket-Protocol token, ``?token=``) are not ambient —
a cross-site page does not know the victim token — and stay exempt.
Auth-disabled local mode installs no cookie credential and is unaffected.

Venue: moved here from ``tests/multi_user/`` (item 428) - that directory is
collected by no PR job, so these arms merged on #436 without ever executing
in CI. ``tests/api`` is collected by the Backend api PR job.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

ALLOWED_ORIGIN = "https://app.example.com"
EVIL_ORIGIN = "https://evil.example.com"


class _FakeWs:
    def __init__(self, *, cookies=None, headers=None, query_params=None) -> None:
        self.cookies = dict(cookies or {})
        self.headers = dict(headers or {})
        self.query_params = dict(query_params or {})
        self.state = SimpleNamespace()
        self.closed_code: int | None = None

    async def close(self, code: int = 1000) -> None:
        self.closed_code = code


def _prepare(monkeypatch, *, auth_enabled: bool = True):
    from mytutoros.api.routers import auth as auth_router

    installed: dict = {}
    sentinel = object()

    def fake_decode(token):
        return SimpleNamespace(username="alice", role="user") if token == "good-token" else None

    def fake_install(payload):
        installed["payload"] = payload
        return sentinel

    monkeypatch.setattr(auth_router, "AUTH_ENABLED", auth_enabled)
    monkeypatch.setattr(auth_router, "decode_token", fake_decode)
    monkeypatch.setattr(auth_router, "_install_current_user", fake_install)
    monkeypatch.setattr(auth_router, "_install_request_workspace", lambda ws: None)
    monkeypatch.setattr(
        auth_router,
        "frontend_cors_allowlist",
        lambda: [ALLOWED_ORIGIN],
        raising=False,
    )
    return auth_router, installed, sentinel


def _require(monkeypatch, ws, *, auth_enabled: bool = True):
    auth_router, installed, sentinel = _prepare(monkeypatch, auth_enabled=auth_enabled)
    result = asyncio.run(auth_router.ws_require_auth(ws))
    return auth_router, installed, sentinel, result


def test_cookie_from_allowed_origin_is_accepted(monkeypatch) -> None:
    ws = _FakeWs(cookies={"dt_token": "good-token"}, headers={"origin": ALLOWED_ORIGIN})
    _, installed, sentinel, result = _require(monkeypatch, ws)

    assert result is sentinel
    assert installed["payload"] is not None
    assert ws.closed_code is None


def test_cookie_from_disallowed_origin_is_rejected(monkeypatch) -> None:
    ws = _FakeWs(cookies={"dt_token": "good-token"}, headers={"origin": EVIL_ORIGIN})
    auth_router, installed, _, result = _require(monkeypatch, ws)

    assert result is auth_router.ws_auth_failed
    assert ws.closed_code == 4403
    assert "payload" not in installed


def test_cookie_without_origin_or_referer_is_rejected(monkeypatch) -> None:
    ws = _FakeWs(cookies={"dt_token": "good-token"})
    auth_router, installed, _, result = _require(monkeypatch, ws)

    assert result is auth_router.ws_auth_failed
    assert ws.closed_code == 4403
    assert "payload" not in installed


def test_cookie_referer_fallback_is_normalized_to_origin(monkeypatch) -> None:
    ws = _FakeWs(
        cookies={"dt_token": "good-token"},
        headers={"referer": f"{ALLOWED_ORIGIN}/deep/page?tab=1"},
    )
    _, _, sentinel, result = _require(monkeypatch, ws)

    assert result is sentinel
    assert ws.closed_code is None


def test_subprotocol_token_is_exempt_from_origin_check(monkeypatch) -> None:
    ws = _FakeWs(
        cookies={"dt_token": "good-token"},
        headers={
            "origin": EVIL_ORIGIN,
            "sec-websocket-protocol": "dt.token.good-token",
        },
    )
    _, _, sentinel, result = _require(monkeypatch, ws)

    assert result is sentinel
    assert ws.closed_code is None


def test_query_token_is_exempt_from_origin_check(monkeypatch) -> None:
    ws = _FakeWs(headers={"origin": EVIL_ORIGIN}, query_params={"token": "good-token"})
    _, _, sentinel, result = _require(monkeypatch, ws)

    assert result is sentinel
    assert ws.closed_code is None


def test_auth_disabled_ignores_cookie_origin(monkeypatch) -> None:
    ws = _FakeWs(cookies={"dt_token": "anything"}, headers={"origin": EVIL_ORIGIN})
    _, _, sentinel, result = _require(monkeypatch, ws, auth_enabled=False)

    assert result is sentinel
    assert ws.closed_code is None
