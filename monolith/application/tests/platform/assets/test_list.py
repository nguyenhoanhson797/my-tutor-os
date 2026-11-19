"""Asset listing (Task 0.5): own approved and pending assets, never another user's."""

from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.database import session_scope
from mytutoros.platform.identity.models import Membership, Tenant
from mytutoros.platform.identity.service import signup


def _tenant_of(learner_http, user_id):
    with session_scope(learner_http.pg_factory) as session:
        return session.scalar(select(Membership.tenant_id).where(Membership.user_id == user_id))


def _organization_of(learner_http, user_id, name="Org", role="owner"):
    with session_scope(learner_http.pg_factory) as session:
        tenant = Tenant(name=name, kind="organization")
        session.add(tenant)
        session.flush()
        session.add(Membership(user_id=user_id, tenant_id=tenant.id, role=role))
        tenant_id = tenant.id
    return tenant_id


def _add_asset(
    learner_http,
    *,
    owner_id,
    tenant_id,
    status="approved",
    mime_type="image/png",
    parent_kind=None,
    parent_id=None,
):
    with session_scope(learner_http.pg_factory) as session:
        asset = Asset(
            id=uuid4(),
            tenant_id=tenant_id,
            owner_id=owner_id,
            object_key=f"test/{uuid4()}",
            filename="asset.png",
            mime_type=mime_type,
            size_bytes=16,
            sha256="b" * 64,
            status=status,
            parent_kind=parent_kind,
            parent_id=parent_id,
        )
        session.add(asset)
        session.flush()
        asset_id = asset.id
    return str(asset_id)


