"""Operator curation: featured listings, collections and organization public profiles.

Every public read is anonymous-safe and filters to approved listings. Only operators edit
featured items and collections; an organization profile is also manageable by that
organization's own owner/admin.
"""

from uuid import uuid4

from fastapi.testclient import TestClient

LISTING = {"category": "math", "language": "en", "topic": "Algebra", "level": "beginner"}


def submit(client, headers, release_id, **fields):
    return client.post(
        "/api/v1/catalog/listings",
        json={**LISTING, "release_id": release_id, **fields},
        headers=headers,
    )


def new_listing(learner_http, client, headers, title):
    course = learner_http.course(client, headers, title=title)
    release_id = learner_http.publish(client, headers, course)
    response = submit(client, headers, release_id)
    assert response.status_code == 201, response.text
    return response.json()


def suspend(client, operator_headers, listing_id):
    response = client.post(
        f"/api/v1/platform-admin/listings/{listing_id}/decision",
        json={"decision": "suspend", "reason": "Policy"},
        headers=operator_headers,
    )
    assert response.status_code == 200, response.text


def tenant_id(client, headers):
    return client.get("/api/v1/auth/session", headers=headers).json()["tenant"]["id"]


def test_featured_requires_operator_and_only_approved_listings(learner_http):
    app = learner_http.app()
    owner_email, other_email, operator_email = (
        learner_http.email(),
        learner_http.email(),
        learner_http.email(),
    )
    with (
        TestClient(app) as owner,
        TestClient(app) as other,
        TestClient(app) as operator,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        other_h = learner_http.account(other, other_email)
        operator_h = learner_http.account(operator, operator_email)
        learner_http.make_operator(operator_email)
        first = new_listing(learner_http, owner, owner_h, "First featured")
        second = new_listing(learner_http, owner, owner_h, "Second featured")

        refused = other.put(
            "/api/v1/platform-admin/catalog/featured",
            json={"listing_ids": [first["id"]]},
            headers=other_h,
        )
        assert refused.status_code == 403 and refused.json()["code"] == "forbidden"
        assert (
            other.get("/api/v1/platform-admin/catalog/featured", headers=other_h).status_code == 403
        )

        unknown = operator.put(
            "/api/v1/platform-admin/catalog/featured",
            json={"listing_ids": [str(uuid4())]},
            headers=operator_h,
        )
        assert unknown.status_code == 422 and unknown.json()["code"] == "validation_error"

        replaced = operator.put(
            "/api/v1/platform-admin/catalog/featured",
            json={"listing_ids": [first["id"], second["id"]]},
            headers=operator_h,
        )
        assert replaced.status_code == 200, replaced.text
        assert [row["listing"]["id"] for row in replaced.json()["items"]] == [
            first["id"],
            second["id"],
        ]

        page = anonymous.get("/api/v1/catalog/featured?limit=1")
        assert page.status_code == 200, page.text
        assert [row["listing"]["id"] for row in page.json()["items"]] == [first["id"]]
        cursor = page.json()["next_cursor"]
        assert cursor
        next_page = anonymous.get(f"/api/v1/catalog/featured?limit=1&cursor={cursor}")
        assert [row["listing"]["id"] for row in next_page.json()["items"]] == [second["id"]]
        assert next_page.json()["next_cursor"] is None

        # A suspended listing leaves the public panel even while the operator row remains.
        suspend(operator, operator_h, first["id"])
        page = anonymous.get("/api/v1/catalog/featured")
        assert [row["listing"]["id"] for row in page.json()["items"]] == [second["id"]]
        admin = operator.get("/api/v1/platform-admin/catalog/featured")
        assert admin.status_code == 200
        assert [row["listing"]["state"] for row in admin.json()["items"]] == [
            "suspended",
            "approved",
        ]

        # Admin list cursor.
        admin_page = operator.get("/api/v1/platform-admin/catalog/featured?limit=1").json()
        assert len(admin_page["items"]) == 1 and admin_page["next_cursor"]
        admin_tail = operator.get(
            f"/api/v1/platform-admin/catalog/featured?limit=1&cursor={admin_page['next_cursor']}"
        ).json()
        assert [row["listing"]["id"] for row in admin_tail["items"]] == [second["id"]]


def test_collections_create_reorder_publish_and_public_read(learner_http):
    app = learner_http.app()
    owner_email, stranger_email, operator_email = (
        learner_http.email(),
        learner_http.email(),
        learner_http.email(),
    )
    with (
        TestClient(app) as owner,
        TestClient(app) as stranger,
        TestClient(app) as operator,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        stranger_h = learner_http.account(stranger, stranger_email)
        operator_h = learner_http.account(operator, operator_email)
        learner_http.make_operator(operator_email)
        first = new_listing(learner_http, owner, owner_h, "Collection one")
        second = new_listing(learner_http, owner, owner_h, "Collection two")

        refused = stranger.post(
            "/api/v1/platform-admin/catalog/collections",
            json={"slug": "curated", "title": "Curated"},
            headers=stranger_h,
        )
        assert refused.status_code == 403
        assert (
            stranger.get(
                "/api/v1/platform-admin/catalog/collections", headers=stranger_h
            ).status_code
            == 403
        )

        created = operator.post(
            "/api/v1/platform-admin/catalog/collections",
            json={"slug": "curated", "title": "Curated", "description": "Picked"},
            headers=operator_h,
        )
        assert created.status_code == 201, created.text
        collection_id = created.json()["id"]
        assert created.json()["published"] is False

        # A draft collection is not public.
        assert anonymous.get("/api/v1/catalog/collections").json()["items"] == []
        assert anonymous.get("/api/v1/catalog/collections/curated").status_code == 404

        reordered = operator.put(
            f"/api/v1/platform-admin/catalog/collections/{collection_id}/items",
            json={"listing_ids": [second["id"], first["id"]]},
            headers=operator_h,
        )
        assert reordered.status_code == 200, reordered.text
        stranger_reorder = stranger.put(
            f"/api/v1/platform-admin/catalog/collections/{collection_id}/items",
            json={"listing_ids": [first["id"]]},
            headers=stranger_h,
        )
        assert stranger_reorder.status_code == 403

        published = operator.post(
            f"/api/v1/platform-admin/catalog/collections/{collection_id}/publish",
            headers=operator_h,
        )
        assert published.status_code == 200 and published.json()["published"] is True
        assert (
            stranger.post(
                f"/api/v1/platform-admin/catalog/collections/{collection_id}/publish",
                headers=stranger_h,
            ).status_code
            == 403
        )
        assert (
            stranger.post(
                f"/api/v1/platform-admin/catalog/collections/{collection_id}/unpublish",
                headers=stranger_h,
            ).status_code
            == 403
        )

        page = anonymous.get("/api/v1/catalog/collections")
        assert [row["slug"] for row in page.json()["items"]] == ["curated"]
        detail = anonymous.get("/api/v1/catalog/collections/curated?limit=1")
        assert detail.status_code == 200, detail.text
        first_page = detail.json()
        assert first_page["collection"]["item_count"] == 2
        assert [row["id"] for row in first_page["items"]] == [second["id"]]
        assert "release_id" not in first_page["items"][0]
        rest = anonymous.get(
            f"/api/v1/catalog/collections/curated?limit=1&cursor={first_page['next_cursor']}"
        ).json()
        assert [row["id"] for row in rest["items"]] == [first["id"]]

        patched = operator.patch(
            f"/api/v1/platform-admin/catalog/collections/{collection_id}",
            json={"title": "Curated picks"},
            headers=operator_h,
        )
        assert patched.status_code == 200 and patched.json()["title"] == "Curated picks"
        assert (
            stranger.patch(
                f"/api/v1/platform-admin/catalog/collections/{collection_id}",
                json={"title": "Theirs"},
                headers=stranger_h,
            ).status_code
            == 403
        )

        assert anonymous.get("/api/v1/catalog/collections/missing").status_code == 404
        assert (
            operator.patch(
                f"/api/v1/platform-admin/catalog/collections/{uuid4()}",
                json={"title": "Missing"},
                headers=operator_h,
            ).status_code
            == 404
        )

        # A taken-down listing cannot be curated and disappears from a live collection.
        suspend(operator, operator_h, second["id"])
        rejected = operator.put(
            f"/api/v1/platform-admin/catalog/collections/{collection_id}/items",
            json={"listing_ids": [second["id"]]},
            headers=operator_h,
        )
        assert rejected.status_code == 422
        live = anonymous.get("/api/v1/catalog/collections/curated").json()
        assert [row["id"] for row in live["items"]] == [first["id"]]
        assert live["collection"]["item_count"] == 1
        assert "Collection two" not in anonymous.get("/api/v1/catalog/collections/curated").text

        # A second collection gives the public list a cursor.
        other = operator.post(
            "/api/v1/platform-admin/catalog/collections",
            json={"slug": "later", "title": "Later"},
            headers=operator_h,
        )
        assert other.status_code == 201
        operator.post(
            f"/api/v1/platform-admin/catalog/collections/{other.json()['id']}/publish",
            headers=operator_h,
        )
        listed = anonymous.get("/api/v1/catalog/collections?limit=1").json()
        assert len(listed["items"]) == 1 and listed["next_cursor"]
        tail = anonymous.get(
            f"/api/v1/catalog/collections?limit=1&cursor={listed['next_cursor']}"
        ).json()
        assert [row["slug"] for row in tail["items"]] == ["later"]

        # The collection's own position controls its place in the public list.
        operator.patch(
            f"/api/v1/platform-admin/catalog/collections/{collection_id}",
            json={"position": 5},
            headers=operator_h,
        )
        reordered = anonymous.get("/api/v1/catalog/collections").json()
        assert [row["slug"] for row in reordered["items"]] == ["later", "curated"]

        admin_page = operator.get("/api/v1/platform-admin/catalog/collections?limit=1").json()
        assert len(admin_page["items"]) == 1 and admin_page["next_cursor"]
        admin_tail = operator.get(
            f"/api/v1/platform-admin/catalog/collections?limit=1&cursor={admin_page['next_cursor']}"
        ).json()
        assert [row["slug"] for row in admin_tail["items"]] == ["curated"]

        # A collection can be deleted; only an operator may do it.
        assert (
            stranger.delete(
                f"/api/v1/platform-admin/catalog/collections/{other.json()['id']}",
                headers=stranger_h,
            ).status_code
            == 403
        )
        deleted = operator.delete(
            f"/api/v1/platform-admin/catalog/collections/{other.json()['id']}",
            headers=operator_h,
        )
        assert deleted.status_code == 200 and deleted.json() == {"deleted": True}
        assert anonymous.get("/api/v1/catalog/collections/later").status_code == 404
        assert (
            operator.patch(
                f"/api/v1/platform-admin/catalog/collections/{other.json()['id']}",
                json={"title": "Gone"},
                headers=operator_h,
            ).status_code
            == 404
        )
        assert (
            operator.delete(
                f"/api/v1/platform-admin/catalog/collections/{uuid4()}", headers=operator_h
            ).status_code
            == 404
        )


def test_organization_profile_public_and_scoped_management(learner_http):
    app = learner_http.app()
    owner_email, stranger_email, operator_email = (
        learner_http.email(),
        learner_http.email(),
        learner_http.email(),
    )
    with (
        TestClient(app) as owner,
        TestClient(app) as stranger,
        TestClient(app) as operator,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        stranger_h = learner_http.account(stranger, stranger_email)
        operator_h = learner_http.account(operator, operator_email)
        learner_http.make_operator(operator_email)
        org = owner.post("/api/v1/organizations", json={"name": "Algebra Academy"}, headers=owner_h)
        assert org.status_code == 200, org.text
        org_id = org.json()["id"]
        org_h = {**owner_h, "X-Tenant-ID": org_id}

        # A non-member, another tenant's admin and a personal tenant are all refused.
        assert (
            stranger.put(
                f"/api/v1/platform-admin/catalog/organizations/{org_id}",
                json={"slug": "algebra-academy", "display_name": "Algebra Academy"},
                headers=stranger_h,
            ).status_code
            == 403
        )
        assert (
            owner.put(
                f"/api/v1/platform-admin/catalog/organizations/{tenant_id(owner, owner_h)}",
                json={"slug": "own-personal", "display_name": "Personal"},
                headers=owner_h,
            ).status_code
            == 422
        )
        assert (
            stranger.get(
                "/api/v1/platform-admin/catalog/organizations", headers=stranger_h
            ).status_code
            == 403
        )

        saved = owner.put(
            f"/api/v1/platform-admin/catalog/organizations/{org_id}",
            json={
                "slug": "algebra-academy",
                "display_name": "Algebra Academy",
                "description": "We teach algebra",
                "website_url": "https://example.test",
                "published": True,
            },
            headers=org_h,
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["tenant_id"] == org_id

        # Two approved organization listings and one from another tenant.
        first = new_listing(learner_http, owner, org_h, "Org course one")
        second = new_listing(learner_http, owner, org_h, "Org course two")
        foreign = new_listing(learner_http, stranger, stranger_h, "Foreign course")

        profile = anonymous.get("/api/v1/organizations/algebra-academy/public?limit=1")
        assert profile.status_code == 200, profile.text
        body = profile.json()
        assert body["organization"]["display_name"] == "Algebra Academy"
        assert body["organization"]["website_url"] == "https://example.test"
        assert "tenant_id" not in body["organization"]
        assert len(body["items"]) == 1
        assert "release_id" not in body["items"][0]
        rest = anonymous.get(
            f"/api/v1/organizations/algebra-academy/public?limit=1&cursor={body['next_cursor']}"
        ).json()
        seen = {row["id"] for row in body["items"] + rest["items"]}
        assert seen == {first["id"], second["id"]}
        assert foreign["id"] not in profile.text

        # A taken-down organization listing leaves the public profile.
        suspend(operator, operator_h, first["id"])
        profile = anonymous.get("/api/v1/organizations/algebra-academy/public").json()
        assert [row["id"] for row in profile["items"]] == [second["id"]]

        assert (
            stranger.put(
                f"/api/v1/platform-admin/catalog/organizations/{org_id}/profile",
                json={"slug": "algebra-academy", "display_name": "Hijacked"},
                headers=stranger_h,
            ).status_code
            == 403
        )
        # An operator may manage any organization; unpublishing hides the profile. The
        # documented /profile alias is the same operation as the short route.
        unreachable = operator.put(
            f"/api/v1/platform-admin/catalog/organizations/{org_id}/profile",
            json={
                "slug": "algebra-academy",
                "display_name": "Algebra Academy",
                "published": False,
            },
            headers=operator_h,
        )
        assert unreachable.status_code == 200
        assert anonymous.get("/api/v1/organizations/algebra-academy/public").status_code == 404
        assert anonymous.get("/api/v1/organizations/missing/public").status_code == 404

        # Admin list cursor across two organization profiles (the operator's own org is second).
        other_org = stranger.post(
            "/api/v1/organizations", json={"name": "Other Org"}, headers=stranger_h
        ).json()["id"]
        operator.put(
            f"/api/v1/platform-admin/catalog/organizations/{other_org}",
            json={"slug": "other-org", "display_name": "Other Org", "published": True},
            headers=operator_h,
        )
        admin_page = operator.get("/api/v1/platform-admin/catalog/organizations?limit=1").json()
        assert len(admin_page["items"]) == 1 and admin_page["next_cursor"]
        admin_tail = operator.get(
            f"/api/v1/platform-admin/catalog/organizations?limit=1"
            f"&cursor={admin_page['next_cursor']}"
        ).json()
        assert len(admin_tail["items"]) == 1
        assert {row["slug"] for row in admin_page["items"] + admin_tail["items"]} == {
            "algebra-academy",
            "other-org",
        }


def test_takedown_through_moderation_removes_featured_and_collection_entries(learner_http):
    app = learner_http.app()
    owner_email, reporter_email, operator_email = (
        learner_http.email(),
        learner_http.email(),
        learner_http.email(),
    )
    with (
        TestClient(app) as owner,
        TestClient(app) as reporter,
        TestClient(app) as operator,
        TestClient(app) as anonymous,
    ):
        owner_h = learner_http.account(owner, owner_email)
        reporter_h = learner_http.account(reporter, reporter_email)
        operator_h = learner_http.account(operator, operator_email)
        learner_http.make_operator(operator_email)
        listing = new_listing(learner_http, owner, owner_h, "Reported course")

        operator.put(
            "/api/v1/platform-admin/catalog/featured",
            json={"listing_ids": [listing["id"]]},
            headers=operator_h,
        )
        collection = operator.post(
            "/api/v1/platform-admin/catalog/collections",
            json={"slug": "reported", "title": "Reported"},
            headers=operator_h,
        ).json()
        operator.put(
            f"/api/v1/platform-admin/catalog/collections/{collection['id']}/items",
            json={"listing_ids": [listing["id"]]},
            headers=operator_h,
        )
        operator.post(
            f"/api/v1/platform-admin/catalog/collections/{collection['id']}/publish",
            headers=operator_h,
        )
        assert [
            row["listing"]["id"]
            for row in anonymous.get("/api/v1/catalog/featured").json()["items"]
        ] == [listing["id"]]
        assert (
            anonymous.get("/api/v1/catalog/collections/reported").json()["collection"]["item_count"]
            == 1
        )

        report = reporter.post(
            "/api/v1/moderation/reports",
            json={
                "listing_id": listing["id"],
                "reason": "unsafe",
                "description": "This course is unsafe",
            },
            headers=reporter_h,
        )
        assert report.status_code == 201, report.text
        resolved = operator.post(
            f"/api/v1/platform-admin/reports/{report.json()['id']}/decision",
            json={"decision": "takedown", "reason": "Confirmed unsafe"},
            headers=operator_h,
        )
        assert resolved.status_code == 200, resolved.text

        assert anonymous.get("/api/v1/catalog/featured").json()["items"] == []
        detail = anonymous.get("/api/v1/catalog/collections/reported").json()
        assert detail["items"] == []
        assert detail["collection"]["item_count"] == 0
        assert anonymous.get(f"/api/v1/catalog/listings/{listing['id']}").status_code == 404


def test_curation_writes_are_visible_in_the_operator_audit_list(learner_http):
    app = learner_http.app()
    owner_email, operator_email = learner_http.email(), learner_http.email()
    with (
        TestClient(app) as owner,
        TestClient(app) as operator,
    ):
        owner_h = learner_http.account(owner, owner_email)
        operator_h = learner_http.account(operator, operator_email)
        learner_http.make_operator(operator_email)
        operator_id = operator.get("/api/v1/auth/session", headers=operator_h).json()["user"]["id"]
        listing = new_listing(learner_http, owner, owner_h, "Audited course")
        org_id = owner.post(
            "/api/v1/organizations", json={"name": "Audit Org"}, headers=owner_h
        ).json()["id"]

        operator.put(
            "/api/v1/platform-admin/catalog/featured",
            json={"listing_ids": [listing["id"]]},
            headers=operator_h,
        )
        collection = operator.post(
            "/api/v1/platform-admin/catalog/collections",
            json={"slug": "audited", "title": "Audited"},
            headers=operator_h,
        ).json()
        operator.post(
            f"/api/v1/platform-admin/catalog/collections/{collection['id']}/publish",
            headers=operator_h,
        )
        operator.put(
            f"/api/v1/platform-admin/catalog/organizations/{org_id}/profile",
            json={"slug": "audit-org", "display_name": "Audit Org", "published": True},
            headers=operator_h,
        )

        rows, cursor = [], None
        for _ in range(10):
            suffix = f"&cursor={cursor}" if cursor else ""
            page = operator.get(f"/api/v1/platform-admin/audit?limit=2{suffix}")
            assert page.status_code == 200, page.text
            rows.extend(page.json()["items"])
            cursor = page.json()["next_cursor"]
            if cursor is None:
                break
        actions = {(row["source"], row["action"]) for row in rows}
        assert {
            ("curation", "featured.replaced"),
            ("curation", "collection.created"),
            ("curation", "collection.published"),
            ("curation", "organization.profile_upserted"),
        } <= actions
        curation = [row for row in rows if row["source"] == "curation"]
        assert curation and all(row["actor_id"] == operator_id for row in curation)
        assert all(row["created_at"] for row in curation)


def test_unpublished_collection_slug_is_404_for_non_operators(learner_http):
    app = learner_http.app()
    stranger_email, operator_email = learner_http.email(), learner_http.email()
    with (
        TestClient(app) as stranger,
        TestClient(app) as operator,
        TestClient(app) as anonymous,
    ):
        stranger_h = learner_http.account(stranger, stranger_email)
        operator_h = learner_http.account(operator, operator_email)
        learner_http.make_operator(operator_email)
        created = operator.post(
            "/api/v1/platform-admin/catalog/collections",
            json={"slug": "draft-only", "title": "Draft only"},
            headers=operator_h,
        )
        assert created.status_code == 201, created.text

        # A signed-in non-operator sees the same 404 as anonymous: no slug existence oracle.
        refused = stranger.get("/api/v1/catalog/collections/draft-only", headers=stranger_h)
        assert refused.status_code == 404, refused.text
        assert refused.json()["code"] == "not_found"
        assert anonymous.get("/api/v1/catalog/collections/draft-only").status_code == 404
        # Operators keep draft access.
        assert operator.get("/api/v1/catalog/collections/draft-only").status_code == 200

        published = operator.post(
            f"/api/v1/platform-admin/catalog/collections/{created.json()['id']}/publish",
            headers=operator_h,
        )
        assert published.status_code == 200, published.text
        assert (
            stranger.get("/api/v1/catalog/collections/draft-only", headers=stranger_h).status_code
            == 200
        )
