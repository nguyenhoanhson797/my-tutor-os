import time
from urllib.parse import parse_qs, urlparse
import uuid

from authlib.jose import JsonWebKey, jwt
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.identity import google
from mytutoros.platform.identity.models import ExternalIdentity, User

pytestmark = pytest.mark.integration

CLIENT_ID = "test-client-id.apps.googleusercontent.com"
SIGNING_KEY = "test-signing-key-" + "x" * 40
PASSWORD = "a valid long password"
DISCOVERY = {
    "issuer": "https://accounts.google.com",
    "authorization_endpoint": "https://accounts.google.com/o/oauth2/v2/auth",
    "token_endpoint": "https://oauth2.googleapis.com/token",
    "jwks_uri": "https://www.googleapis.com/oauth2/v3/certs",
}


class RecordingMail:
    def __init__(self):
        self.tokens = {}

    def send(self, address, purpose, token):
        self.tokens[(address, purpose)] = token


def _app(
    pg_factory,
    tmp_path,
    *,
    google_enabled=True,
    mail=None,
    client_secret="test-google-secret",
    public_base_url="http://localhost:3000",
):
    with pg_factory() as session:
        ExternalIdentity.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    settings = PlatformSettings(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        google_client_id=CLIENT_ID if google_enabled else None,
        google_client_secret=client_secret if google_enabled else None,
        signing_key=SIGNING_KEY,
        public_base_url=public_base_url,
    )
    return create_app(settings, session_factory=pg_factory, email_adapter=mail)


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


def _id_token(key, nonce, email, *, sub="google-sub-1", verified=True, aud=CLIENT_ID):
    now = int(time.time())
    payload = {
        "iss": "https://accounts.google.com",
        "aud": aud,
        "sub": sub,
        "email": email,
        "email_verified": verified,
        "nonce": nonce,
        "name": "Google Tester",
        "iat": now,
        "exp": now + 300,
    }
    return jwt.encode({"alg": "RS256", "kid": "test-kid"}, payload, key).decode()


def _start(client, consent=False):
    response = client.get(
        "/api/v1/auth/google/start",
        params={"consent": 1} if consent else None,
        follow_redirects=False,
    )
    assert response.status_code == 302, response.text
    query = parse_qs(urlparse(response.headers["location"]).query)
    return query["state"][0], query["nonce"][0]


def _callback(client, state, fake_google, *, nonce, email, key=None, **claims):
    fake_google["id_token"] = _id_token(key or fake_google["signer"], nonce, email, **claims)
    return client.get(
        "/api/v1/auth/google/callback",
        params={"code": "authorization-code", "state": state},
        follow_redirects=False,
    )


def _signup(client, email):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    headers = {"Origin": "http://localhost:3000", "X-CSRF-Token": csrf}
    created = client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Password",
            "age_confirmed": True,
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    signed_in = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**headers, "X-CSRF-Token": created.json()["csrf_token"]},
    )
    assert signed_in.status_code == 200, signed_in.text
    return signed_in.json()["user"]["id"]


def test_start_redirects_to_google_with_pkce_state_and_nonce(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path)) as client:
        response = client.get("/api/v1/auth/google/start", follow_redirects=False)
        assert response.status_code == 302
        target = urlparse(response.headers["location"])
        query = parse_qs(target.query)
        assert target.netloc == "accounts.google.com"
        assert query["client_id"] == [CLIENT_ID]
        assert query["code_challenge_method"] == ["S256"]
        assert query["state"][0] and query["nonce"][0] and query["code_challenge"][0]
        cookie = response.headers["set-cookie"]
        assert "mt_google=" in cookie and "HttpOnly" in cookie and "SameSite=lax" in cookie


def test_start_is_unavailable_when_google_is_not_configured(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path, google_enabled=False)) as client:
        response = client.get("/api/v1/auth/google/start", follow_redirects=False)
        assert response.status_code == 503
        assert response.json()["code"] == "service_unavailable"


