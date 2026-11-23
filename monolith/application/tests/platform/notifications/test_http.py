"""Notifications over HTTP: producers reach the right recipient and nobody else."""

from fastapi.testclient import TestClient
from sqlalchemy import select

from mytutoros.platform.database import session_scope
from mytutoros.platform.identity.models import Membership
from mytutoros.platform.notifications.models import Notification


def test_invite_and_listing_approval_reach_only_their_recipient(learner_http):
    app = learner_http.app()
    creator_email, invitee_email = learner_http.email(), learner_http.email()
    with TestClient(app) as creator, TestClient(app) as invitee:
        creator_headers = learner_http.account(creator, creator_email)
        invitee_headers = learner_http.account(invitee, invitee_email)

        course = learner_http.course(creator, creator_headers, title="Shared algebra")
        release_id = learner_http.publish(creator, creator_headers, course)
        sent = creator.post(
            f"/api/v1/courses/{course['id']}/invites",
            json={"email": invitee_email, "actions": ["course.read", "release.read"]},
            headers=creator_headers,
        )
        assert sent.status_code == 202, sent.text

        invite_rows = invitee.get("/api/v1/notifications", headers=invitee_headers).json()["items"]
        assert [(row["kind"], row["title"], row["body"], row["read"]) for row in invite_rows] == [
            ("invite_received", "Course invitation", "Shared algebra", False)
        ]
        assert invitee.get(
            "/api/v1/notifications/unread-count", headers=invitee_headers
        ).json() == {"count": 1}

        # Submission approves at once, and the creator hears about it from the submit.
        listing = creator.post(
            "/api/v1/catalog/listings",
            json={"release_id": release_id, "category": "math", "language": "en"},
            headers=creator_headers,
        )
        assert listing.status_code == 201, listing.text

        creator_rows = creator.get("/api/v1/notifications", headers=creator_headers).json()
        assert [(row["kind"], row["ref"]["id"]) for row in creator_rows["items"]] == [
            ("listing_approved", listing.json()["id"])
        ]
        # The invitee never sees the creator's listing decision.
        invitee_kinds = [
            row["kind"]
            for row in invitee.get("/api/v1/notifications", headers=invitee_headers).json()["items"]
        ]
        assert invitee_kinds == ["invite_received"]

        marked = invitee.post(
            "/api/v1/notifications/read",
            json={"ids": [row["id"] for row in invite_rows]},
            headers=invitee_headers,
        )
        assert marked.status_code == 200, marked.text
        assert marked.json() == {"updated": 1}
        assert invitee.get(
            "/api/v1/notifications/unread-count", headers=invitee_headers
        ).json() == {"count": 0}


def test_another_user_in_the_same_tenant_cannot_list_count_or_mark_notifications(learner_http):
    app = learner_http.app()
    alice_email, bob_email = learner_http.email(), learner_http.email()
    with TestClient(app) as alice, TestClient(app) as bob:
        alice_headers = learner_http.account(alice, alice_email)
        bob_headers = learner_http.account(bob, bob_email)
        alice_id = learner_http.user_id(alice_email)
        bob_id = learner_http.user_id(bob_email)
        with session_scope(learner_http.pg_factory) as session:
            # Both users belong to the same tenant. Only the user column separates them.
            tenant_id = session.scalar(
                select(Membership.tenant_id).where(Membership.user_id == alice_id)
            )
            session.add(
                Notification(
                    tenant_id=tenant_id,
                    user_id=bob_id,
                    kind="invite_received",
                    title="Course invitation",
                    body="Bob only",
                    ref={},
                    dedupe_key="isolation-check",
                )
            )

        bob_rows = bob.get("/api/v1/notifications", headers=bob_headers).json()["items"]
        assert [row["body"] for row in bob_rows] == ["Bob only"]

        assert alice.get("/api/v1/notifications", headers=alice_headers).json() == {"items": []}
        assert alice.get("/api/v1/notifications/unread-count", headers=alice_headers).json() == {
            "count": 0
        }
        attempt = alice.post(
            "/api/v1/notifications/read",
            json={"ids": [bob_rows[0]["id"]]},
            headers=alice_headers,
        )
        assert attempt.status_code == 200, attempt.text
        assert attempt.json() == {"updated": 0}
        assert bob.get("/api/v1/notifications/unread-count", headers=bob_headers).json() == {
            "count": 1
        }
