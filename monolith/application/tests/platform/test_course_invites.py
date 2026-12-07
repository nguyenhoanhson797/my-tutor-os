from datetime import timedelta
import uuid

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import update

from mytutoros.platform.app import create_app
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.database import session_scope
from mytutoros.platform.events.consumers.invites import process_pending_invite_emails
from mytutoros.platform.identity.models import utcnow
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


class InviteSender:
    def __init__(self):
        self.messages = []

    def send(self, recipient, subject, body):
        self.messages.append((recipient, body))

    def link_token_for(self, recipient):
        for address, body in reversed(self.messages):
            if address == recipient:
                return body.split("/invites/", 1)[1].split()[0]
        raise AssertionError("no invite email for recipient")


@pytest.fixture
def app_factory(pg_factory, tmp_path):
    def build(mail):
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
        settings = PlatformSettings(
            insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)
        )
        return create_app(settings, session_factory=pg_factory, email_adapter=mail)

    return build


def _verified_account(client, mail, email):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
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
    confirmed = client.post(
        "/api/v1/auth/verification/confirm", json={"token": token}, headers=headers
    )
    assert confirmed.status_code == 200, confirmed.text
    return headers


def _email():
    return f"{uuid.uuid4().hex}@example.test"


def _accept_token(pg_factory, sender, email):
    # The invite worker mints the token and emails it. Tests read it from the captured email.
    with session_scope(pg_factory) as session:
        process_pending_invite_emails(session, SETTINGS, sender)
    return sender.link_token_for(email)


def _expire_invite(pg_factory, invite_id):
    with session_scope(pg_factory) as session:
        session.execute(
            update(CourseInvite)
            .where(CourseInvite.id == uuid.UUID(invite_id))
            .values(expires_at=utcnow() - timedelta(minutes=1))
        )


def _revoke_invite(pg_factory, invite_id):
    with session_scope(pg_factory) as session:
        session.execute(
            update(CourseInvite)
            .where(CourseInvite.id == uuid.UUID(invite_id))
            .values(revoked_at=utcnow())
        )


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
    return created.json()["id"], created.headers["ETag"]


def _publish(client, headers, course_id, etag):
    published = client.post(
        f"/api/v1/courses/{course_id}/publish",
        headers={**headers, "If-Match": etag},
    )
    assert published.status_code == 201, published.text
    return published.json()["id"]


def _invite(client, headers, course_id, email, actions=None):
    return client.post(
        f"/api/v1/courses/{course_id}/invites",
        json={"email": email, "actions": actions or ["course.read", "release.read"]},
        headers=headers,
    )


def test_verified_invitee_accepts_and_can_read_course(app_factory, pg_factory):
    mail, sender = RecordingMail(), InviteSender()
    app = app_factory(mail)
    creator_email, invitee_email = _email(), _email()
    with TestClient(app) as creator, TestClient(app) as invitee:
        creator_headers = _verified_account(creator, mail, creator_email)
        invitee_headers = _verified_account(invitee, mail, invitee_email)
        course_id, etag = _course(creator, creator_headers)
        release_id = _publish(creator, creator_headers, course_id, etag)
        sent = _invite(creator, creator_headers, course_id, invitee_email.upper())
        assert sent.status_code == 202, sent.text
        assert "token" not in sent.text
        secret = _accept_token(pg_factory, sender, invitee_email)
        assert invitee.get(f"/api/v1/releases/{release_id}").status_code in {403, 404}
        accepted = invitee.post(f"/api/v1/invites/{secret}/accept", headers=invitee_headers)
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["course_id"] == course_id
        assert invitee.get(f"/api/v1/releases/{release_id}").status_code == 200


def test_invite_is_refused_for_a_different_verified_account(app_factory, pg_factory):
    mail, sender = RecordingMail(), InviteSender()
    app = app_factory(mail)
    invited = _email()
    with TestClient(app) as creator, TestClient(app) as other:
        creator_headers = _verified_account(creator, mail, _email())
        other_headers = _verified_account(other, mail, _email())
        course_id, etag = _course(creator, creator_headers)
        release_id = _publish(creator, creator_headers, course_id, etag)
        _invite(creator, creator_headers, course_id, invited)
        secret = _accept_token(pg_factory, sender, invited)
        refused = other.post(f"/api/v1/invites/{secret}/accept", headers=other_headers)
        assert refused.status_code == 403
        assert refused.json()["code"] == "invite_email_mismatch"
        assert other.get(f"/api/v1/releases/{release_id}").status_code in {403, 404}


