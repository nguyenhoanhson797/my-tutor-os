"""Sign-up answers the same way for a new and for an already registered address."""

import uuid

from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"


class RecordingMail:
    def __init__(self):
        self.sent = []

    def send(self, address, purpose, token):
        self.sent.append((address, purpose, token))


@pytest.fixture
def app_and_mail(pg_factory, tmp_path):
    with pg_factory() as session:
        for model in (CourseDraft, CourseRelease, ReleaseAnswer):
            model.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    mail = RecordingMail()
    settings = PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger))
    return create_app(settings, session_factory=pg_factory, email_adapter=mail), mail


def _signup(client, headers, email):
    return client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Sign Up",
            "age_confirmed": True,
        },
        headers=headers,
    )


def test_new_and_existing_addresses_get_the_same_response(app_and_mail):
    app, mail = app_and_mail
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(app) as client:
        headers = {
            **ORIGIN,
            "X-CSRF-Token": client.get("/api/v1/auth/session").json()["csrf_token"],
        }
        new = _signup(client, headers, email)
        assert new.status_code == 201, new.text
        headers["X-CSRF-Token"] = new.json()["csrf_token"]
        existing = _signup(client, headers, email)
    assert existing.status_code == new.status_code == 201
    assert set(existing.json()) == set(new.json()) == {"status", "csrf_token"}
    assert existing.json()["status"] == new.json()["status"] == "check_email"


def test_existing_address_gets_a_notice_and_no_second_verification_mail(app_and_mail):
    app, mail = app_and_mail
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(app) as client:
        headers = {
            **ORIGIN,
            "X-CSRF-Token": client.get("/api/v1/auth/session").json()["csrf_token"],
        }
        new = _signup(client, headers, email)
        headers["X-CSRF-Token"] = new.json()["csrf_token"]
        _signup(client, headers, email)
    assert [(address, purpose) for address, purpose, _ in mail.sent] == [
        (email, "verification"),
        (email, "already_registered"),
    ]
    assert mail.sent[1][2] is None


def test_session_after_sign_up_is_identical_for_new_and_existing_addresses(app_and_mail):
    app, _ = app_and_mail
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(app) as client:
        headers = {
            **ORIGIN,
            "X-CSRF-Token": client.get("/api/v1/auth/session").json()["csrf_token"],
        }
        new = _signup(client, headers, email)
        new_view = client.get("/api/v1/auth/session").json()
        headers["X-CSRF-Token"] = new.json()["csrf_token"]
        _signup(client, headers, email)
        existing_view = client.get("/api/v1/auth/session").json()
    assert new_view["user"] is None and existing_view["user"] is None
    assert new_view["memberships"] == existing_view["memberships"] == []
    assert new_view["tenant"] is None and existing_view["tenant"] is None


def test_new_account_signs_in_after_sign_up(app_and_mail):
    app, _ = app_and_mail
    email = f"{uuid.uuid4().hex}@example.test"
    with TestClient(app) as client:
        headers = {
            **ORIGIN,
            "X-CSRF-Token": client.get("/api/v1/auth/session").json()["csrf_token"],
        }
        _signup(client, headers, email)
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        signed_in = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": PASSWORD},
            headers={**ORIGIN, "X-CSRF-Token": csrf},
        )
    assert signed_in.status_code == 200, signed_in.text
    assert signed_in.json()["user"]["email"] == email
