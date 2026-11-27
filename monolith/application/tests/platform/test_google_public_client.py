"""The token exchange for a public (Desktop app) Google client.

A Desktop-app client is a public client: PKCE is the proof, and Google does not issue it a
secret. Sending a `client_secret` that was never issued makes the exchange fail, so the field
must be absent when the settings carry none. A web client keeps sending its secret.
"""

from types import SimpleNamespace

from mytutoros.platform.identity import google

DISCOVERY = {"token_endpoint": "https://oauth2.googleapis.com/token"}
REDIRECT = "http://127.0.0.1:47010/api/v1/auth/google/callback"


class _Response:
    status_code = 200

    def json(self):
        return {"id_token": "token"}


def _settings(secret):
    return SimpleNamespace(google_client_id="client-id", google_client_secret=secret)


def _capture(monkeypatch):
    seen = {}

    def post(url, data=None, timeout=None):
        seen["url"], seen["data"] = url, data
        return _Response()

    monkeypatch.setattr(google, "httpx", SimpleNamespace(post=post))
    return seen


def test_public_client_exchange_sends_no_client_secret(monkeypatch):
    seen = _capture(monkeypatch)
    google.exchange_code(DISCOVERY, _settings(None), "code", "verifier", REDIRECT)
    assert seen["url"] == DISCOVERY["token_endpoint"]
    assert "client_secret" not in seen["data"]
    assert seen["data"] == {
        "code": "code",
        "client_id": "client-id",
        "code_verifier": "verifier",
        "grant_type": "authorization_code",
        "redirect_uri": REDIRECT,
    }


def test_confidential_client_exchange_keeps_sending_its_secret(monkeypatch):
    seen = _capture(monkeypatch)
    google.exchange_code(DISCOVERY, _settings("server-secret"), "code", "verifier", REDIRECT)
    assert seen["data"]["client_secret"] == "server-secret"
