import asyncio
import logging
from urllib.parse import parse_qs
import uuid

from fastapi.testclient import TestClient
import httpx
import pytest

from mytutoros.platform import challenge
from mytutoros.platform.app import create_app
from mytutoros.platform.config import ConfigError, PlatformSettings

pytestmark = pytest.mark.integration

PASSWORD = "a valid long password"
SECRET = "test-turnstile-secret"


def _settings(tmp_path, **overrides):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    values = dict(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        signup_challenge="turnstile",
        turnstile_secret_key=SECRET,
    )
    values.update(overrides)
    return PlatformSettings(**values)


def _siteverify(success, captured=None):
    def handler(request):
        if captured is not None:
            captured.append(parse_qs(request.content.decode()))
        return httpx.Response(200, json={"success": success})

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def test_verify_turnstile_accepts_success_and_posts_secret_token_and_ip(tmp_path):
    captured = []
    settings = _settings(tmp_path)
    passed = asyncio.run(
        challenge.verify_turnstile(
            "token-1", "203.0.113.7", settings, client=_siteverify(True, captured)
        )
    )
    assert passed is True
    form = captured[0]
    assert form["secret"] == [SECRET]
    assert form["response"] == ["token-1"]
    assert form["remoteip"] == ["203.0.113.7"]


def test_verify_turnstile_rejects_failure(tmp_path):
    passed = asyncio.run(
        challenge.verify_turnstile(
            "bad", "203.0.113.7", _settings(tmp_path), client=_siteverify(False)
        )
    )
    assert passed is False


def test_verify_turnstile_fails_closed_when_provider_is_unreachable(tmp_path):
    def handler(request):
        raise httpx.ConnectError("unreachable")

    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    passed = asyncio.run(
        challenge.verify_turnstile("token", "203.0.113.7", _settings(tmp_path), client=client)
    )
    assert passed is False


def test_verify_turnstile_rejects_missing_token_without_calling_provider(tmp_path):
    calls = []
    client = _siteverify(True, captured=calls)
    assert (
        asyncio.run(
            challenge.verify_turnstile("", "203.0.113.7", _settings(tmp_path), client=client)
        )
        is False
    )
    assert calls == []


def test_turnstile_without_secret_fails_at_app_creation(pg_factory, tmp_path):
    settings = _settings(tmp_path, turnstile_secret_key=None)
    with pytest.raises(ConfigError):
        create_app(settings, session_factory=pg_factory)


def test_unknown_challenge_mode_fails_at_app_creation(pg_factory, tmp_path):
    settings = _settings(tmp_path, signup_challenge="maybe")
    with pytest.raises(ConfigError):
        create_app(settings, session_factory=pg_factory)


def _signup_payload():
    return {
        "email": f"{uuid.uuid4().hex}@example.test",
        "password": PASSWORD,
        "display_name": "Tester",
        "age_confirmed": True,
    }


def _csrf_headers(client):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    return {"Origin": "http://localhost:3000", "X-CSRF-Token": csrf}


def test_signup_is_refused_when_challenge_fails(pg_factory, tmp_path, monkeypatch):
    async def fail(token, remote_ip, settings, client=None):
        return False

    monkeypatch.setattr(challenge, "verify_turnstile", fail)
    with TestClient(create_app(_settings(tmp_path), session_factory=pg_factory)) as client:
        payload = {**_signup_payload(), "challenge_token": "bad"}
        response = client.post("/api/v1/auth/signup", json=payload, headers=_csrf_headers(client))
        assert response.status_code == 403
        assert response.json()["code"] == "challenge_failed"


def test_signup_proceeds_when_challenge_passes(pg_factory, tmp_path, monkeypatch):
    async def passing(token, remote_ip, settings, client=None):
        return token == "good"

    monkeypatch.setattr(challenge, "verify_turnstile", passing)
    with TestClient(create_app(_settings(tmp_path), session_factory=pg_factory)) as client:
        payload = {**_signup_payload(), "challenge_token": "good"}
        response = client.post("/api/v1/auth/signup", json=payload, headers=_csrf_headers(client))
        assert response.status_code == 201, response.text


# --- PLATFORM_TURNSTILE_VERIFY_SIGNUP: the independent server-side sign-up check --------
#
# The arms below stub the Cloudflare call at the HTTP client seam, so no real secret or
# network call is involved. Names: flag-off-no-call, flag-on-missing-token,
# flag-on-bad-token, flag-on-valid-token.


def _stub_cloudflare(monkeypatch, *, success=True, captured=None, error=None):
    def handler(request):
        if captured is not None:
            captured.append(parse_qs(request.content.decode()))
        if error is not None:
            raise error
        return httpx.Response(200, json={"success": success})

    def factory():
        return httpx.AsyncClient(transport=httpx.MockTransport(handler))

    monkeypatch.setattr(challenge, "_http_client", factory)


