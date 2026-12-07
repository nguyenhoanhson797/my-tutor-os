from datetime import timedelta
import json
import logging
import os
import smtplib
import uuid

from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy import select, update

from mytutoros.platform.app import create_app
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.database import session_scope
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.consumers.invites import process_pending_invite_emails
from mytutoros.platform.events.models import OutboxEvent
from mytutoros.platform.identity import email as mail_module
from mytutoros.platform.identity.email import SmtpMailSender
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.security import digest
from mytutoros.platform.sharing.invites import issue_accept_token
from mytutoros.platform.sharing.models import CourseGrant, CourseInvite

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"
SETTINGS = PlatformSettings(public_base_url="http://localhost:3000")


class RecordingMail:
    def __init__(self):
        self.tokens = {}

    def send(self, address, purpose, token):
        self.tokens[(address, purpose)] = token


class RecordingSender:
    def __init__(self, failures=0):
        self.messages = []
        self.failures = failures

    def send(self, recipient, subject, body):
        if self.failures:
            self.failures -= 1
            raise smtplib.SMTPServerDisconnected("simulated outage")
        self.messages.append((recipient, subject, body))

    def link_token_for(self, recipient):
        for address, _, body in reversed(self.messages):
            if address == recipient:
                return body.split("/invites/", 1)[1].split()[0]
        raise AssertionError("no invite email for recipient")


@pytest.fixture
def app_and_mail(pg_factory, tmp_path):
    from mytutoros.platform.notifications.models import Notification

    with pg_factory() as session:
        for model in (
            CourseDraft,
            CourseRelease,
            ReleaseAnswer,
            CourseGrant,
            CourseInvite,
            CatalogListing,
            Notification,
        ):
            model.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    mail = RecordingMail()
    settings = PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger))
    return create_app(settings, session_factory=pg_factory, email_adapter=mail), mail


def _verified_account(client, mail, email):
    session_read = client.get("/api/v1/auth/session")
    body = session_read.json()
    if "csrf_token" not in body:
        # A 429/5xx here used to surface as a bare KeyError, which named neither the route nor
        # the response. The body says which limit or outage answered, so the fix is findable.
        raise AssertionError(
            f"GET /api/v1/auth/session answered {session_read.status_code} without a "
            f"csrf_token: {session_read.text[:500]}"
        )
    csrf = body["csrf_token"]
    headers = {**ORIGIN, "X-CSRF-Token": csrf}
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
    assert client.post("/api/v1/auth/verification/request", headers=headers).status_code == 202
    token = mail.tokens[(email, "verification")]
    assert (
        client.post(
            "/api/v1/auth/verification/confirm", json={"token": token}, headers=headers
        ).status_code
        == 200
    )
    return headers


def _course(client, headers):
    body = {
        "title": "Algebra",
        "modules": [
            {
                "id": str(uuid.uuid4()),
                "title": "Start",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid.uuid4()),
                        "title": "Intro",
                        "position": 0,
                        "blocks": [
                            {
                                "id": str(uuid.uuid4()),
                                "type": "quiz.true_false",
                                "schemaVersion": 1,
                                "data": {
                                    "prompt": "Is two plus two four?",
                                    "answer": {"value": True},
                                    "explanation": "Basic arithmetic.",
                                },
                            }
                        ],
                    }
                ],
            }
        ],
    }
    created = client.post("/api/v1/courses", json=body, headers=headers)
    assert created.status_code == 201, created.text
    return created.json()["id"]


def _invite(client, headers, course_id, email):
    sent = client.post(
        f"/api/v1/courses/{course_id}/invites",
        json={"email": email, "actions": ["course.read", "release.read"]},
        headers=headers,
    )
    assert sent.status_code == 202, sent.text
    return sent.json()["id"]


def _pending_invite(client, mail, pg_factory):
    creator_email = f"{uuid.uuid4().hex}@example.test"
    invitee_email = f"{uuid.uuid4().hex}@example.test"
    creator_headers = _verified_account(client, mail, creator_email)
    course_id = _course(client, creator_headers)
    invite_id = _invite(client, creator_headers, course_id, invitee_email)
    return invite_id, invitee_email


def _deliver(pg_factory, sender):
    with session_scope(pg_factory) as session:
        return process_pending_invite_emails(session, SETTINGS, sender)


def test_worker_emails_one_accept_link_to_the_invited_address(app_and_mail, pg_factory):
    app, mail = app_and_mail
    sender = RecordingSender()
    with TestClient(app) as client:
        invite_id, invitee_email = _pending_invite(client, mail, pg_factory)
        assert _deliver(pg_factory, sender) == 1
        assert _deliver(pg_factory, sender) == 0
    assert len(sender.messages) == 1
    recipient, subject, body = sender.messages[0]
    assert recipient == invitee_email
    assert "Algebra" in body and subject
    token = sender.link_token_for(invitee_email)
    assert f"http://localhost:3000/invites/{token}" in body


