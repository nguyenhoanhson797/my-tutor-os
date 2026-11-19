"""Anonymous catalog and automated listing checks, over HTTP."""

import base64
from contextlib import ExitStack
from datetime import timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.database import session_scope
from mytutoros.platform.identity.models import User, utcnow

LISTING = {"category": "math", "language": "en", "topic": "Algebra", "level": "beginner"}


def submit(client, headers, release_id, **fields):
    return client.post(
        "/api/v1/catalog/listings",
        json={**LISTING, "release_id": release_id, **fields},
        headers=headers,
    )


def set_user(learner_http, email, **fields):
    with session_scope(learner_http.pg_factory) as session:
        user = session.scalar(select(User).where(User.email == email))
        for name, value in fields.items():
            setattr(user, name, value)


def enroll(client, headers, release_id, key):
    response = client.post(
        "/api/v1/enrollments",
        json={"release_id": release_id},
        headers={**headers, "Idempotency-Key": key},
    )
    assert response.status_code == 201, response.text


def test_anonymous_catalog_never_exposes_private_content(learner_http):
    app = learner_http.app()
    owner_email, learner_email, operator_email = (
        learner_http.email(),
        learner_http.email(),
        learner_http.email(),
    )
    with (
        TestClient(app) as owner,
        TestClient(app) as learner,
        TestClient(app) as operator,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        learner_h = learner_http.account(learner, learner_email)
        operator_h = learner_http.account(operator, operator_email)
        learner_http.make_operator(operator_email)

        learner_http.course(owner, owner_h, title="Hidden draft title")
        # The approved public course carries an instructor-only block, so the leak check covers a live listing.
        public = learner_http.course(
            owner,
            owner_h,
            title="Public course",
            blocks=[
                {
                    "id": str(uuid4()),
                    "type": "heading",
                    "schemaVersion": 1,
                    "data": {"text": "Learner heading", "level": 2},
                },
                {
                    "id": str(uuid4()),
                    "type": "heading",
                    "schemaVersion": 1,
                    "visibility": "instructor",
                    "data": {"text": "Public instructor secret", "level": 2},
                },
            ],
        )
        public_release = learner_http.publish(owner, owner_h, public)
        listed = submit(owner, owner_h, public_release)
        assert listed.status_code == 201, listed.text

        taken = learner_http.course(owner, owner_h, title="Takedown course")
        taken_release = learner_http.publish(owner, owner_h, taken)
        removed = submit(owner, owner_h, taken_release).json()
        report = learner.post(
            "/api/v1/moderation/reports",
            json={"listing_id": removed["id"], "reason": "abuse", "description": "Unsafe"},
            headers=learner_h,
        )
        assert report.status_code == 201, report.text
        decided = operator.post(
            f"/api/v1/platform-admin/reports/{report.json()['id']}/decision",
            json={"decision": "takedown", "reason": "Policy"},
            headers=operator_h,
        )
        assert decided.status_code == 200, decided.text
        states = {
            row["id"]: row["state"]
            for row in owner.get("/api/v1/catalog/my-listings", headers=owner_h).json()["items"]
        }
        assert states[removed["id"]] == "removed"

        # A suspended listing with an instructor-only block must stay out of anonymous views.
        hidden = learner_http.course(
            owner,
            owner_h,
            title="Suspended course",
            blocks=[
                {
                    "id": str(uuid4()),
                    "type": "heading",
                    "schemaVersion": 1,
                    "data": {"text": "Learner heading", "level": 2},
                },
                {
                    "id": str(uuid4()),
                    "type": "heading",
                    "schemaVersion": 1,
                    "visibility": "instructor",
                    "data": {"text": "Instructor secret", "level": 2},
                },
            ],
        )
        suspended = submit(owner, owner_h, learner_http.publish(owner, owner_h, hidden)).json()
        suspended_decision = operator.post(
            f"/api/v1/platform-admin/listings/{suspended['id']}/decision",
            json={"decision": "suspend", "reason": "Under review"},
            headers=operator_h,
        )
        assert suspended_decision.status_code == 200, suspended_decision.text

        page = anonymous.get("/api/v1/catalog/listings")
        assert page.status_code == 200, page.text
        assert [item["title"] for item in page.json()["items"]] == ["Public course"]
        assert anonymous.get(f"/api/v1/catalog/listings/{removed['id']}").status_code == 404
        assert anonymous.get(f"/api/v1/catalog/listings/{suspended['id']}").status_code == 404

        detail = anonymous.get(f"/api/v1/catalog/listings/{listed.json()['id']}")
        assert detail.status_code == 200, detail.text
        assert "Public course" in page.text and "Public course" in detail.text
        for text in (page.text, detail.text):
            assert "Public instructor secret" not in text
        body = page.text + detail.text
        for leaked in (
            "Hidden draft title",
            "Takedown course",
            "Suspended course",
            "Instructor secret",
            "Public instructor secret",
            "Basic arithmetic",
            '"answer"',
            '"email"',
            "release_id",
            "creator_id",
        ):
            assert leaked not in body, leaked


def test_listing_public_after_automated_checks(learner_http):
    app = learner_http.app()
    owner_email = learner_http.email()
    with TestClient(app) as owner, TestClient(app) as anonymous:
        owner_h = learner_http.account(owner, owner_email)
        course = learner_http.course(owner, owner_h, title="Algebra basics")
        release_id = learner_http.publish(owner, owner_h, course)

        created = submit(
            owner, owner_h, release_id, topic="Algebra", level="beginner", duration_minutes=90
        )
        assert created.status_code == 201, created.text
        listing = created.json()
        assert listing["state"] == "approved"

        page = anonymous.get("/api/v1/catalog/listings")
        assert page.status_code == 200, page.text
        assert [item["id"] for item in page.json()["items"]] == [listing["id"]]

        # Unrated listings pass min_rating=0 (no filter) and fail any real threshold.
        def ids(query):
            page = anonymous.get(f"/api/v1/catalog/listings?{query}")
            return [item["id"] for item in page.json()["items"]]

        assert ids("min_rating=0") == [listing["id"]]
        assert ids("min_rating=1") == []

        detail = anonymous.get(f"/api/v1/catalog/listings/{listing['id']}")
        assert detail.status_code == 200, detail.text
        view = detail.json()["listing"]
        assert view["title"] == "Algebra basics"
        assert view["topic"] == "Algebra"
        assert view["level"] == "beginner"
        assert view["duration_minutes"] == 90
        assert view["language"] == "en"
        assert view["cover_url"] is None
        assert view["rating_avg"] is None
        assert view["rating_count"] == 0
        assert view["price"] == "free"
        assert (view["module_count"], view["lesson_count"], view["assessment_count"]) == (1, 1, 1)
        assert view["creator"] == {
            "id": str(learner_http.user_id(owner_email)),
            "display_name": "Tester",
            "avatar_url": None,
        }
        assert "release_id" not in view and "creator_id" not in view
        signed_in = owner.get(f"/api/v1/catalog/listings/{listing['id']}", headers=owner_h)
        assert signed_in.status_code == 200, signed_in.text
        assert signed_in.json()["listing"]["release_id"] == release_id
        assert signed_in.json()["listing"]["creator_id"] == str(learner_http.user_id(owner_email))

        notes = owner.get("/api/v1/notifications", headers=owner_h).json()["items"]
        assert [(row["kind"], row["ref"]["id"]) for row in notes] == [
            ("listing_approved", listing["id"])
        ]


def test_listing_with_unscanned_asset_rejected(learner_http):
    app = learner_http.app()
    owner_email = learner_http.email()
    with TestClient(app) as owner:
        owner_h = learner_http.account(owner, owner_email)
        owner_id = learner_http.user_id(owner_email)
        with session_scope(learner_http.pg_factory) as session:
            tenant_id = _tenant_of(session, owner_id)
            asset = Asset(
                tenant_id=tenant_id,
                owner_id=owner_id,
                object_key=f"assets/{uuid4().hex}",
                filename="diagram.png",
                mime_type="image/png",
                size_bytes=100,
                sha256="0" * 64,
                status="approved",
            )
            session.add(asset)
            session.flush()
            asset_id = str(asset.id)
        course = learner_http.course(
            owner,
            owner_h,
            title="Diagram course",
            blocks=[
                {
                    "id": str(uuid4()),
                    "type": "image",
                    "schemaVersion": 1,
                    "data": {"asset_id": asset_id, "alt": "A diagram"},
                }
            ],
        )
        release_id = learner_http.publish(owner, owner_h, course)
        # The asset was approved for the draft save and publish. It is unscanned by submit time.
        with session_scope(learner_http.pg_factory) as session:
            session.get(Asset, asset_id).status = "quarantined"

        rejected = submit(owner, owner_h, release_id)
        assert rejected.status_code == 422, rejected.text
        body = rejected.json()
        assert body["code"] == "listing_checks_failed"
        assert any(
            "asset" in issue["code"] or "asset" in issue["message"].lower()
            for issue in body["details"]["checks"]
        )

        assert owner.get("/api/v1/catalog/my-listings", headers=owner_h).json()["items"] == []
        kinds = [
            row["kind"]
            for row in owner.get("/api/v1/notifications", headers=owner_h).json()["items"]
        ]
        assert "listing_rejected" not in kinds


def test_submit_checks_the_published_snapshot_not_the_draft(learner_http):
    app = learner_http.app()
    owner_email = learner_http.email()
    with TestClient(app) as owner:
        owner_h = learner_http.account(owner, owner_email)
        owner_id = learner_http.user_id(owner_email)
        with session_scope(learner_http.pg_factory) as session:
            asset = Asset(
                tenant_id=_tenant_of(session, owner_id),
                owner_id=owner_id,
                object_key=f"assets/{uuid4().hex}",
                filename="diagram.png",
                mime_type="image/png",
                size_bytes=100,
                sha256="0" * 64,
                status="approved",
            )
            session.add(asset)
            session.flush()
            asset_id = str(asset.id)
        course = learner_http.course(
            owner,
            owner_h,
            title="Diagram course",
            blocks=[
                {
                    "id": str(uuid4()),
                    "type": "image",
                    "schemaVersion": 1,
                    "data": {"asset_id": asset_id, "alt": "A diagram"},
                }
            ],
        )
        release_id = learner_http.publish(owner, owner_h, course)
        # Quarantine after publish, then remove the image from the draft. The release still serves it.
        with session_scope(learner_http.pg_factory) as session:
            session.get(Asset, asset_id).status = "quarantined"
        draft = owner.get(f"/api/v1/courses/{course['id']}", headers=owner_h)
        patched = owner.patch(
            f"/api/v1/courses/{course['id']}",
            json={
                "modules": [
                    {
                        "id": str(uuid4()),
                        "title": "Start",
                        "position": 0,
                        "lessons": [
                            {
                                "id": course["lesson"],
                                "title": "Intro",
                                "position": 0,
                                # Text only, so the draft is valid and the asset is the only problem.
                                "blocks": [
                                    {
                                        "id": str(uuid4()),
                                        "type": "heading",
                                        "schemaVersion": 1,
                                        "data": {"text": "Text only", "level": 2},
                                    }
                                ],
                            }
                        ],
                    }
                ]
            },
            headers={**owner_h, "If-Match": draft.headers["ETag"]},
        )
        assert patched.status_code == 200, patched.text

        rejected = submit(owner, owner_h, release_id)
        assert rejected.status_code == 422, rejected.text
        body = rejected.json()
        assert body["code"] == "listing_checks_failed"
        assert any(
            "asset" in issue["code"] or "asset" in issue["message"].lower()
            for issue in body["details"]["checks"]
        )
        assert owner.get("/api/v1/catalog/my-listings", headers=owner_h).json()["items"] == []


def _tenant_of(session, user_id):
    from mytutoros.platform.identity.models import Membership

    return session.scalar(select(Membership.tenant_id).where(Membership.user_id == user_id))


def test_unverified_user_cannot_list(learner_http):
    app = learner_http.app()
    owner_email = learner_http.email()
    with TestClient(app) as owner:
        owner_h = learner_http.account(owner, owner_email)
        course = learner_http.course(owner, owner_h)
        release_id = learner_http.publish(owner, owner_h, course)
        set_user(learner_http, owner_email, email_verified=False)

        refused = submit(owner, owner_h, release_id)
        assert refused.status_code == 403, refused.text
        assert refused.json()["code"] == "email_not_verified"


def test_listing_limit_5_per_day(learner_http):
    app = learner_http.app()
    owner_email = learner_http.email()
    with TestClient(app) as owner:
        owner_h = learner_http.account(owner, owner_email)
        releases = [
            learner_http.publish(
                owner, owner_h, learner_http.course(owner, owner_h, title=f"Course {n}")
            )
            for n in range(6)
        ]
        for release_id in releases[:5]:
            assert submit(owner, owner_h, release_id).status_code == 201

        limited = submit(owner, owner_h, releases[5])
        assert limited.status_code == 429, limited.text
        assert limited.json()["code"] == "rate_limited"
        assert limited.json()["details"]["retry_after_seconds"] >= 1


def test_filters_sort_and_rating_follow_reviews(learner_http):
    app = learner_http.app()
    owner_email, learner_email, second_email = (
        learner_http.email(),
        learner_http.email(),
        learner_http.email(),
    )
    with TestClient(app) as owner, TestClient(app) as learner, TestClient(app) as second:
        owner_h = learner_http.account(owner, owner_email)
        learner_h = learner_http.account(learner, learner_email)
        second_h = learner_http.account(second, second_email)

        def list_course(title, topic, level, duration):
            release_id = learner_http.publish(
                owner, owner_h, learner_http.course(owner, owner_h, title=title)
            )
            created = submit(
                owner, owner_h, release_id, topic=topic, level=level, duration_minutes=duration
            )
            assert created.status_code == 201, created.text
            return created.json()["id"], release_id

        alpha, alpha_release = list_course("Alpha math", "Algebra", "beginner", 45)
        bravo, bravo_release = list_course("Bravo physics", "Physics", "advanced", 120)
        charlie, charlie_release = list_course("Charlie algebra", "Algebra", "intermediate", 400)

        enroll(learner, learner_h, alpha_release, "enroll-alpha")
        enroll(learner, learner_h, bravo_release, "enroll-bravo")
        enroll(learner, learner_h, charlie_release, "enroll-charlie")
        enroll(second, second_h, alpha_release, "enroll-alpha-2")

        def review(client, headers, listing_id, rating):
            response = client.post(
                f"/api/v1/catalog/listings/{listing_id}/reviews",
                json={"rating": rating, "text": "Useful"},
                headers=headers,
            )
            assert response.status_code == 201, response.text

        review(learner, learner_h, alpha, 5)
        view = learner.get(f"/api/v1/catalog/listings/{alpha}").json()["listing"]
        assert (view["rating_avg"], view["rating_count"]) == (5.0, 1)
        review(second, second_h, alpha, 4)
        review(learner, learner_h, bravo, 2)
        review(learner, learner_h, charlie, 4)
        view = learner.get(f"/api/v1/catalog/listings/{alpha}").json()["listing"]
        assert (view["rating_avg"], view["rating_count"]) == (4.5, 2)

        def titles(query):
            page = learner.get(f"/api/v1/catalog/listings?{query}")
            assert page.status_code == 200, page.text
            return [item["title"] for item in page.json()["items"]]

        assert titles("topic[]=Algebra&sort=newest") == ["Charlie algebra", "Alpha math"]
        assert titles("level[]=advanced") == ["Bravo physics"]
        assert titles("duration=lt60") == ["Alpha math"]
        assert titles("duration=60to180") == ["Bravo physics"]
        assert titles("duration=180to360") == []
        assert titles("duration=gt360") == ["Charlie algebra"]
        assert sorted(titles("min_rating=4")) == ["Alpha math", "Charlie algebra"]
        assert titles("sort=rating") == ["Alpha math", "Charlie algebra", "Bravo physics"]
        assert titles("sort=popular") == ["Alpha math", "Charlie algebra", "Bravo physics"]
        # Zero means no rating filter. Every listing here is rated, so a threshold of 1 keeps all three.
        assert sorted(titles("min_rating=0")) == ["Alpha math", "Bravo physics", "Charlie algebra"]
        assert sorted(titles("min_rating=1")) == ["Alpha math", "Bravo physics", "Charlie algebra"]
        assert titles("min_rating=4.6") == []
        rejected = learner.get("/api/v1/catalog/listings?level[]=expert")
        assert rejected.status_code == 422, rejected.text


def test_duration_boundaries_and_topic_combination(learner_http):
    app = learner_http.app()
    owner_email, second_email = learner_http.email(), learner_http.email()
    with TestClient(app) as owner, TestClient(app) as second, TestClient(app) as anonymous:
        owner_h = learner_http.account(owner, owner_email)
        second_h = learner_http.account(second, second_email)
        # Each owner may list 5 per day, so the sixth listing comes from the second owner.
        cases = [
            (59, "Algebra"),
            (60, "Algebra"),
            (179, "Physics"),
            (180, "Algebra"),
            (359, "Algebra"),
            (360, "Physics"),
        ]
        for index, (minutes, topic) in enumerate(cases):
            client, headers = (owner, owner_h) if index < 5 else (second, second_h)
            course = learner_http.course(client, headers, title=f"Length {minutes}")
            release_id = learner_http.publish(client, headers, course)
            created = submit(client, headers, release_id, topic=topic, duration_minutes=minutes)
            assert created.status_code == 201, created.text

        def titles(query):
            page = anonymous.get(f"/api/v1/catalog/listings?{query}")
            assert page.status_code == 200, page.text
            return sorted(item["title"] for item in page.json()["items"])

        assert titles("duration=lt60") == ["Length 59"]
        assert titles("duration=60to180") == ["Length 179", "Length 60"]
        assert titles("duration=180to360") == ["Length 180", "Length 359"]
        assert titles("duration=gt360") == ["Length 360"]
        assert titles("topic[]=Algebra&duration=60to180") == ["Length 60"]
        assert titles("topic[]=Algebra&duration=180to360") == ["Length 180", "Length 359"]
        assert titles("topic[]=Physics") == ["Length 179", "Length 360"]


def test_rating_excludes_disabled_and_deleted_reviewers(learner_http):
    app = learner_http.app()
    owner_email = learner_http.email()
    reviewer_emails = {
        name: learner_http.email() for name in ("first", "disabled", "deleted", "last")
    }
    with ExitStack() as stack:
        owner = stack.enter_context(TestClient(app))
        anonymous = stack.enter_context(TestClient(app))
        owner_h = learner_http.account(owner, owner_email)
        clients = {}
        for name, email in reviewer_emails.items():
            client = stack.enter_context(TestClient(app))
            clients[name] = (client, learner_http.account(client, email))
        release_id = learner_http.publish(
            owner, owner_h, learner_http.course(owner, owner_h, title="Reviewed course")
        )
        listing = submit(owner, owner_h, release_id).json()
        for name, (client, headers) in clients.items():
            enroll(client, headers, release_id, f"enroll-{name}")

        def review(name, rating):
            client, headers = clients[name]
            response = client.post(
                f"/api/v1/catalog/listings/{listing['id']}/reviews",
                json={"rating": rating, "text": "Useful"},
                headers=headers,
            )
            assert response.status_code == 201, response.text

        def aggregate():
            view = anonymous.get(f"/api/v1/catalog/listings/{listing['id']}").json()["listing"]
            return view["rating_avg"], view["rating_count"]

        review("first", 5)
        review("disabled", 1)
        assert aggregate() == (3.0, 2)
        set_user(learner_http, reviewer_emails["disabled"], disabled=True)
        # The disabled reviewer's 1 stays stored, but each recalculation skips it.
        review("deleted", 1)
        assert aggregate() == (3.0, 2)
        set_user(learner_http, reviewer_emails["deleted"], deleted_at=utcnow())
        review("last", 4)
        assert aggregate() == (4.5, 2)


def test_foreign_tenant_header_reads_as_anonymous(learner_http):
    app = learner_http.app()
    owner_email, learner_email = learner_http.email(), learner_http.email()
    with TestClient(app) as owner, TestClient(app) as learner:
        owner_h = learner_http.account(owner, owner_email)
        learner_http.account(learner, learner_email)
        listing = submit(
            owner,
            owner_h,
            learner_http.publish(owner, owner_h, learner_http.course(owner, owner_h)),
        ).json()
        # A tenant the signed-in learner does not belong to. Public reads answer as anonymous.
        foreign = {"x-tenant-id": str(uuid4())}
        page = learner.get("/api/v1/catalog/listings", headers=foreign)
        assert page.status_code == 200, page.text
        assert [item["id"] for item in page.json()["items"]] == [listing["id"]]
        detail = learner.get(f"/api/v1/catalog/listings/{listing['id']}", headers=foreign)
        assert detail.status_code == 200, detail.text
        assert "release_id" not in detail.json()["listing"]


def test_listing_limit_is_per_user_and_resets_after_the_window(learner_http):
    app = learner_http.app()
    first_email, second_email = learner_http.email(), learner_http.email()
    with TestClient(app) as first, TestClient(app) as second:
        first_h = learner_http.account(first, first_email)
        second_h = learner_http.account(second, second_email)
        first_id = learner_http.user_id(first_email)
        releases = [
            learner_http.publish(
                first, first_h, learner_http.course(first, first_h, title=f"First {n}")
            )
            for n in range(6)
        ]
        for release_id in releases[:5]:
            assert submit(first, first_h, release_id).status_code == 201
        assert submit(first, first_h, releases[5]).status_code == 429

        other = learner_http.publish(
            second, second_h, learner_http.course(second, second_h, title="Second user")
        )
        assert submit(second, second_h, other).status_code == 201

        # Age the first user's listings past the 24-hour window. Only then may a sixth one fit.
        aged = utcnow() - timedelta(hours=25)
        with session_scope(learner_http.pg_factory) as session:
            for row in session.scalars(
                select(CatalogListing).where(CatalogListing.creator_id == first_id)
            ):
                row.created_at = aged
        assert submit(first, first_h, releases[5]).status_code == 201


def test_spoofed_forwarded_for_from_untrusted_peer_keeps_anonymous_bucket(learner_http):
    app = learner_http.app()
    # Only the configured proxy may set X-Forwarded-For. This peer is not that proxy.
    app.state.settings.trusted_proxy = "10.0.0.1"
    with TestClient(app, client=("203.0.113.91", 50000)) as anonymous:
        for index in range(120):
            spoofed = {"x-forwarded-for": f"198.51.100.{index % 250}"}
            assert anonymous.get("/api/v1/catalog/listings", headers=spoofed).status_code == 200
        limited = anonymous.get(
            "/api/v1/catalog/listings", headers={"x-forwarded-for": "198.51.100.251"}
        )
        assert limited.status_code == 429, limited.text


def test_anonymous_catalog_is_rate_limited_per_ip(learner_http):
    app = learner_http.app()
    with TestClient(app, client=("203.0.113.77", 50000)) as anonymous:
        for _ in range(120):
            assert anonymous.get("/api/v1/catalog/listings").status_code == 200
        limited = anonymous.get("/api/v1/catalog/listings")
        assert limited.status_code == 429, limited.text
        assert limited.json()["details"]["retry_after_seconds"] >= 1


def test_creator_page_unknown_id_is_404_on_every_page(learner_http):
    app = learner_http.app()
    with TestClient(app) as member:
        member_h = learner_http.account(member, learner_http.email())
        missing = str(uuid4())
        assert (
            member.get(f"/api/v1/catalog/creators/{missing}", headers=member_h).status_code == 404
        )
        # A well-formed cursor must not turn the unknown creator into a 500.
        cursor = base64.urlsafe_b64encode(str(uuid4()).encode()).decode().rstrip("=")
        assert (
            member.get(
                f"/api/v1/catalog/creators/{missing}?cursor={cursor}", headers=member_h
            ).status_code
            == 404
        )
