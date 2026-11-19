"""Learning paths: authorization, ordered items, hidden public items, following and progress."""

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.database import session_scope
from mytutoros.platform.identity.models import Membership, User
from mytutoros.platform.paths.models import LearningPath, LearningPathFollow, LearningPathItem

LISTING = {"category": "math", "language": "en", "topic": "Algebra", "level": "beginner"}


def course_listing(client, headers, release_id, **fields):
    return client.post(
        "/api/v1/catalog/listings",
        json={**LISTING, "release_id": release_id, **fields},
        headers=headers,
    )


def create_path(client, headers, title, items, visibility="public", **fields):
    return client.post(
        "/api/v1/paths",
        json={
            "title": title,
            "visibility": visibility,
            "items": [{"release_id": release_id} for release_id in items],
            **fields,
        },
        headers=headers,
    )


def submit_path(client, headers, path_id, **fields):
    return client.post(
        "/api/v1/catalog/listings",
        json={**LISTING, "kind": "path", "path_id": path_id, **fields},
        headers=headers,
    )


def complete_course(client, headers, release_id, lesson_id, block_id, key):
    enrolled = client.post(
        "/api/v1/enrollments",
        json={"release_id": release_id},
        headers={**headers, "Idempotency-Key": f"enroll-{key}"},
    )
    assert enrolled.status_code == 201, enrolled.text
    enrollment_id = enrolled.json()["id"]
    attempt = client.post(
        f"/api/v1/enrollments/{enrollment_id}/attempts",
        json={"lesson_id": lesson_id, "block_id": block_id, "response": {"value": True}},
        headers={**headers, "Idempotency-Key": f"attempt-{key}"},
    )
    assert attempt.status_code == 200, attempt.text
    saved = client.put(
        f"/api/v1/enrollments/{enrollment_id}/progress",
        json={"lesson_id": lesson_id, "completed_block_ids": [block_id]},
        headers={**headers, "Idempotency-Key": f"progress-{key}"},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["progress_percent"] == 100
    return enrollment_id


def test_path_crud_authorization_cross_tenant_and_cursor(learner_http):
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

        created = create_path(owner, owner_h, "Algebra path", [release_id], visibility="private")
        assert created.status_code == 201, created.text
        path = created.json()
        assert path["revision"] == 1 and path["item_count"] == 1
        assert path["items"][0]["release_id"] == release_id
        assert path["items"][0]["position"] == 0

        # Private paths are owner-only; another tenant gets not_found for every verb.
        assert other.get(f"/api/v1/paths/{path['id']}", headers=other_h).status_code == 404
        assert anonymous.get(f"/api/v1/paths/{path['id']}").status_code == 404
        assert (
            other.patch(
                f"/api/v1/paths/{path['id']}",
                json={"title": "Hijacked"},
                headers={**other_h, "If-Match": '"1"'},
            ).status_code
            == 404
        )
        assert other.delete(f"/api/v1/paths/{path['id']}", headers=other_h).status_code == 404
        assert other.post(f"/api/v1/paths/{path['id']}/follow", headers=other_h).status_code == 404
        # Unfollowing never confirms that an unreadable path exists: the answer is identical
        # for a real private path and a random identifier.
        missing_unfollow = other.delete(f"/api/v1/paths/{uuid4()}/follow", headers=other_h)
        private_unfollow = other.delete(f"/api/v1/paths/{path['id']}/follow", headers=other_h)
        assert private_unfollow.status_code == missing_unfollow.status_code == 200
        assert private_unfollow.json()["followed"] is False
        assert anonymous.get(f"/api/v1/paths/{uuid4()}").status_code == 404
        assert anonymous.get("/api/v1/paths").status_code == 401
        assert anonymous.get("/api/v1/paths/following").status_code == 401
        assert (
            anonymous.post(
                f"/api/v1/paths/{path['id']}/follow",
                headers={"Origin": "http://localhost:3000"},
            ).status_code
            == 401
        )

        # If-Match is required and must be the current revision.
        assert (
            owner.patch(
                f"/api/v1/paths/{path['id']}", json={"title": "No header"}, headers=owner_h
            ).status_code
            == 422
        )
        stale = owner.patch(
            f"/api/v1/paths/{path['id']}",
            json={"title": "Stale"},
            headers={**owner_h, "If-Match": '"2"'},
        )
        assert stale.status_code == 412 and stale.json()["code"] == "revision_conflict"

        updated = owner.patch(
            f"/api/v1/paths/{path['id']}",
            json={"title": "Renamed path", "items": [{"release_id": release_id, "note": "Go"}]},
            headers={**owner_h, "If-Match": '"1"'},
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["title"] == "Renamed path"
        assert updated.json()["revision"] == 2
        assert updated.json()["items"][0]["note"] == "Go"

        # Own-path list with cursor.
        second = create_path(owner, owner_h, "Second path", [release_id])
        assert second.status_code == 201
        page = owner.get("/api/v1/paths?limit=1", headers=owner_h).json()
        assert len(page["items"]) == 1 and page["next_cursor"]
        tail = owner.get(
            f"/api/v1/paths?limit=1&cursor={page['next_cursor']}", headers=owner_h
        ).json()
        assert len(tail["items"]) == 1
        assert other.get("/api/v1/paths", headers=other_h).json()["items"] == []

        removed = owner.delete(f"/api/v1/paths/{path['id']}", headers=owner_h)
        assert removed.status_code == 200 and removed.json() == {"deleted": True}
        assert owner.get(f"/api/v1/paths/{path['id']}", headers=owner_h).status_code == 404
        assert owner.delete(f"/api/v1/paths/{uuid4()}", headers=owner_h).status_code == 404


def test_path_items_must_be_readable_and_public_items_hide_unreadable_ones(learner_http):
    app = learner_http.app()
    owner_email, other_email = learner_http.email(), learner_http.email()
    with (
        TestClient(app) as owner,
        TestClient(app) as other,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        other_h = learner_http.account(other, other_email)
        own = learner_http.course(owner, owner_h, title="Private A course")
        own_release = learner_http.publish(owner, owner_h, own)
        public = learner_http.course(other, other_h, title="Public B course")
        public_release = learner_http.publish(other, other_h, public)
        listed = course_listing(other, other_h, public_release)
        assert listed.status_code == 201, listed.text

        # A course the author can read but that is not public still joins the path.
        path = create_path(owner, owner_h, "Mixed path", [public_release, own_release])
        assert path.status_code == 201, path.text
        path_id = path.json()["id"]
        submitted = submit_path(owner, owner_h, path_id)
        assert submitted.status_code == 201, submitted.text
        listing_id = submitted.json()["id"]
        assert submitted.json()["kind"] == "path"
        # A creator in another tenant cannot submit someone else's path for listing.
        assert submit_path(other, other_h, path_id).status_code == 404

        # Anonymous public read hides the author's own unlisted course and says so.
        detail = anonymous.get(f"/api/v1/paths/{path_id}")
        assert detail.status_code == 200, detail.text
        body = detail.json()
        assert body["hidden_item_count"] == 1
        assert [item["hidden"] for item in body["items"]] == [False, True]
        assert body["items"][0]["course"]["title"] == "Public B course"
        assert "release_id" not in body["items"][0]
        assert "Private A course" not in detail.text
        assert own_release not in detail.text

        catalog = anonymous.get(f"/api/v1/catalog/listings/{listing_id}")
        assert catalog.status_code == 200, catalog.text
        assert catalog.json()["path"]["hidden_item_count"] == 1
        assert "Private A course" not in catalog.text

        # The marketplace kind filter separates paths and courses.
        paths = anonymous.get("/api/v1/catalog/listings?kind=path").json()
        assert [row["id"] for row in paths["items"]] == [listing_id]
        courses = anonymous.get("/api/v1/catalog/listings?kind=course").json()
        assert [row["id"] for row in courses["items"]] == [listed.json()["id"]]

        # A release the author cannot read is refused at item time.
        foreign = learner_http.course(other, other_h, title="Other private")
        foreign_release = learner_http.publish(other, other_h, foreign)
        refused = create_path(owner, owner_h, "Bad path", [foreign_release])
        assert refused.status_code == 422
        assert refused.json()["code"] == "validation_error"
        assert (
            owner.patch(
                f"/api/v1/paths/{path_id}",
                json={"items": [{"release_id": str(uuid4())}]},
                headers={**owner_h, "If-Match": '"1"'},
            ).status_code
            == 422
        )

        # A listed path cannot be deleted until its listing is gone, and submissions are validated.
        assert owner.delete(f"/api/v1/paths/{path_id}", headers=owner_h).status_code == 409
        assert submit_path(owner, owner_h, path_id).status_code == 409
        empty = create_path(owner, owner_h, "Empty path", [])
        assert empty.status_code == 201
        empty_listing = submit_path(owner, owner_h, empty.json()["id"])
        assert empty_listing.status_code == 422
        assert empty_listing.json()["code"] == "listing_checks_failed"

        # Listing input pairing is explicit.
        both = owner.post(
            "/api/v1/catalog/listings",
            json={**LISTING, "kind": "path", "path_id": path_id, "release_id": own_release},
            headers=owner_h,
        )
        assert both.status_code == 422
        missing = owner.post(
            "/api/v1/catalog/listings",
            json={**LISTING, "kind": "course"},
            headers=owner_h,
        )
        assert missing.status_code == 422


def test_follow_is_idempotent_and_progress_comes_from_completed_enrollments(learner_http):
    app = learner_http.app()
    owner_email, learner_email, outsider_email = (
        learner_http.email(),
        learner_http.email(),
        learner_http.email(),
    )
    with (
        TestClient(app) as owner,
        TestClient(app) as learner,
        TestClient(app) as outsider,
    ):
        owner_h = learner_http.account(owner, owner_email)
        learner_h = learner_http.account(learner, learner_email)
        outsider_h = learner_http.account(outsider, outsider_email)
        course = learner_http.course(owner, owner_h, title="Path course")
        release_id = learner_http.publish(owner, owner_h, course)
        listed = course_listing(owner, owner_h, release_id)
        assert listed.status_code == 201, listed.text
        path = create_path(owner, owner_h, "Followed path", [release_id])
        assert path.status_code == 201, path.text
        path_id = path.json()["id"]
        assert submit_path(owner, owner_h, path_id).status_code == 201

        assert learner.post(f"/api/v1/paths/{path_id}/follow", headers=learner_h).status_code == 200
        again = learner.post(f"/api/v1/paths/{path_id}/follow", headers=learner_h)
        assert again.status_code == 200 and again.json()["followed"] is True
        with session_scope(learner_http.pg_factory) as session:
            assert (
                session.scalar(
                    select(func.count())
                    .select_from(LearningPathFollow)
                    .where(LearningPathFollow.path_id == path_id)
                )
                == 1
            )

        before = learner.get("/api/v1/paths/following", headers=learner_h).json()
        assert before["items"][0]["progress"] == {
            "courses_done": 0,
            "courses_total": 1,
            "percent": 0.0,
        }
        assert outsider.get("/api/v1/paths/following", headers=outsider_h).json()["items"] == []

        complete_course(learner, learner_h, release_id, course["lesson"], course["block"], "path")
        after = learner.get("/api/v1/paths/following", headers=learner_h).json()
        assert after["items"][0]["progress"] == {
            "courses_done": 1,
            "courses_total": 1,
            "percent": 100.0,
        }

        # A second followed path gives the list a cursor; both use the same stored completion.
        second_path = create_path(owner, owner_h, "Second followed path", [release_id])
        assert second_path.status_code == 201
        assert submit_path(owner, owner_h, second_path.json()["id"]).status_code == 201
        assert (
            learner.post(
                f"/api/v1/paths/{second_path.json()['id']}/follow", headers=learner_h
            ).status_code
            == 200
        )
        page = learner.get("/api/v1/paths/following?limit=1", headers=learner_h).json()
        assert len(page["items"]) == 1 and page["next_cursor"]
        tail = learner.get(
            f"/api/v1/paths/following?limit=1&cursor={page['next_cursor']}", headers=learner_h
        ).json()
        assert len(tail["items"]) == 1
        assert {row["progress"]["courses_done"] for row in page["items"] + tail["items"]} == {1}

        unfollowed = learner.delete(f"/api/v1/paths/{path_id}/follow", headers=learner_h)
        assert unfollowed.status_code == 200 and unfollowed.json()["followed"] is False
        remaining = learner.get("/api/v1/paths/following", headers=learner_h).json()["items"]
        assert [row["path"]["id"] for row in remaining] == [second_path.json()["id"]]


def test_operator_preview_projects_a_path_listing_instead_of_a_course_release(learner_http):
    app = learner_http.app()
    owner_email, operator_email, stranger_email = (
        learner_http.email(),
        learner_http.email(),
        learner_http.email(),
    )
    with (
        TestClient(app) as owner,
        TestClient(app) as operator,
        TestClient(app) as stranger,
    ):
        owner_h = learner_http.account(owner, owner_email)
        operator_h = learner_http.account(operator, operator_email)
        stranger_h = learner_http.account(stranger, stranger_email)
        learner_http.make_operator(operator_email)
        course = learner_http.course(owner, owner_h, title="Preview course")
        release_id = learner_http.publish(owner, owner_h, course)
        path = create_path(owner, owner_h, "Preview path", [release_id])
        assert path.status_code == 201, path.text
        path_id = path.json()["id"]
        listing = submit_path(owner, owner_h, path_id)
        assert listing.status_code == 201, listing.text

        refused = stranger.get(
            f"/api/v1/platform-admin/listings/{listing.json()['id']}/preview",
            headers=stranger_h,
        )
        assert refused.status_code == 403

        preview = operator.get(
            f"/api/v1/platform-admin/listings/{listing.json()['id']}/preview",
            headers=operator_h,
        )
        assert preview.status_code == 200, preview.text
        body = preview.json()
        assert body["listing"]["kind"] == "path"
        assert "release" not in body
        assert body["path"]["id"] == path_id
        assert body["path"]["title"] == "Preview path"
        assert body["path"]["viewer_can_edit"] is False
        assert body["path"]["items"][0]["hidden"] is False
        assert body["path"]["items"][0]["release_id"] == release_id
        assert body["path"]["items"][0]["course"]["title"] == "Preview course"


def test_account_deletion_removes_personal_paths_and_retains_organization_paths(learner_http):
    app = learner_http.app()
    owner_email, follower_email = learner_http.email(), learner_http.email()
    with (
        TestClient(app) as owner,
        TestClient(app) as follower,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        follower_h = learner_http.account(follower, follower_email)
        course = learner_http.course(follower, follower_h, title="Shared course")
        release_id = learner_http.publish(follower, follower_h, course)
        shared = course_listing(follower, follower_h, release_id)
        assert shared.status_code == 201, shared.text

        personal = create_path(owner, owner_h, "Personal path", [release_id])
        assert personal.status_code == 201, personal.text
        personal_id = personal.json()["id"]
        listing = submit_path(owner, owner_h, personal_id)
        assert listing.status_code == 201, listing.text
        assert (
            follower.post(f"/api/v1/paths/{personal_id}/follow", headers=follower_h).status_code
            == 200
        )
        assert [
            row["path"]["id"]
            for row in follower.get("/api/v1/paths/following", headers=follower_h).json()["items"]
        ] == [personal_id]

        org_id = owner.post(
            "/api/v1/organizations", json={"name": "Path Org"}, headers=owner_h
        ).json()["id"]
        org_h = {**owner_h, "X-Tenant-ID": org_id}
        organization_path = create_path(owner, org_h, "Organization path", [release_id])
        assert organization_path.status_code == 201, organization_path.text
        organization_path_id = organization_path.json()["id"]
        # The follower is another admin of the organization, so the retained path is
        # organization content they can still manage after the author is gone.
        with session_scope(learner_http.pg_factory) as session:
            session.add(
                Membership(
                    tenant_id=org_id,
                    user_id=learner_http.user_id(follower_email),
                    role="admin",
                )
            )

        owner_id = learner_http.user_id(owner_email)
        deleted = owner.post(
            "/api/v1/account/delete",
            json={"password": learner_http.PASSWORD, "confirmation": "DELETE"},
            headers=owner_h,
        )
        assert deleted.status_code == 200, deleted.text
        # The retained organization path is not a completed removal.
        assert deleted.json()["status"] == "quarantined_review"

        with session_scope(learner_http.pg_factory) as session:
            assert session.get(LearningPath, personal_id) is None
            assert (
                session.scalar(
                    select(func.count())
                    .select_from(LearningPathItem)
                    .where(LearningPathItem.path_id == personal_id)
                )
                == 0
            )
            assert (
                session.scalar(
                    select(func.count())
                    .select_from(LearningPathFollow)
                    .where(LearningPathFollow.path_id == personal_id)
                )
                == 0
            )
            assert (
                session.scalar(
                    select(func.count())
                    .select_from(CatalogListing)
                    .where(CatalogListing.path_id == personal_id)
                )
                == 0
            )
            retained = session.get(LearningPath, organization_path_id)
            assert retained is not None and str(retained.tenant_id) == org_id
            assert retained.owner_id == owner_id

        # Another tenant's follower loses the deleted personal path.
        assert follower.get("/api/v1/paths/following", headers=follower_h).json()["items"] == []
        assert follower.get(f"/api/v1/paths/{personal_id}", headers=follower_h).status_code == 404
        assert anonymous.get(f"/api/v1/paths/{personal_id}").status_code == 404

        # The organization path remains organization content for its remaining admins.
        follower_org_h = {**follower_h, "X-Tenant-ID": org_id}
        retained_view = follower.get(
            f"/api/v1/paths/{organization_path_id}", headers=follower_org_h
        )
        assert retained_view.status_code == 200, retained_view.text
        assert retained_view.json()["title"] == "Organization path"
        assert retained_view.json()["viewer_can_edit"] is True
        with session_scope(learner_http.pg_factory) as session:
            tombstone = session.get(User, owner_id)
            assert tombstone.deleted_at is not None and tombstone.disabled is True