def test_accepted_invite_cannot_be_reused(app_factory, pg_factory):
    mail, sender = RecordingMail(), InviteSender()
    app = app_factory(mail)
    invitee_email = _email()
    with TestClient(app) as creator, TestClient(app) as invitee:
        creator_headers = _verified_account(creator, mail, _email())
        invitee_headers = _verified_account(invitee, mail, invitee_email)
        course_id, _ = _course(creator, creator_headers)
        _invite(creator, creator_headers, course_id, invitee_email)
        secret = _accept_token(pg_factory, sender, invitee_email)
        assert (
            invitee.post(f"/api/v1/invites/{secret}/accept", headers=invitee_headers).status_code
            == 200
        )
        reused = invitee.post(f"/api/v1/invites/{secret}/accept", headers=invitee_headers)
        assert reused.status_code == 410
        assert reused.json()["code"] == "invite_unavailable"


def test_expired_invite_is_unavailable(app_factory, pg_factory):
    mail, sender = RecordingMail(), InviteSender()
    app = app_factory(mail)
    invitee_email = _email()
    with TestClient(app) as creator, TestClient(app) as invitee:
        creator_headers = _verified_account(creator, mail, _email())
        invitee_headers = _verified_account(invitee, mail, invitee_email)
        course_id, _ = _course(creator, creator_headers)
        sent = _invite(creator, creator_headers, course_id, invitee_email)
        secret = _accept_token(pg_factory, sender, invitee_email)
        _expire_invite(pg_factory, sent.json()["id"])
        expired = invitee.post(f"/api/v1/invites/{secret}/accept", headers=invitee_headers)
        assert expired.status_code == 410
        assert expired.json()["code"] == "invite_unavailable"


def test_precheck_reports_each_invite_state_to_a_signed_out_visitor(app_factory, pg_factory):
    mail, sender = RecordingMail(), InviteSender()
    app = app_factory(mail)
    emails = {name: _email() for name in ("valid", "expired", "revoked", "accepted")}
    with TestClient(app) as creator, TestClient(app) as invitee, TestClient(app) as visitor:
        creator_headers = _verified_account(creator, mail, _email())
        invitee_headers = _verified_account(invitee, mail, emails["accepted"])
        course_id, _ = _course(creator, creator_headers)
        invite_ids = {
            name: _invite(creator, creator_headers, course_id, email).json()["id"]
            for name, email in emails.items()
        }
        with session_scope(pg_factory) as session:
            process_pending_invite_emails(session, SETTINGS, sender)
        tokens = {name: sender.link_token_for(email) for name, email in emails.items()}

        def precheck(token):
            response = visitor.get(f"/api/v1/invites/{token}")
            assert response.status_code == 200, response.text
            assert response.headers["Cache-Control"] == "no-store"
            return response.json()

        # Only the state comes back: no email, course or invite id.
        assert precheck(tokens["valid"]) == {"state": "valid"}
        assert (
            invitee.post(
                f"/api/v1/invites/{tokens['accepted']}/accept", headers=invitee_headers
            ).status_code
            == 200
        )
        assert precheck(tokens["accepted"]) == {"state": "accepted"}
        _expire_invite(pg_factory, invite_ids["expired"])
        assert precheck(tokens["expired"]) == {"state": "expired"}
        # A revoked invite and an unknown token both read as invalid, so revocation is not disclosed.
        _revoke_invite(pg_factory, invite_ids["revoked"])
        assert precheck(tokens["revoked"]) == {"state": "invalid"}
        assert precheck("x" * 43) == {"state": "invalid"}


def test_unverified_creator_cannot_invite(app_factory):
    mail = RecordingMail()
    app = app_factory(mail)
    with TestClient(app) as client:
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        email = _email()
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
        headers["X-CSRF-Token"] = created.json()["csrf_token"]
        signed_in = client.post(
            "/api/v1/auth/login", json={"email": email, "password": PASSWORD}, headers=headers
        )
        assert signed_in.status_code == 200, signed_in.text
        headers["X-CSRF-Token"] = signed_in.json()["csrf_token"]
        response = _invite(client, headers, str(uuid.uuid4()), _email())
        assert response.status_code == 403
        assert response.json()["code"] == "email_not_verified"


def test_invites_are_limited_to_twenty_per_day_per_creator(app_factory):
    mail = RecordingMail()
    app = app_factory(mail)
    with TestClient(app) as creator:
        headers = _verified_account(creator, mail, _email())
        course_id, _ = _course(creator, headers)
        for _ in range(20):
            assert _invite(creator, headers, course_id, _email()).status_code == 202
        denied = _invite(creator, headers, course_id, _email())
        assert denied.status_code == 429
        assert denied.json()["code"] == "rate_limited"
