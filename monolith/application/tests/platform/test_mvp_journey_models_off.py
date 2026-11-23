"""The 50-user MVP journey, models off, in one pass over the real app.

Run A of the rehearsal checklist (`monolith/deploy/rehearsal-checklist.md`): sign up,
verify the email, create and publish a course, invite a second account, accept the
invite, enroll, answer the quiz, then reload and find the progress kept.

Two things this test exists to prove:

- The journey works with no public catalog. The invited course is never listed; only the
  grant the invite produces opens it.
- The journey works with the AI agent off. `/api/v1/agent/status` reports unavailable,
  and nothing in the lesson or the quiz waits for a provider.

Accepting an invite creates a grant, not an enrollment (`sharing/invites.py`), so the
learner enrolls explicitly through the release the grant opens, exactly as `POST
/api/v1/enrollments` allows.
"""

from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.database import session_scope
from mytutoros.platform.events.consumers.invites import process_pending_invite_emails

pytestmark = pytest.mark.integration

# The invite worker builds the accept link from the public base URL; the value is never fetched.
INVITE_SETTINGS = PlatformSettings(public_base_url="http://localhost:3000")


class InviteSender:
    """Stands in for the SMTP adapter and keeps the messages so the test can read the link."""

    def __init__(self):
        self.messages = []

    def send(self, recipient, subject, body):
        self.messages.append((recipient, body))

    def link_token_for(self, recipient):
        for address, body in reversed(self.messages):
            if address == recipient:
                return body.split("/invites/", 1)[1].split()[0]
        raise AssertionError("no invite email for recipient")


def _invite_token(pg_factory, sender, email):
    # The request only queues the event; the outbox consumer mints the single-use token.
    with session_scope(pg_factory) as session:
        process_pending_invite_emails(session, INVITE_SETTINGS, sender)
    return sender.link_token_for(email)


def test_models_off_journey_from_signup_to_quiz_reload(learner_http, pg_factory, monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_ENABLED", "false")
    app = learner_http.app()
    sender = InviteSender()
    creator_email, learner_email = learner_http.email(), learner_http.email()

    with TestClient(app) as creator, TestClient(app) as learner:
        creator_headers = learner_http.account(creator, creator_email)

        # Models off: the agent reports unavailable, and that must not gate anything below.
        status = creator.get("/api/v1/agent/status", headers=creator_headers)
        assert status.status_code == 200, status.text
        assert status.json()["available"] is False

        course = learner_http.course(creator, creator_headers)
        release_id = learner_http.publish(creator, creator_headers, course)

        # No public catalog: an anonymous reader cannot open the course at all.
        assert learner.get(f"/api/v1/releases/{release_id}").status_code in {401, 403, 404}

        invited = creator.post(
            f"/api/v1/courses/{course['id']}/invites",
            json={"email": learner_email},
            headers=creator_headers,
        )
        assert invited.status_code == 202, invited.text
        assert "token" not in invited.text
        secret = _invite_token(pg_factory, sender, learner_email)

        # The token is the secret: a signed-out visitor learns only its state.
        assert learner.get(f"/api/v1/invites/{secret}").json() == {"state": "valid"}

        learner_headers = learner_http.account(learner, learner_email)
        accepted = learner.post(f"/api/v1/invites/{secret}/accept", headers=learner_headers)
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["course_id"] == course["id"]

        # Accepting produced a grant. The enrollment the lesson pages need is a second step.
        enrolled = learner.post(
            "/api/v1/enrollments",
            json={"release_id": release_id},
            headers={**learner_headers, "Idempotency-Key": "journey-enroll"},
        )
        assert enrolled.status_code == 201, enrolled.text
        enrollment_id = enrolled.json()["id"]
        lesson_path = f"/api/v1/enrollments/{enrollment_id}/lessons/{course['lesson']}"
        lesson = learner.get(lesson_path, headers=learner_headers)
        assert lesson.status_code == 200, lesson.text
        block = lesson.json()["lesson"]["blocks"][0]
        assert "answer" not in block["data"]
        assert "explanation" not in block["data"]

        answered = learner.post(
            f"/api/v1/enrollments/{enrollment_id}/attempts",
            json={
                "lesson_id": course["lesson"],
                "block_id": course["block"],
                "response": {"value": True},
            },
            headers={**learner_headers, "Idempotency-Key": "journey-attempt"},
        )
        assert answered.status_code == 200, answered.text
        assert answered.json()["passed"] is True

        # Completing a quiz block requires a passing attempt, so this ordering is the real one.
        saved = learner.put(
            f"/api/v1/enrollments/{enrollment_id}/progress",
            json={"lesson_id": course["lesson"], "completed_block_ids": [course["block"]]},
            headers={**learner_headers, "Idempotency-Key": "journey-progress"},
        )
        assert saved.status_code == 200, saved.text

        # Reload: a fresh read of the same lesson and enrollment keeps what was done.
        reloaded = learner.get(lesson_path, headers=learner_headers)
        assert reloaded.status_code == 200, reloaded.text
        assert reloaded.json()["progress"]["completed_block_ids"] == [course["block"]]
        summary = learner.get(f"/api/v1/enrollments/{enrollment_id}", headers=learner_headers)
        assert summary.status_code == 200, summary.text
        assert summary.json()["progress_percent"] == 100
        assert summary.json()["status"] == "completed"
