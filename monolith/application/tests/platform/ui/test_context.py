"""GET /ui/context — the shell context contract (09-context-contract.md)."""

from fastapi.testclient import TestClient

PAYLOAD_KEYS = {
    "schema_version",
    "as_of",
    "etag",
    "ttl_seconds",
    "actor",
    "tenant",
    "memberships",
    "capabilities",
    "modes",
    "labels",
    "unsupported",
}


def _get(client):
    return client.get("/api/v1/ui/context")


def test_requires_a_session(learner_http):
    with TestClient(learner_http.app()) as client:
        assert _get(client).status_code == 401


def test_personal_owner_context(learner_http):
    app = learner_http.app()
    with TestClient(app) as client:
        learner_http.account(client, learner_http.email())
        body = _get(client).json()
    assert set(body) == PAYLOAD_KEYS
    assert body["schema_version"] == 1
    assert body["actor"]["email_verified"] is True
    assert body["actor"]["is_operator"] is False
    assert body["tenant"]["kind"] == "personal"
    assert body["tenant"]["role"] == "owner"
    caps = body["capabilities"]
    # A personal owner may draft and, once verified, publish; they never operate.
    assert caps["create"] is True
    assert caps["publish"] is True
    assert caps["learn"] is True
    assert caps["discover"] is True
    assert caps["operate"] is False
    assert caps["commerce_available"] is False
    assert caps["organization"] == {
        "library": False,
        "assignments": False,
        "report": False,
        "manage": False,
    }
    # Agent off in this deployment: honest reason, and no Companion slot.
    assert caps["agent"]["available"] is False
    assert caps["agent"]["reason"] == "disabled"
    modes = {mode["key"]: mode for mode in body["modes"]}
    assert set(modes) == {"learn", "create", "discover"}
    assert [section["key"] for section in modes["learn"]["sections"]] == [
        "today",
        "courses",
        "paths",
        "progress",
    ]
    # The agent home is named for the experience, not the day; key and href stay stable.
    assert modes["learn"]["sections"][0]["label"] == "My tutor"
    assert modes["learn"]["sections"][0]["href"] == "/learn/today"
    assert modes["create"]["sections"][0] == {
        "key": "studio",
        "label": "Studio",
        "href": "/create",
        "population": "my_drafts",
    }
    # Labels are compiled; the client never pluralizes.
    assert body["labels"]["lesson"] == {"one": "Lesson", "other": "Lessons"}
    unsupported = {row["key"]: row["reason"] for row in body["unsupported"]}
    assert unsupported["commerce"] == "not_implemented"
    assert unsupported["anonymous_preview"] == "not_compiled"
    # Privacy: the context carries identity and capability facts only.
    for forbidden in ("answers", "notes", "memory", "enrollments", "progress"):
        assert forbidden not in body


def test_agent_available_does_not_add_a_rail_section(learner_http):
    class Gateway:
        def status(self):
            return {"available": True, "reason": None, "model": "test-model"}

    app = learner_http.app()
    app.state.agent_gateway = Gateway()
    with TestClient(app) as client:
        learner_http.account(client, learner_http.email())
        body = _get(client).json()
    learn = next(mode for mode in body["modes"] if mode["key"] == "learn")
    assert [section["key"] for section in learn["sections"]] == [
        "today",
        "courses",
        "paths",
        "progress",
    ]
    assert body["capabilities"]["agent"]["available"] is True
    assert body["capabilities"]["agent"]["reason"] is None


def test_etag_changes_with_catalog_revision(learner_http, monkeypatch):
    from mytutoros.platform.ui import catalog

    assert catalog.CATALOG_REVISION == 4
    with TestClient(learner_http.app()) as client:
        learner_http.account(client, learner_http.email())
        before = _get(client).headers["ETag"]
        # Patch to a revision the client cannot already hold, whatever the constant is.
        monkeypatch.setattr(catalog, "CATALOG_REVISION", catalog.CATALOG_REVISION + 1)
        after = _get(client).headers["ETag"]
    assert after != before


