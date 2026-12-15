"""Book WebSocket must honor the learning-surface policy (audit #105, K24).

Over HTTP, the books module is ``auth=learning``: every `/api/books` route
passes `require_learning_surface`, which resolves the surface from the path
(`books`) and refuses accounts whose learning policy does not expose it. The
WebSocket twin (`/ws/books`, manifest `auth=public`) did `ws_require_auth`
only, so a surface-restricted learner could create/confirm/compile/regenerate
books over the socket. The handler now asserts the same surface at handshake;
a denied account's socket is closed before accept, exactly as HTTP hides the
whole surface (reads included), not just the mutating commands.

Venue: ``tests/api`` is collected by the Backend api PR job.
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from mytutoros.api.routers import book as book_router
from mytutoros.book import event_hub
from mytutoros.multi_user import learning_access

BOOK_ID = "bk_ws_surface"


@pytest.fixture(autouse=True)
def _clean_hub():
    event_hub._buses.clear()
    yield
    event_hub._buses.clear()


class _Dump:
    def __init__(self, payload: dict) -> None:
        self._payload = payload
        self.id = str(payload.get("id") or "")

    def model_dump(self, mode: str = "python") -> dict:
        return dict(self._payload)


class _StubEngine:
    def __init__(self) -> None:
        self.created: list[str] = []
        self.compiled: list[str] = []

    def load_book(self, book_id: str):
        from mytutoros.book.models import Book

        return Book(id=book_id) if book_id == BOOK_ID else None

    async def create_book(self, **kwargs):
        self.created.append(str(kwargs.get("user_intent") or ""))
        return (
            _Dump({"id": "bk_new"}),
            _Dump({"title": "Proposal"}),
        )

    async def compile_page(self, *, book_id, page_id, force=False):
        from mytutoros.book.models import Page

        self.compiled.append(page_id)
        return Page(id=page_id, book_id=book_id)


def _learner(tmp_path: Path):
    from mytutoros.multi_user.models import CurrentUser, UserScope

    return CurrentUser(
        id="learner-1",
        username="student",
        role="user",
        scope=UserScope(kind="user", user_id="learner-1", root=tmp_path / "learner"),
    )


def _install(fake_auth_user):
    async def fake_ws_require_auth(ws):
        from mytutoros.multi_user.context import set_current_user

        return set_current_user(fake_auth_user)

    return fake_ws_require_auth


@pytest.fixture()
def make_client(monkeypatch, tmp_path):
    def _make(*, allowed_surfaces: list[str] | None, engine: _StubEngine) -> TestClient:
        from fastapi import FastAPI

        from mytutoros.api.routers import auth as auth_router

        learner = _learner(tmp_path)
        monkeypatch.setattr(auth_router, "ws_require_auth", _install(learner))
        policy = None
        if allowed_surfaces is not None:
            policy = {
                "learning_policy": {
                    "allowed_capabilities": ["chat"],
                    "allowed_surfaces": allowed_surfaces,
                }
            }
        monkeypatch.setattr(learning_access, "load_grant", lambda _uid: dict(policy or {}))
        monkeypatch.setattr(book_router, "get_book_engine", lambda: engine)
        monkeypatch.setattr(book_router, "can_create_book", lambda: True)

        app = FastAPI()
        app.include_router(book_router.router, prefix="/api")
        app.include_router(book_router.ws_router, prefix="/ws")
        return TestClient(app)

    return _make


def test_surface_restricted_learner_is_refused_at_handshake(make_client) -> None:
    engine = _StubEngine()
    client = make_client(allowed_surfaces=["chat", "reading"], engine=engine)

    with pytest.raises(WebSocketDisconnect) as excinfo:
        with client.websocket_connect("/ws/books") as ws:
            ws.send_json({"type": "create", "user_intent": "evil book"})
            ws.send_json({"type": "compile_page", "book_id": BOOK_ID, "page_id": "pg_1"})

    assert excinfo.value.code == 4403
    assert engine.created == [], "no book may be created for a surface-denied account"
    assert engine.compiled == [], "no page may be compiled for a surface-denied account"


def test_learner_with_books_surface_still_creates_and_compiles(make_client) -> None:
    engine = _StubEngine()
    client = make_client(allowed_surfaces=["chat", "reading", "books"], engine=engine)

    with client.websocket_connect("/ws/books") as ws:
        ws.send_json({"type": "create", "user_intent": "make a book"})
        frame = ws.receive_json()
        assert frame["type"] == "create_result"

        ws.send_json({"type": "compile_page", "book_id": BOOK_ID, "page_id": "pg_1"})
        frame = ws.receive_json()
        assert frame["type"] == "compile_page_result"

    assert engine.created == ["make a book"]
    assert engine.compiled == ["pg_1"]


def test_account_without_learning_policy_is_allowed(make_client) -> None:
    """No grant policy (admin/local accounts) keeps today's behavior."""
    engine = _StubEngine()
    client = make_client(allowed_surfaces=None, engine=engine)

    with client.websocket_connect("/ws/books") as ws:
        ws.send_json({"type": "subscribe", "book_id": BOOK_ID})
        assert ws.receive_json()["type"] == "subscribed"


def test_http_books_path_and_ws_gate_share_the_books_surface(make_client, tmp_path) -> None:
    """Same helper, same surface name: HTTP maps /api/books -> books, WS asserts it."""
    from mytutoros.api.routers.auth import _learning_surface_for_path
    from mytutoros.multi_user.context import reset_current_user, set_current_user

    assert _learning_surface_for_path("/api/books", "POST") == "books"
    assert _learning_surface_for_path("/api/books", "GET") == "books"

    engine = _StubEngine()
    make_client(allowed_surfaces=["chat", "reading"], engine=engine)
    token = set_current_user(_learner(tmp_path))
    try:
        with pytest.raises(PermissionError):
            learning_access.assert_learning_surface("books")
        assert learning_access.learning_surface_allowed("books") is False
    finally:
        reset_current_user(token)