def test_outbox_payload_and_invite_row_hold_no_plaintext_token(app_and_mail, pg_factory):
    app, mail = app_and_mail
    sender = RecordingSender()
    with TestClient(app) as client:
        invite_id, invitee_email = _pending_invite(client, mail, pg_factory)
        _deliver(pg_factory, sender)
    token = sender.link_token_for(invitee_email)
    with session_scope(pg_factory) as session:
        events = session.scalars(
            select(OutboxEvent).where(OutboxEvent.event_type == "invite.created")
        ).all()
        payloads = [
            event.payload for event in events if event.payload.get("invite_id") == invite_id
        ]
        assert payloads == [{"invite_id": invite_id}]
        assert token not in json.dumps(payloads)
        row = session.get(CourseInvite, uuid.UUID(invite_id))
        stored = [str(getattr(row, column.key)) for column in CourseInvite.__table__.columns]
        assert not any(token in value for value in stored)
        assert row.token_digest == digest(token)


def test_logs_never_contain_the_token(app_and_mail, pg_factory, caplog):
    app, mail = app_and_mail
    sender = RecordingSender()
    caplog.set_level(logging.DEBUG)
    with TestClient(app) as client:
        _pending_invite(client, mail, pg_factory)
        _deliver(pg_factory, sender)
    token = sender.messages[0][2].split("/invites/", 1)[1].split()[0]
    assert token not in caplog.text


def test_resend_mints_a_new_token_and_invalidates_the_old_one(app_and_mail, pg_factory):
    app, mail = app_and_mail
    sender = RecordingSender()
    with TestClient(app) as client:
        invite_id, invitee_email = _pending_invite(client, mail, pg_factory)
        _deliver(pg_factory, sender)
        first = sender.link_token_for(invitee_email)
        with session_scope(pg_factory) as session:
            invite = session.get(CourseInvite, uuid.UUID(invite_id))
            second = issue_accept_token(session, invite)
        assert second != first
        with session_scope(pg_factory) as session:
            invite = session.get(CourseInvite, uuid.UUID(invite_id))
            assert invite.token_digest == digest(second)
        stale = client.post(
            f"/api/v1/invites/{first}/accept", headers=_invitee_headers(client, mail, invitee_email)
        )
        assert stale.status_code == 410


def _invitee_headers(client, mail, email):
    return _verified_account(client, mail, email)


def test_revoked_invite_is_not_emailed(app_and_mail, pg_factory):
    app, mail = app_and_mail
    sender = RecordingSender()
    with TestClient(app) as client:
        invite_id, _ = _pending_invite(client, mail, pg_factory)
        with session_scope(pg_factory) as session:
            session.execute(
                update(CourseInvite)
                .where(CourseInvite.id == uuid.UUID(invite_id))
                .values(revoked_at=utcnow())
            )
        assert _deliver(pg_factory, sender) == 1
    assert sender.messages == []


def test_failed_send_is_retried_and_leaves_no_digest_behind(app_and_mail, pg_factory):
    app, mail = app_and_mail
    sender = RecordingSender(failures=1)
    with TestClient(app) as client:
        invite_id, invitee_email = _pending_invite(client, mail, pg_factory)
        assert _deliver(pg_factory, sender) == 0
        with session_scope(pg_factory) as session:
            assert session.get(CourseInvite, uuid.UUID(invite_id)).token_digest is None
        assert _deliver(pg_factory, sender) == 1
        with session_scope(pg_factory) as session:
            token = sender.link_token_for(invitee_email)
            assert session.get(CourseInvite, uuid.UUID(invite_id)).token_digest == digest(token)


class FakeSMTP:
    instances = []

    def __init__(self, host, port, timeout=None):
        self.host, self.port = host, port
        self.calls = []
        self.messages = []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    supports_starttls = True

    def starttls(self, context=None):
        if not self.supports_starttls:
            raise mail_module.smtplib.SMTPNotSupportedError("STARTTLS not offered")
        self.calls.append("starttls")

    def login(self, username, password):
        self.calls.append(("login", username))

    def send_message(self, message):
        self.calls.append("send")
        self.messages.append(message)


def test_smtp_sender_uses_starttls_and_login_when_credentials_are_set(monkeypatch):
    FakeSMTP.instances.clear()
    monkeypatch.setattr(mail_module.smtplib, "SMTP", FakeSMTP)
    settings = PlatformSettings(
        smtp_host="smtp.example.test",
        smtp_port=587,
        smtp_username="mailer",
        smtp_password="not-a-real-password",
        smtp_from="no-reply@example.test",
    )
    mail_module.SmtpMailSender(settings).send("learner@example.test", "Invite", "Body")
    connection = FakeSMTP.instances[0]
    assert (connection.host, connection.port) == ("smtp.example.test", 587)
    assert connection.calls == ["starttls", ("login", "mailer"), "send"]
    assert connection.messages[0]["To"] == "learner@example.test"
    assert connection.messages[0]["From"] == "no-reply@example.test"


