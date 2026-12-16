"""GET /ui/bootstrap — one read answering the session and, signed in, the shell context.

The product shell used to gate on two serial reads: /auth/session, then
/ui/context once a session existed. Bootstrap keeps both answers in one
request without changing either contract: the session half is exactly the
/auth/session view (anonymous visitors included, cookie issued the same way),
and the context half is exactly the /ui/context payload, or null when the
visitor is signed out or the context cannot be compiled — the client then
falls back to the standalone context read and its fail-closed card, as before.
"""

from fastapi.testclient import TestClient

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.ui import service as ui_service

CONTEXT_KEYS = {
    "schema_version",
    "as_of",
    "etag",
    "ttl_seconds",
    "actor",
    "tenant",
    "memberships",
    "capabilities",
    "modes",
    "labels",
    "unsupported",
}


def _get(client):
    return client.get("/api/v1/ui/bootstrap")


def test_anonymous_bootstrap_answers_session_without_context(learner_http):
    with TestClient(learner_http.app()) as client:
        response = _get(client)
        assert response.status_code == 200, response.text
        body = response.json()
        # The anonymous cookie the sign-in page needs is issued exactly as
        # /auth/session issues it, and no context is compiled for a visitor.
        assert "mt_session=" in response.headers["set-cookie"]
        assert response.headers["Cache-Control"] == "no-store"
    assert set(body) == {"session", "context"}
    assert body["context"] is None
    assert body["session"]["user"] is None
    assert body["session"]["tenant"] is None
    assert body["session"]["csrf_token"]


def test_signed_in_bootstrap_matches_the_two_serial_reads(learner_http):
    with TestClient(learner_http.app()) as client:
        learner_http.account(client, learner_http.email())
        # A plain cookie read: like /auth/session, bootstrap needs no CSRF
        # header, because on a first visit there is no token to present yet.
        boot = _get(client)
        assert boot.status_code == 200, boot.text
        body = boot.json()
        session_view = client.get("/api/v1/auth/session").json()
        context = client.get("/api/v1/ui/context")
    assert body["session"] == session_view
    assert set(body["context"]) == CONTEXT_KEYS
    assert body["context"]["tenant"]["id"] == session_view["tenant"]["id"]
    assert body["context"]["capabilities"] == context.json()["capabilities"]
    # The context half carries the same ETag the standalone read revalidates with.
    assert boot.headers["ETag"] == context.headers["ETag"]
    assert body["context"]["etag"].strip('"') == boot.headers["ETag"].strip('"')


def test_bootstrap_omits_context_when_it_cannot_compile(learner_http, monkeypatch):
    def broken_compile(*_args):
        raise PlatformError("not_found")

    monkeypatch.setattr(ui_service, "compile_context", broken_compile)
    with TestClient(learner_http.app()) as client:
        learner_http.account(client, learner_http.email())
        body = _get(client).json()
    # The session half is still answered; the shell's standalone context read
    # owns the failure from here, so its fail-closed card is unchanged.
    assert body["session"]["user"] is not None
    assert body["context"] is None


def test_bootstrap_reuses_the_session_tenant_when_header_is_stale(learner_http):
    with TestClient(learner_http.app()) as client:
        learner_http.account(client, learner_http.email())
        response = client.get(
            "/api/v1/ui/bootstrap",
            headers={"X-Tenant-ID": "00000000-0000-0000-0000-000000000000"},
        )
    # The session half follows /auth/session, which refuses an unknown tenant
    # header outright — bootstrap must not guess a different workspace.
    assert response.status_code == 404
