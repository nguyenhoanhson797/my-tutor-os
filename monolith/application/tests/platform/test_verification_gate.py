import logging
import os
import uuid

from fastapi.testclient import TestClient
import httpx
import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.identity.email import LocalMailSink, identity_message

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"
PUBLIC_URL = "https://app.example.test"
MAILPIT_SMTP_PORT = int(os.environ.get("MAILPIT_SMTP_PORT", "51025"))
MAILPIT_API = os.environ.get("MAILPIT_API_URL", "http://127.0.0.1:58025")


def _mailpit_running():
    try:
        return httpx.get(MAILPIT_API + "/api/v1/info", timeout=10).status_code == 200
    except httpx.HTTPError:
        return False


class RecordingMail:
    def __init__(self):
        self.tokens = {}
        self.messages = {}

    def send(self, address, purpose, token):
        self.tokens[(address, purpose)] = token
        self.messages[(address, purpose)] = identity_message(purpose, token, PUBLIC_URL)


def _client(pg_factory, tmp_path, mail, public_base_url=PUBLIC_URL):
    with pg_factory() as session:
        for model in (CourseDraft, CourseRelease, ReleaseAnswer):
            model.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            public_base_url=public_base_url,
        ),
        session_factory=pg_factory,
        email_adapter=mail,
    )
    return TestClient(app)


def _signed_up(client):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    headers = {**ORIGIN, "X-CSRF-Token": csrf}
    email = f"{uuid.uuid4().hex}@example.test"
    created = client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Tester",
            "age_confirmed": True,
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    headers["X-CSRF-Token"] = created.json()["csrf_token"]
    signed_in = client.post(
        "/api/v1/auth/login", json={"email": email, "password": PASSWORD}, headers=headers
    )
    assert signed_in.status_code == 200, signed_in.text
    headers["X-CSRF-Token"] = signed_in.json()["csrf_token"]
    return email, headers


def test_unverified_account_can_create_private_draft_but_not_publish(pg_factory, tmp_path):
    with _client(pg_factory, tmp_path, RecordingMail()) as client:
        _, headers = _signed_up(client)
        created = client.post("/api/v1/courses", json={"title": "Algebra"}, headers=headers)
        assert created.status_code == 201, created.text
        course_id = created.json()["id"]
        published = client.post(
            f"/api/v1/courses/{course_id}/publish", headers={**headers, "If-Match": '"1"'}
        )
        assert published.status_code == 403
        assert published.json()["code"] == "email_not_verified"


class CountingMail:
    def __init__(self):
        self.sent = []
        self.messages = []

    def send(self, address, purpose, token):
        self.sent.append((address, purpose, token))
        self.messages.append(identity_message(purpose, token, PUBLIC_URL))