def test_remote_smtp_sender_upgrades_to_starttls_even_without_credentials(monkeypatch):
    FakeSMTP.instances.clear()
    monkeypatch.setattr(mail_module.smtplib, "SMTP", FakeSMTP)
    settings = PlatformSettings(smtp_host="smtp.example.test", smtp_port=25)
    mail_module.SmtpMailSender(settings).send("learner@example.test", "Invite", "Body")
    assert FakeSMTP.instances[0].calls == ["starttls", "send"]


def test_remote_smtp_sender_refuses_when_server_lacks_starttls(monkeypatch):
    FakeSMTP.instances.clear()
    monkeypatch.setattr(mail_module.smtplib, "SMTP", FakeSMTP)
    FakeSMTP.supports_starttls = False
    settings = PlatformSettings(
        smtp_host="smtp.example.test",
        smtp_port=25,
        smtp_username="mailer",
        smtp_password="not-a-real-password",
    )
    try:
        with pytest.raises(PlatformError) as refused:
            mail_module.SmtpMailSender(settings).send("learner@example.test", "Invite", "Body")
    finally:
        FakeSMTP.supports_starttls = True
    assert refused.value.code == "service_unavailable"
    assert FakeSMTP.instances[0].calls == []


def test_loopback_smtp_sink_stays_plaintext(monkeypatch):
    FakeSMTP.instances.clear()
    monkeypatch.setattr(mail_module.smtplib, "SMTP", FakeSMTP)
    settings = PlatformSettings(smtp_host="127.0.0.1", smtp_port=51025)
    mail_module.SmtpMailSender(settings).send("learner@example.test", "Invite", "Body")
    assert FakeSMTP.instances[0].calls == ["send"]


def test_smtp_sender_without_host_refuses_to_send(monkeypatch):
    FakeSMTP.instances.clear()
    monkeypatch.setattr(mail_module.smtplib, "SMTP", FakeSMTP)
    with pytest.raises(PlatformError) as refused:
        mail_module.SmtpMailSender(PlatformSettings(smtp_host=None)).send(
            "a@example.test", "s", "b"
        )
    assert refused.value.code == "service_unavailable"
    assert FakeSMTP.instances == []


MAILPIT_SMTP_PORT = int(os.environ.get("MAILPIT_SMTP_PORT", "51025"))
MAILPIT_API = os.environ.get("MAILPIT_API_URL", "http://127.0.0.1:58025")


def _mailpit_running():
    try:
        return httpx.get(MAILPIT_API + "/api/v1/info", timeout=10).status_code == 200
    except httpx.HTTPError:
        return False


# MAILPIT_REQUIRED=1 turns a missing sink into a failure instead of a silent skip.
@pytest.mark.skipif(
    os.environ.get("MAILPIT_REQUIRED") != "1" and not _mailpit_running(),
    reason="Mailpit is not running on the test ports",
)
def test_mailpit_receives_exactly_one_invite_email_with_a_link_and_no_logged_token(
    app_and_mail, pg_factory, caplog
):
    app, mail = app_and_mail
    caplog.set_level(logging.DEBUG)
    with TestClient(app) as client:
        invite_id, invitee_email = _pending_invite(client, mail, pg_factory)
    smtp_settings = PlatformSettings(
        public_base_url="http://localhost:3000",
        smtp_host="127.0.0.1",
        smtp_port=MAILPIT_SMTP_PORT,
        smtp_from="no-reply@localhost",
    )
    with session_scope(pg_factory) as session:
        assert (
            process_pending_invite_emails(session, smtp_settings, SmtpMailSender(smtp_settings))
            == 1
        )
    with httpx.Client(base_url=MAILPIT_API, timeout=10) as api:
        found = api.get("/api/v1/search", params={"query": f"to:{invitee_email}"}).json()
        messages = found["messages"]
        try:
            assert len(messages) == 1, messages
            summary = messages[0]
            assert [item["Address"] for item in summary["To"]] == [invitee_email]
            body = api.get(f"/api/v1/message/{summary['ID']}").json()["Text"]
        finally:
            for message in messages:
                api.request("DELETE", "/api/v1/messages", json={"IDs": [message["ID"]]})
    link_prefix = "http://localhost:3000/invites/"
    assert link_prefix in body
    token = body.split(link_prefix, 1)[1].split()[0]
    with session_scope(pg_factory) as session:
        assert session.get(CourseInvite, uuid.UUID(invite_id)).token_digest == digest(token)
    assert token not in caplog.text