def test_desktop_public_client_needs_no_secret(pg_factory, tmp_path, fake_google):
    """The installed app uses a Desktop-app client: PKCE only, no client secret anywhere."""
    email = f"{uuid.uuid4().hex}@example.test"
    app = _app(pg_factory, tmp_path, client_secret=None)
    with TestClient(app) as client:
        state, nonce = _start(client, consent=True)
        done = _callback(client, state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302
        assert client.get("/api/v1/auth/session").json()["user"]["email"] == email


def test_start_uses_the_loopback_callback_uri_the_desktop_serves(pg_factory, tmp_path):
    app = _app(pg_factory, tmp_path, client_secret=None, public_base_url="http://127.0.0.1:47010")
    with TestClient(app) as client:
        response = client.get("/api/v1/auth/google/start", follow_redirects=False)
        assert response.status_code == 302
        query = parse_qs(urlparse(response.headers["location"]).query)
        assert query["redirect_uri"] == ["http://127.0.0.1:47010/api/v1/auth/google/callback"]
        assert query["scope"] == ["openid email profile"]


def test_new_google_account_is_created_verified_and_signed_in(pg_factory, tmp_path, fake_google):
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(_app(pg_factory, tmp_path)) as client:
        state, nonce = _start(client, consent=True)
        done = _callback(client, state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302
        assert done.headers["location"] == "http://localhost:3000/"
        user = client.get("/api/v1/auth/session").json()["user"]
        assert user["email"] == email
        assert user["email_verified"] is True


def test_google_sign_in_refuses_link_to_unverified_password_account(
    pg_factory, tmp_path, fake_google
):
    email = f"{uuid.uuid4().hex}@example.test"
    app = _app(pg_factory, tmp_path)
    with TestClient(app) as password_client, TestClient(app) as google_client:
        _signup(password_client, email)
        state, nonce = _start(google_client)
        denied = _callback(google_client, state, fake_google, nonce=nonce, email=email)
        assert denied.status_code == 409
        assert denied.json()["code"] == "account_link_required"
        assert google_client.get("/api/v1/auth/session").json()["user"] is None


def test_google_sign_in_links_verified_password_account(pg_factory, tmp_path, fake_google):
    email = f"{uuid.uuid4().hex}@example.test"
    mail = RecordingMail()
    app = _app(pg_factory, tmp_path, mail=mail)
    with TestClient(app) as password_client, TestClient(app) as google_client:
        user_id = _signup(password_client, email)
        csrf = password_client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {"Origin": "http://localhost:3000", "X-CSRF-Token": csrf}
        assert (
            password_client.post("/api/v1/auth/verification/request", headers=headers).status_code
            == 202
        )
        token = mail.tokens[(email, "verification")]
        assert (
            password_client.post(
                "/api/v1/auth/verification/confirm", json={"token": token}, headers=headers
            ).status_code
            == 200
        )
        # K9: an unauthenticated callback must not bind by email match alone.
        # (A fresh client succeeding here was the previously asserted
        # behaviour — that assertion encoded the #62 exploit path.)
        state, nonce = _start(google_client)
        denied = _callback(google_client, state, fake_google, nonce=nonce, email=email)
        assert denied.status_code == 409
        assert denied.json()["code"] == "account_link_required"
        assert google_client.get("/api/v1/auth/session").json()["user"] is None
        # Step-up: the account's own authenticated session links successfully.
        state, nonce = _start(password_client)
        done = _callback(password_client, state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302
        linked = password_client.get("/api/v1/auth/session").json()["user"]
        assert linked["id"] == user_id
        assert linked["email"] == email


def test_google_link_refused_when_signed_in_as_another_user(pg_factory, tmp_path, fake_google):
    email = f"{uuid.uuid4().hex}@example.test"
    other_email = f"{uuid.uuid4().hex}@example.test"
    mail = RecordingMail()
    app = _app(pg_factory, tmp_path, mail=mail)
    with TestClient(app) as password_client, TestClient(app) as other_client:
        _signup(password_client, email)
        csrf = password_client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {"Origin": "http://localhost:3000", "X-CSRF-Token": csrf}
        assert (
            password_client.post("/api/v1/auth/verification/request", headers=headers).status_code
            == 202
        )
        token = mail.tokens[(email, "verification")]
        assert (
            password_client.post(
                "/api/v1/auth/verification/confirm", json={"token": token}, headers=headers
            ).status_code
            == 200
        )
        _signup(other_client, other_email)
        state, nonce = _start(other_client)
        denied = _callback(other_client, state, fake_google, nonce=nonce, email=email)
        assert denied.status_code == 409
        assert denied.json()["code"] == "account_link_required"
        assert other_client.get("/api/v1/auth/session").json()["user"]["email"] == other_email


def test_returning_google_identity_signs_into_the_same_account(pg_factory, tmp_path, fake_google):
    email = f"{uuid.uuid4().hex}@example.test"
    app = _app(pg_factory, tmp_path)
    with TestClient(app) as client:
        state, nonce = _start(client, consent=True)
        _callback(client, state, fake_google, nonce=nonce, email=email)
        first = client.get("/api/v1/auth/session").json()["user"]["id"]
        state, nonce = _start(client)
        _callback(client, state, fake_google, nonce=nonce, email=email)
        assert client.get("/api/v1/auth/session").json()["user"]["id"] == first


def test_unverified_google_email_is_refused(pg_factory, tmp_path, fake_google):
    with TestClient(_app(pg_factory, tmp_path)) as client:
        state, nonce = _start(client)
        denied = _callback(
            client, state, fake_google, nonce=nonce, email="x@example.test", verified=False
        )
        assert denied.status_code == 403
        assert denied.json()["code"] == "google_email_unverified"
        assert client.get("/api/v1/auth/session").json()["user"] is None


def test_tampered_state_is_rejected(pg_factory, tmp_path, fake_google):
    with TestClient(_app(pg_factory, tmp_path)) as client:
        _, nonce = _start(client)
        denied = _callback(client, "forged-state", fake_google, nonce=nonce, email="x@example.test")
        assert denied.status_code == 400
        assert denied.json()["code"] == "invalid_state"


def test_id_token_signed_by_another_key_is_rejected(pg_factory, tmp_path, fake_google):
    other = JsonWebKey.generate_key("RSA", 2048, is_private=True)
    with TestClient(_app(pg_factory, tmp_path)) as client:
        state, nonce = _start(client)
        denied = _callback(
            client, state, fake_google, nonce=nonce, email="x@example.test", key=other
        )
        assert denied.status_code == 401
        assert denied.json()["code"] == "unauthenticated"


def test_new_google_account_without_consent_redirects_to_signup_and_creates_nothing(
    pg_factory, tmp_path, fake_google
):
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(_app(pg_factory, tmp_path)) as client:
        state, nonce = _start(client)
        done = _callback(client, state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302
        assert done.headers["location"] == (
            "http://localhost:3000/signup?error=age_requirement_not_met"
        )
        cleared = [
            header
            for header in done.headers.get_list("set-cookie")
            if header.startswith("mt_google=")
        ]
        assert cleared and all("Max-Age=0" in header for header in cleared)
        assert client.get("/api/v1/auth/session").json()["user"] is None
    with pg_factory() as session:
        assert session.scalar(select(User).where(User.email == email)) is None


def test_new_google_account_with_consent_records_signup_consents(pg_factory, tmp_path, fake_google):
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(_app(pg_factory, tmp_path)) as client:
        state, nonce = _start(client, consent=True)
        done = _callback(client, state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302
        assert done.headers["location"] == "http://localhost:3000/"
        user = client.get("/api/v1/auth/session").json()["user"]
        assert user["email"] == email
        items = client.get("/api/v1/consent").json()["items"]
        assert items["service"]["granted"] is True
        assert items["age_16_plus"]["granted"] is True


def test_returning_google_identity_signs_in_without_consent(pg_factory, tmp_path, fake_google):
    email = f"{uuid.uuid4().hex}@example.test"
    app = _app(pg_factory, tmp_path)
    with TestClient(app) as client:
        state, nonce = _start(client, consent=True)
        _callback(client, state, fake_google, nonce=nonce, email=email)
        first = client.get("/api/v1/auth/session").json()["user"]["id"]
        state, nonce = _start(client)
        done = _callback(client, state, fake_google, nonce=nonce, email=email)
        assert done.status_code == 302
        assert done.headers["location"] == "http://localhost:3000/"
        assert client.get("/api/v1/auth/session").json()["user"]["id"] == first