def test_signup_sends_one_verification_email_and_logs_no_token(pg_factory, tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    mail = CountingMail()
    with _client(pg_factory, tmp_path, mail) as client:
        email, headers = _signed_up(client)
    assert [(address, purpose) for address, purpose, _ in mail.sent] == [(email, "verification")]
    assert mail.sent[0][2] not in caplog.text


def test_signup_mail_carries_the_absolute_verification_link_for_the_configured_base(
    pg_factory, tmp_path
):
    mail = CountingMail()
    with _client(pg_factory, tmp_path, mail) as client:
        _signed_up(client)
    _, body = mail.messages[0]
    token = mail.sent[0][2]
    # The exact link the web page reads: public base, verify path, encoded token. No bare token.
    assert f"https://app.example.test/verify-email?token={token}" in body
    assert body.endswith(f"?token={token}")


def test_verification_request_works_after_sign_in_and_is_limited(pg_factory, tmp_path):
    mail = CountingMail()
    with _client(pg_factory, tmp_path, mail) as client:
        _, headers = _signed_up(client)
        statuses = [
            client.post("/api/v1/auth/verification/request", headers=headers).status_code
            for _ in range(4)
        ]
    assert statuses == [202, 202, 202, 429]


@pytest.mark.skipif(
    os.environ.get("MAILPIT_REQUIRED") != "1" and not _mailpit_running(),
    reason="Mailpit is not running on the test ports",
)
def test_mailpit_receives_one_verification_email_with_no_logged_token(pg_factory, tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    email = f"{uuid.uuid4().hex}@example.test"
    sink = LocalMailSink(port=MAILPIT_SMTP_PORT, public_base_url="https://app.example.test")
    with _client(pg_factory, tmp_path, sink) as client:
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        created = client.post(
            "/api/v1/auth/signup",
            json={
                "email": email,
                "password": PASSWORD,
                "display_name": "Mailpit",
                "age_confirmed": True,
            },
            headers=headers,
        )
        assert created.status_code == 201, created.text
    with httpx.Client(base_url=MAILPIT_API, timeout=10) as api:
        messages = api.get("/api/v1/search", params={"query": f"to:{email}"}).json()["messages"]
        try:
            assert len(messages) == 1, messages
            body = api.get(f"/api/v1/message/{messages[0]['ID']}").json()["Text"]
        finally:
            for message in messages:
                api.request("DELETE", "/api/v1/messages", json={"IDs": [message["ID"]]})
    # The last line is the whole link; the token is inside it and nowhere in the log.
    link = body.strip().splitlines()[-1]
    assert link.startswith("https://app.example.test/verify-email?token=")
    token = link.split("token=", 1)[1]
    assert token and token not in caplog.text


def test_recovery_mail_names_the_sign_in_page_the_reset_form_lives_on(pg_factory, tmp_path):
    mail = CountingMail()
    with _client(pg_factory, tmp_path, mail) as client:
        email, _ = _signed_up(client)
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        requested = client.post(
            "/api/v1/auth/recovery/request",
            json={"email": email},
            headers={**ORIGIN, "X-CSRF-Token": csrf},
        )
        assert requested.status_code == 202, requested.text
    purpose = mail.sent[-1][1]
    assert purpose == "recovery"
    _, body = mail.messages[-1]
    assert "https://app.example.test/signin" in body
    assert body.rstrip().endswith(mail.sent[-1][2])


def test_unverified_account_cannot_accept_an_invite(pg_factory, tmp_path):
    with _client(pg_factory, tmp_path, RecordingMail()) as client:
        _, headers = _signed_up(client)
        response = client.post("/api/v1/invites/not-a-real-token/accept", headers=headers)
        assert response.status_code == 403
        assert response.json()["code"] == "email_not_verified"


def _assert_unverified_refused(client, method, path, body, headers):
    response = client.request(method, path, json=body, headers=headers)
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "email_not_verified"


def test_unverified_account_cannot_redeem_an_unlisted_link(pg_factory, tmp_path):
    with _client(pg_factory, tmp_path, RecordingMail()) as client:
        _, headers = _signed_up(client)
        _assert_unverified_refused(
            client, "POST", "/api/v1/sharing/redeem", {"token": "not-a-real-token"}, headers
        )


def test_unverified_account_cannot_create_an_organization(pg_factory, tmp_path):
    with _client(pg_factory, tmp_path, RecordingMail()) as client:
        _, headers = _signed_up(client)
        _assert_unverified_refused(
            client, "POST", "/api/v1/organizations", {"name": "School"}, headers
        )


def test_unverified_account_cannot_invite_to_an_organization(pg_factory, tmp_path):
    with _client(pg_factory, tmp_path, RecordingMail()) as client:
        _, headers = _signed_up(client)
        _assert_unverified_refused(
            client,
            "POST",
            "/api/v1/organizations/invitations",
            {"email": "teacher@example.test", "role": "learner"},
            headers,
        )


def test_unverified_account_cannot_start_an_agent_task(pg_factory, tmp_path):
    with _client(pg_factory, tmp_path, RecordingMail()) as client:
        _, headers = _signed_up(client)
        _assert_unverified_refused(client, "POST", "/api/v1/agent/tasks", {}, headers)


def test_unverified_account_cannot_upload_asset(pg_factory, tmp_path):
    with _client(pg_factory, tmp_path, RecordingMail()) as client:
        _, headers = _signed_up(client)
        response = client.post(
            "/api/v1/assets",
            content=b"%PDF-1.4 test",
            headers={**headers, "Content-Type": "application/pdf", "X-Filename": "notes.pdf"},
        )
        assert response.status_code == 403
        assert response.json()["code"] == "email_not_verified"


def test_verified_account_can_create_course(pg_factory, tmp_path):
    mail = RecordingMail()
    with _client(pg_factory, tmp_path, mail) as client:
        email, headers = _signed_up(client)
        assert client.post("/api/v1/auth/verification/request", headers=headers).status_code == 202
        token = mail.tokens[(email, "verification")]
        confirmed = client.post(
            "/api/v1/auth/verification/confirm", json={"token": token}, headers=headers
        )
        assert confirmed.status_code == 200, confirmed.text
        created = client.post("/api/v1/courses", json={"title": "Algebra"}, headers=headers)
        assert created.status_code == 201, created.text