def test_verify_signup_flag_is_off_by_default_and_reads_true(monkeypatch):
    monkeypatch.delenv("PLATFORM_TURNSTILE_VERIFY_SIGNUP", raising=False)
    assert PlatformSettings().turnstile_verify_signup is False
    monkeypatch.setenv("PLATFORM_TURNSTILE_VERIFY_SIGNUP", "true")
    assert PlatformSettings().turnstile_verify_signup is True


def test_verify_signup_token_names_missing_token_without_calling_provider(tmp_path):
    calls = []
    _stub = _siteverify(True, captured=calls)
    outcome = asyncio.run(
        challenge.verify_signup_token("", "203.0.113.7", _settings(tmp_path), client=_stub)
    )
    assert outcome == challenge.MISSING_TOKEN
    assert calls == []


def test_verify_signup_flag_without_secret_fails_at_app_creation(pg_factory, tmp_path):
    settings = _settings(
        tmp_path,
        signup_challenge="off",
        turnstile_verify_signup=True,
        turnstile_secret_key=None,
    )
    with pytest.raises(ConfigError):
        create_app(settings, session_factory=pg_factory)


def test_signup_with_flag_off_makes_no_cloudflare_call(pg_factory, tmp_path, monkeypatch):
    calls = []
    _stub_cloudflare(monkeypatch, captured=calls)
    settings = _settings(tmp_path, signup_challenge="off")
    with TestClient(create_app(settings, session_factory=pg_factory)) as client:
        response = client.post(
            "/api/v1/auth/signup", json=_signup_payload(), headers=_csrf_headers(client)
        )
    assert response.status_code == 201, response.text
    assert calls == []


def test_signup_with_flag_on_and_missing_token_is_refused(pg_factory, tmp_path, monkeypatch):
    calls = []
    _stub_cloudflare(monkeypatch, captured=calls)
    settings = _settings(tmp_path, signup_challenge="off", turnstile_verify_signup=True)
    with TestClient(create_app(settings, session_factory=pg_factory)) as client:
        response = client.post(
            "/api/v1/auth/signup", json=_signup_payload(), headers=_csrf_headers(client)
        )
    assert response.status_code == 403
    assert response.json()["code"] == "challenge_failed"
    assert calls == []


def test_signup_with_flag_on_and_bad_token_is_refused(pg_factory, tmp_path, monkeypatch):
    calls = []
    _stub_cloudflare(monkeypatch, success=False, captured=calls)
    settings = _settings(tmp_path, signup_challenge="off", turnstile_verify_signup=True)
    with TestClient(create_app(settings, session_factory=pg_factory)) as client:
        payload = {**_signup_payload(), "challenge_token": "bad-token"}
        response = client.post("/api/v1/auth/signup", json=payload, headers=_csrf_headers(client))
    assert response.status_code == 403
    assert response.json()["code"] == "challenge_failed"
    assert calls[0]["response"] == ["bad-token"]


def test_signup_with_flag_on_and_valid_token_is_accepted(pg_factory, tmp_path, monkeypatch):
    calls = []
    _stub_cloudflare(monkeypatch, captured=calls)
    settings = _settings(tmp_path, signup_challenge="off", turnstile_verify_signup=True)
    with TestClient(create_app(settings, session_factory=pg_factory)) as client:
        payload = {**_signup_payload(), "challenge_token": "good-token"}
        response = client.post("/api/v1/auth/signup", json=payload, headers=_csrf_headers(client))
    assert response.status_code == 201, response.text
    assert calls[0]["response"] == ["good-token"]
    assert calls[0]["secret"] == [SECRET]


def test_signup_with_flag_on_and_cloudflare_unreachable_is_refused_and_logged(
    pg_factory, tmp_path, monkeypatch, caplog
):
    _stub_cloudflare(monkeypatch, error=httpx.ConnectError("unreachable"))
    settings = _settings(tmp_path, signup_challenge="off", turnstile_verify_signup=True)
    with caplog.at_level(logging.WARNING, logger="mytutoros.platform.challenge"):
        with TestClient(create_app(settings, session_factory=pg_factory)) as client:
            payload = {**_signup_payload(), "challenge_token": "secret-token"}
            response = client.post(
                "/api/v1/auth/signup", json=payload, headers=_csrf_headers(client)
            )
    assert response.status_code == 503
    assert response.json()["code"] == "service_unavailable"
    assert "ConnectError" in caplog.text
    assert "secret-token" not in caplog.text
    assert SECRET not in caplog.text