def test_conditional_get_returns_304(learner_http):
    with TestClient(learner_http.app()) as client:
        learner_http.account(client, learner_http.email())
        first = _get(client)
        assert first.status_code == 200
        etag = first.headers["ETag"]
        revalidated = client.get("/api/v1/ui/context", headers={"If-None-Match": etag})
        assert revalidated.status_code == 304
        assert revalidated.headers["ETag"] == etag
        assert revalidated.text == ""
        # A weak tag matches too (RFC 7232).
        weak = client.get("/api/v1/ui/context", headers={"If-None-Match": f"W/{etag}"})
        assert weak.status_code == 304


def test_unknown_tenant_header_falls_back(learner_http):
    with TestClient(learner_http.app()) as client:
        learner_http.account(client, learner_http.email())
        session_tenant = _get(client).json()["tenant"]["id"]
        fallback = client.get(
            "/api/v1/ui/context", headers={"X-Tenant-ID": "00000000-0000-0000-0000-000000000000"}
        )
        assert fallback.status_code == 200
        assert fallback.json()["tenant"]["id"] == session_tenant


def test_operator_gets_the_operate_mode(learner_http):
    email = learner_http.email()
    with TestClient(learner_http.app()) as client:
        learner_http.account(client, email)
        learner_http.make_operator(email)
        body = _get(client).json()
    assert body["actor"]["is_operator"] is True
    assert body["capabilities"]["operate"] is True
    modes = {mode["key"] for mode in body["modes"]}
    assert "operate" in modes
    operate = next(mode for mode in body["modes"] if mode["key"] == "operate")
    assert operate["sections"][0]["href"] == "/operator"


def test_organization_owner_sees_org_capabilities(learner_http):
    headers = None
    with TestClient(learner_http.app()) as client:
        email = learner_http.email()
        headers = learner_http.account(client, email)
        created = client.post("/api/v1/workspaces", json={"name": "Northwind"}, headers=headers)
        assert created.status_code == 201, created.text
        org_id = created.json()["id"]
        switched = client.post(
            "/api/v1/workspaces/switch", json={"tenant_id": org_id}, headers=headers
        )
        assert switched.status_code == 200, switched.text
        body = _get(client).json()
    assert body["tenant"]["kind"] == "organization"
    assert body["tenant"]["role"] == "owner"
    assert body["capabilities"]["organization"] == {
        "library": True,
        "assignments": True,
        "report": True,
        "manage": True,
    }
    learn = next(mode for mode in body["modes"] if mode["key"] == "learn")
    assert learn["sections"][-1] == {
        "key": "organization",
        "label": "Organization",
        "href": "/organizations",
        "population": "organization",
    }


def test_organization_learner_has_no_org_capabilities(learner_http):
    from mytutoros.platform.database import session_scope
    from mytutoros.platform.identity.models import Membership

    with TestClient(learner_http.app()) as client:
        owner_email = learner_http.email()
        owner_headers = learner_http.account(client, owner_email)
        created = client.post(
            "/api/v1/workspaces", json={"name": "Northwind"}, headers=owner_headers
        )
        assert created.status_code == 201, created.text
        org_id = created.json()["id"]
        # A second account joins the organization with the learner role.
        member_email = learner_http.email()
        learner_http.account(client, member_email)
        member_id = learner_http.user_id(member_email)
        with session_scope(learner_http.pg_factory) as session:
            session.add(Membership(user_id=member_id, tenant_id=org_id, role="learner"))
        member_csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        switched = client.post(
            "/api/v1/workspaces/switch",
            json={"tenant_id": org_id},
            headers={**learner_http.ORIGIN, "X-CSRF-Token": member_csrf},
        )
        assert switched.status_code == 200, switched.text
        body = _get(client).json()
    assert body["tenant"]["role"] == "learner"
    assert body["capabilities"]["organization"] == {
        "library": False,
        "assignments": False,
        "report": False,
        "manage": False,
    }
    assert body["capabilities"]["create"] is False
    learn = next(mode for mode in body["modes"] if mode["key"] == "learn")
    assert all(section["key"] != "organization" for section in learn["sections"])


def test_membership_list_is_not_a_permission_source(learner_http):
    """Memberships carry display facts only; capabilities come from the active role."""
    with TestClient(learner_http.app()) as client:
        learner_http.account(client, learner_http.email())
        body = _get(client).json()
    assert body["memberships"][0]["role"] == "owner"
    for row in body["memberships"]:
        assert set(row) == {"tenant_id", "name", "kind", "role"}
