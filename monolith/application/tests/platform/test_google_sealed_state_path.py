"""The Google sealed-state cookie must follow the effective callback path.

Behind a reverse proxy that keeps a path prefix, the browser requests
``/tutor/api/v1/auth/google/callback`` while the FastAPI route is mounted at
``/api/v1/auth/google/callback``. The sealed state is set on the redirect
before that strip happens, so its cookie has to be scoped to the proxied path
the browser will actually request; otherwise the callback arrives without it
and Google sign-in fails closed with ``invalid_state``.

Each arm drives the flow end to end against the effective public base URL:
the redirect URI is read from Google's authorize URL, the Set-Cookie path is
captured, and the callback is replayed through the same cookie jar at the
prefixed path. Only the provider exchange is stubbed, at the same seam the
sibling Google tests use.
"""

import time
from urllib.parse import parse_qs, urlparse
import uuid

from authlib.jose import JsonWebKey, jwt
from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.identity import google
from mytutoros.platform.identity.models import ExternalIdentity
from mytutoros.platform.ratelimit import RateDecision

pytestmark = pytest.mark.integration

CLIENT_ID = "test-client-id.apps.googleusercontent.com"
SIGNING_KEY = "test-signing-key-" + "x" * 40
DISCOVERY = {
    "issuer": "https://accounts.google.com",
    "authorization_endpoint": "https://accounts.google.com/o/oauth2/v2/auth",
    "token_endpoint": "https://oauth2.googleapis.com/token",
    "jwks_uri": "https://www.googleapis.com/oauth2/v3/certs",
}

CALLBACK = "/api/v1/auth/google/callback"


class AllowAll:
    """The flow under test does not exercise rate limiting; keep the store out of it."""

    def hit(self, *_args, **_kwargs):
        return RateDecision(allowed=True)

    def count_failure(self, *_args, **_kwargs):
        return 0

    def lock_remaining(self, *_args, **_kwargs):
        return 0

    def start_lock(self, *_args, **_kwargs):
        pass

    def clear(self, *_args, **_kwargs):
        pass


class StripPrefix:
    """What the reverse proxy does before the request reaches FastAPI."""

    def __init__(self, app, prefix):
        self.app = app
        self.prefix = prefix

    async def __call__(self, scope, receive, send):
        if scope["type"] in {"http", "websocket"}:
            path = scope["path"]
            if path == self.prefix or path.startswith(self.prefix + "/"):
                scope = dict(scope)
                scope["path"] = path[len(self.prefix) :] or "/"
                raw_path = scope.get("raw_path")
                if raw_path is not None:
                    scope["raw_path"] = raw_path[len(self.prefix) :] or b"/"
        await self.app(scope, receive, send)


def _app(pg_factory, tmp_path, public_base_url):
    with pg_factory() as session:
        ExternalIdentity.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    settings = PlatformSettings(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        google_client_id=CLIENT_ID,
        google_client_secret="test-google-secret",
        signing_key=SIGNING_KEY,
        public_base_url=public_base_url,
    )
    return create_app(
        settings,
        session_factory=pg_factory,
        rate_limiter=AllowAll(),
    )


@pytest.fixture
def google_key():
    return JsonWebKey.generate_key("RSA", 2048, is_private=True)


@pytest.fixture
def fake_google(monkeypatch, google_key):
    state = {"id_token": None, "signer": google_key}
    monkeypatch.setattr(google, "fetch_discovery", lambda: DISCOVERY)
    monkeypatch.setattr(
        google,
        "fetch_jwks",
        lambda discovery: {"keys": [google_key.as_dict(is_private=False, kid="test-kid")]},
    )
    monkeypatch.setattr(
        google, "exchange_code", lambda *args, **kwargs: {"id_token": state["id_token"]}
    )
    return state


def _id_token(key, nonce, email):
    now = int(time.time())
    payload = {
        "iss": "https://accounts.google.com",
        "aud": CLIENT_ID,
        "sub": "google-sub-1",
        "email": email,
        "email_verified": True,
        "nonce": nonce,
        "name": "Google Tester",
        "iat": now,
        "exp": now + 300,
    }
    return jwt.encode({"alg": "RS256", "kid": "test-kid"}, payload, key).decode()


def _start(client, prefix=""):
    response = client.get(
        prefix + "/api/v1/auth/google/start",
        params={"consent": 1},
        follow_redirects=False,
    )
    assert response.status_code == 302, response.text
    query = parse_qs(urlparse(response.headers["location"]).query)
    return response, query["state"][0], query["nonce"][0]


def _callback(client, prefix, state, fake_google, *, nonce, email):
    fake_google["id_token"] = _id_token(fake_google["signer"], nonce, email)
    return client.get(
        prefix + CALLBACK,
        params={"code": "authorization-code", "state": state},
        follow_redirects=False,
    )


def _cookie_path(response):
    for header in response.headers.get_list("set-cookie"):
        if header.startswith("mt_google="):
            for part in header.split(";")[1:]:
                name, _, value = part.partition("=")
                if name.strip().lower() == "path":
                    return value.strip()
            raise AssertionError(f"mt_google cookie has no Path: {header!r}")
    raise AssertionError(
        f"response set no mt_google cookie: {response.headers.get_list('set-cookie')}"
    )


def test_prefixed_public_base_url_carries_the_sealed_state_to_the_callback(
    pg_factory, tmp_path, fake_google
):
    prefix = "/tutor"
    base = "https://tutor.example" + prefix
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(StripPrefix(_app(pg_factory, tmp_path, base), prefix)) as client:
        start, state, nonce = _start(client, prefix)
        query = parse_qs(urlparse(start.headers["location"]).query)
        assert query["redirect_uri"] == [base + CALLBACK]

        # The browser stores this cookie under the path the proxy will serve.
        sealed_path = _cookie_path(start)

        # Replay through the jar: on the unfixed code the cookie is scoped to
        # the unprefixed path, so the callback arrives without it and this is
        # a 400 invalid_state instead of the signed-in redirect.
        done = _callback(client, prefix, state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302, (
            f"sealed cookie Path={sealed_path!r}: {done.status_code} {done.text}"
        )
        assert done.headers["location"] == base + "/"
        assert sealed_path == prefix + CALLBACK
        assert _cookie_path(done) == sealed_path, "the callback clears the same path it set"
        assert client.get(prefix + "/api/v1/auth/session").json()["user"]["email"] == email


def test_unprefixed_public_base_url_keeps_the_callback_cookie_path(
    pg_factory, tmp_path, fake_google
):
    base = "https://tutor.example"
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(_app(pg_factory, tmp_path, base)) as client:
        start, state, nonce = _start(client)
        assert _cookie_path(start) == CALLBACK

        done = _callback(client, "", state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302, done.text
        assert done.headers["location"] == base + "/"
        assert _cookie_path(done) == CALLBACK
        assert client.get("/api/v1/auth/session").json()["user"]["email"] == email


def test_loopback_desktop_base_url_keeps_the_same_derived_path(pg_factory, tmp_path, fake_google):
    base = "http://127.0.0.1:47010"
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(_app(pg_factory, tmp_path, base)) as client:
        start, state, nonce = _start(client)
        query = parse_qs(urlparse(start.headers["location"]).query)
        assert query["redirect_uri"] == [base + CALLBACK]
        assert _cookie_path(start) == CALLBACK

        done = _callback(client, "", state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302, done.text
        assert done.headers["location"] == base + "/"
        assert _cookie_path(done) == CALLBACK
        assert client.get("/api/v1/auth/session").json()["user"]["email"] == email
