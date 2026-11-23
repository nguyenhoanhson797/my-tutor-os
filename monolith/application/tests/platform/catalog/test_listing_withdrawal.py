"""Owner-side listing withdrawal: DELETE /api/v1/catalog/listings/{id}.

Withdrawal lands on the existing ``removed`` state — the same public-invisibility an
operator takedown produces through ``approved_query`` — and is audited as a moderation
write with the ``withdraw`` action. A withdrawn path listing no longer blocks deleting
the path.
"""

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from mytutoros.platform.database import session_scope
from mytutoros.platform.moderation.models import ModerationAudit

LISTING = {"category": "math", "language": "en", "topic": "Algebra", "level": "beginner"}


def _submit_path_listing(client, headers, path_id):
    return client.post(
        "/api/v1/catalog/listings",
        json={**LISTING, "kind": "path", "path_id": path_id},
        headers=headers,
    )


def _public_path_with_listing(learner_http, owner, owner_h, client):
    course = learner_http.course(owner, owner_h)
    release_id = learner_http.publish(owner, owner_h, course)
    created = client.post(
        "/api/v1/paths",
        json={
            "title": "Algebra path",
            "visibility": "public",
            "items": [{"release_id": release_id}],
        },
        headers=owner_h,
    )
    assert created.status_code == 201, created.text
    path_id = created.json()["id"]
    submitted = _submit_path_listing(client, owner_h, path_id)
    assert submitted.status_code == 201, submitted.text
    return path_id, submitted.json()["id"], release_id


def test_owner_withdraws_a_listed_path_then_deletes_the_path(learner_http):
    app = learner_http.app()
    owner_email, other_email = learner_http.email(), learner_http.email()
    with (
        TestClient(app) as owner,
        TestClient(app) as other,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        other_h = learner_http.account(other, other_email)
        path_id, listing_id, _ = _public_path_with_listing(learner_http, owner, owner_h, owner)
        # An anonymous learner sees the listed path in the public catalog.
        assert anonymous.get(f"/api/v1/catalog/listings/{listing_id}").status_code == 200

        # The listing still blocks deletion while it is live.
        blocked = owner.delete(f"/api/v1/paths/{path_id}", headers=owner_h)
        assert blocked.status_code == 409, blocked.text

        # Non-owners get the established owner-scoped answer, and anonymous callers
        # cannot withdraw at all.
        assert (
            other.delete(f"/api/v1/catalog/listings/{listing_id}", headers=other_h).status_code
            == 404
        )
        assert (
            anonymous.delete(
                f"/api/v1/catalog/listings/{listing_id}",
                headers={"Origin": "http://localhost:3000"},
            ).status_code
            == 401
        )

        withdrawn = owner.delete(f"/api/v1/catalog/listings/{listing_id}", headers=owner_h)
        assert withdrawn.status_code == 200, withdrawn.text
        assert withdrawn.json()["state"] == "removed"
        # Withdrawing again is not a transition the state machine allows.
        again = owner.delete(f"/api/v1/catalog/listings/{listing_id}", headers=owner_h)
        assert again.status_code == 409, again.text

        # Same public filter behavior as a takedown: gone from search and detail.
        items = anonymous.get("/api/v1/catalog/listings").json()["items"]
        assert listing_id not in {item["id"] for item in items}
        assert anonymous.get(f"/api/v1/catalog/listings/{listing_id}").status_code == 404
        # The creator still sees their own withdrawn listing with its state.
        mine = owner.get("/api/v1/catalog/my-listings", headers=owner_h).json()["items"]
        assert [item["id"] for item in mine] == [listing_id]
        assert mine[0]["state"] == "removed"

        # Withdrawal unblocks the path delete, and the withdrawn listing does not
        # outlive the path it pointed at.
        deleted = owner.delete(f"/api/v1/paths/{path_id}", headers=owner_h)
        assert deleted.status_code == 200, deleted.text
        assert deleted.json() == {"deleted": True}
        assert owner.get(f"/api/v1/paths/{path_id}", headers=owner_h).status_code == 404
        assert owner.get("/api/v1/catalog/my-listings", headers=owner_h).json()["items"] == []


def test_withdrawal_is_audited_like_a_moderation_write(learner_http):
    app = learner_http.app()
    owner_email = learner_http.email()
    with TestClient(app) as owner:
        owner_h = learner_http.account(owner, owner_email)
        _, listing_id, _ = _public_path_with_listing(learner_http, owner, owner_h, owner)
        owner_id = learner_http.user_id(owner_email)
        withdrawn = owner.delete(f"/api/v1/catalog/listings/{listing_id}", headers=owner_h)
        assert withdrawn.status_code == 200, withdrawn.text

    with session_scope(learner_http.pg_factory) as session:
        row = session.scalar(
            select(ModerationAudit).where(ModerationAudit.listing_id == listing_id)
        )
        assert row is not None
        assert row.action == "withdraw"
        assert row.previous_state == "approved"
        assert row.new_state == "removed"
        assert row.actor_id == owner_id
        assert "withdrawn" in row.reason


def test_withdrawing_a_course_listing_hides_it_from_public_reads(learner_http):
    app = learner_http.app()
    owner_email, other_email = learner_http.email(), learner_http.email()
    with (
        TestClient(app) as owner,
        TestClient(app) as other,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        other_h = learner_http.account(other, other_email)
        course = learner_http.course(owner, owner_h)
        release_id = learner_http.publish(owner, owner_h, course)
        submitted = owner.post(
            "/api/v1/catalog/listings",
            json={**LISTING, "release_id": release_id},
            headers=owner_h,
        )
        assert submitted.status_code == 201, submitted.text
        listing_id = submitted.json()["id"]
        assert anonymous.get(f"/api/v1/catalog/listings/{listing_id}").status_code == 200

        # A signed-in non-owner still cannot withdraw someone else's listing.
        assert (
            other.delete(f"/api/v1/catalog/listings/{listing_id}", headers=other_h).status_code
            == 404
        )
        withdrawn = owner.delete(f"/api/v1/catalog/listings/{listing_id}", headers=owner_h)
        assert withdrawn.status_code == 200, withdrawn.text

        items = anonymous.get("/api/v1/catalog/listings").json()["items"]
        assert listing_id not in {item["id"] for item in items}
        assert anonymous.get(f"/api/v1/catalog/listings/{listing_id}").status_code == 404
        # The signed-in preview is served from the same approved filter as the takedown.
        assert owner.get(f"/api/v1/catalog/listings/{listing_id}").status_code == 404
        assert (
            other.get(f"/api/v1/catalog/listings/{listing_id}", headers=other_h).status_code == 404
        )


def test_withdrawal_needs_a_real_listing(learner_http):
    app = learner_http.app()
    owner_email = learner_http.email()
    with TestClient(app) as owner:
        owner_h = learner_http.account(owner, owner_email)
        assert (
            owner.delete(f"/api/v1/catalog/listings/{uuid4()}", headers=owner_h).status_code == 404
        )