def test_asset_list_returns_only_the_callers_listable_assets(learner_http):
    with TestClient(learner_http.app()) as client:
        email = learner_http.email()
        headers = learner_http.account(client, email)
        user_id = learner_http.user_id(email)
        tenant_id = _tenant_of(learner_http, user_id)
        approved = _add_asset(learner_http, owner_id=user_id, tenant_id=tenant_id)
        pending = _add_asset(
            learner_http,
            owner_id=user_id,
            tenant_id=tenant_id,
            status="quarantined",
            mime_type="text/plain",
        )
        rejected = _add_asset(
            learner_http, owner_id=user_id, tenant_id=tenant_id, status="rejected"
        )
        with session_scope(learner_http.pg_factory) as session:
            other, _ = signup(session, f"{uuid4()}@test.invalid", "Strong-password-482!", "Other")
            other_id = other.id
        foreign_owner = _add_asset(learner_http, owner_id=other_id, tenant_id=tenant_id)
        response = client.get("/api/v1/assets", params={"mine": "true"}, headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    items = {item["id"]: item for item in body["items"]}
    assert set(items) == {approved, pending}
    assert rejected not in items
    assert foreign_owner not in items
    assert items[approved]["status"] == "approved"
    assert items[approved]["url"] == f"/api/v1/assets/{approved}/content"
    assert items[pending]["status"] == "pending"
    assert items[pending]["url"] is None
    assert body["next_cursor"] is None


def test_asset_list_requires_a_scope(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        response = client.get("/api/v1/assets", headers=headers)
    assert response.status_code == 422, response.text


def test_asset_list_can_filter_by_course_and_is_tenant_isolated(learner_http):
    with TestClient(learner_http.app()) as client:
        email = learner_http.email()
        headers = learner_http.account(client, email)
        user_id = learner_http.user_id(email)
        tenant_id = _tenant_of(learner_http, user_id)
        course = learner_http.course(client, headers)
        course_asset = _add_asset(
            learner_http,
            owner_id=user_id,
            tenant_id=tenant_id,
            parent_kind="course",
            parent_id=UUID(course["id"]),
        )
        _add_asset(learner_http, owner_id=user_id, tenant_id=tenant_id)
        response = client.get(
            "/api/v1/assets",
            params={"course_id": course["id"], "mine": "true"},
            headers=headers,
        )
        client.cookies.clear()
        outsider_headers = learner_http.account(client, learner_http.email())
        hidden = client.get(
            "/api/v1/assets",
            params={"course_id": course["id"], "mine": "true"},
            headers=outsider_headers,
        )
    assert response.status_code == 200, response.text
    items = [item["id"] for item in response.json()["items"]]
    assert items == [course_asset]
    assert hidden.status_code == 404, hidden.text


def test_organization_tenant_assets_are_listed_for_members_and_tenant_scoped(learner_http):
    app = learner_http.app()
    with TestClient(app) as owner, TestClient(app) as outsider:
        owner_email = learner_http.email()
        owner_headers = learner_http.account(owner, owner_email)
        owner_id = learner_http.user_id(owner_email)
        personal_tenant = _tenant_of(learner_http, owner_id)
        organization = _organization_of(learner_http, owner_id)
        organization_headers = {**owner_headers, "X-Tenant-ID": str(organization)}

        approved = _add_asset(learner_http, owner_id=None, tenant_id=organization)
        pending = _add_asset(
            learner_http,
            owner_id=None,
            tenant_id=organization,
            status="quarantined",
            mime_type="text/plain",
        )
        # A personal asset is not part of the organization library.
        personal = _add_asset(learner_http, owner_id=owner_id, tenant_id=personal_tenant)
        course = learner_http.course(owner, organization_headers)
        bound = _add_asset(
            learner_http,
            owner_id=None,
            tenant_id=organization,
            parent_kind="course",
            parent_id=UUID(course["id"]),
        )
        mine = owner.get("/api/v1/assets", params={"mine": "true"}, headers=organization_headers)
        by_course = owner.get(
            "/api/v1/assets",
            params={"course_id": course["id"], "mine": "true"},
            headers=organization_headers,
        )

        outsider_email = learner_http.email()
        outsider_headers = learner_http.account(outsider, outsider_email)
        outsider_id = learner_http.user_id(outsider_email)
        foreign_organization = _organization_of(learner_http, outsider_id, name="Foreign")
        foreign_asset = _add_asset(learner_http, owner_id=None, tenant_id=foreign_organization)
        foreign = outsider.get(
            "/api/v1/assets",
            params={"mine": "true"},
            headers={**outsider_headers, "X-Tenant-ID": str(foreign_organization)},
        )

    assert mine.status_code == 200, mine.text
    mine_items = {item["id"]: item for item in mine.json()["items"]}
    assert set(mine_items) == {approved, pending, bound}
    assert personal not in mine_items
    assert mine_items[pending]["status"] == "pending"
    assert mine_items[pending]["url"] is None
    assert by_course.status_code == 200, by_course.text
    assert [item["id"] for item in by_course.json()["items"]] == [bound]
    assert foreign.status_code == 200, foreign.text
    foreign_ids = {item["id"] for item in foreign.json()["items"]}
    assert foreign_ids == {foreign_asset}
    assert approved not in foreign_ids


def test_asset_list_paginates_and_rejects_an_invalid_cursor(learner_http):
    with TestClient(learner_http.app()) as client:
        email = learner_http.email()
        headers = learner_http.account(client, email)
        user_id = learner_http.user_id(email)
        tenant_id = _tenant_of(learner_http, user_id)
        ids = {_add_asset(learner_http, owner_id=user_id, tenant_id=tenant_id) for _ in range(3)}
        first = client.get("/api/v1/assets", params={"mine": "true", "limit": 2}, headers=headers)
        assert first.status_code == 200, first.text
        first_body = first.json()
        assert len(first_body["items"]) == 2
        assert first_body["next_cursor"]
        second = client.get(
            "/api/v1/assets",
            params={"mine": "true", "limit": 2, "cursor": first_body["next_cursor"]},
            headers=headers,
        )
        invalid = client.get(
            "/api/v1/assets",
            params={"mine": "true", "cursor": "not-a-cursor"},
            headers=headers,
        )
    assert second.status_code == 200, second.text
    second_body = second.json()
    assert len(second_body["items"]) == 1
    assert second_body["next_cursor"] is None
    assert {item["id"] for item in first_body["items"] + second_body["items"]} == ids
    assert invalid.status_code == 422, invalid.text
