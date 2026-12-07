"""The invite-only sign-up flow over HTTP, on a real schema.

These pin the wire shapes the web will code against in phase 2: the 403 the stranger sees,
the operator surface that manages the rows, the stamp that turns "invited" into a product
fact, and the rule that a taken address is answered exactly as before, gate or no gate.
"""

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.identity.models import SignupAllowlist, User
from mytutoros.platform.identity.service import signup

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"


@pytest.fixture
def app(pg_factory, tmp_path, _schema):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    return create_app(
        PlatformSettings(
            signup_mode="invite_only",
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
        ),
        session_factory=pg_factory,
    )


@pytest.fixture
def _schema(pg_factory):
    with pg_factory() as session:
        SignupAllowlist.__table__.create(session.get_bind(), checkfirst=True)


def _csrf(client):
    return {**ORIGIN, "X-CSRF-Token": client.get("/api/v1/auth/session").json()["csrf_token"]}


def _login(client, headers, email):
    response = client.post(
        "/api/v1/auth/login", json={"email": email, "password": PASSWORD}, headers=headers
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _signup(client, headers, email):
    response = client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Sign Up",
            "age_confirmed": True,
        },
        headers=headers,
    )
    if response.status_code == 201:
        headers = {**headers, "X-CSRF-Token": response.json()["csrf_token"]}
    return response, headers


def _make_operator(pg_factory, email):
    with pg_factory() as session:
        user, _tenant = signup(session, email, PASSWORD, "Ops")
        user.is_operator = True
        session.commit()
        return user.email


def test_a_stranger_is_refused_and_an_invite_opens_the_door(app, pg_factory, _schema):
    with TestClient(app) as client:
        headers = _csrf(client)
        refused, headers = _signup(client, headers, "stranger@example.test")
        assert refused.status_code == 403, refused.text
        assert refused.json()["code"] == "signup_not_invited"

        operator = _make_operator(pg_factory, "operator@example.test")
        headers = _login(client, headers, operator)

        added = client.post(
            "/api/v1/platform-admin/signup-allowlist",
            json={"email": "Invited@Example.test", "note": "wave 1"},
            headers=headers,
        )
        assert added.status_code == 201, added.text
        assert added.json()["created"] is True
        assert added.json()["email"] == "invited@example.test"

        again = client.post(
            "/api/v1/platform-admin/signup-allowlist",
            json={"email": "invited@example.test"},
            headers=headers,
        )
        assert again.status_code == 201 and again.json()["created"] is False

        with pg_factory() as session:
            row = session.scalar(
                select(SignupAllowlist).where(SignupAllowlist.email == "invited@example.test")
            )
            row_id, note = row.id, row.note
        listed = client.get("/api/v1/platform-admin/signup-allowlist", headers=headers)
        assert listed.status_code == 200
        assert [item["email"] for item in listed.json()["items"]] == ["invited@example.test"]
        assert listed.json()["items"][0]["note"] == "wave 1"

        # The invited person signs up; the row becomes the product fact "signed up".
        accepted, headers = _signup(client, headers, "invited@example.test")
        assert accepted.status_code == 201, accepted.text
        with pg_factory() as session:
            user = session.scalar(select(User).where(User.email == "invited@example.test"))
            row = session.get(SignupAllowlist, row_id)
            assert row.consumed_user_id == user.id
            assert row.consumed_at is not None
            assert row.note == "wave 1"


def test_the_operator_surface_removes_an_invite_and_answers_bad_input(app, pg_factory, _schema):
    with TestClient(app) as client:
        headers = _csrf(client)
        operator = _make_operator(pg_factory, "operator@example.test")
        headers = _login(client, headers, operator)

        bad = client.post(
            "/api/v1/platform-admin/signup-allowlist",
            json={"email": "not-an-address"},
            headers=headers,
        )
        assert bad.status_code == 422

        added = client.post(
            "/api/v1/platform-admin/signup-allowlist",
            json={"email": "leaving@example.test"},
            headers=headers,
        )
        assert added.status_code == 201

        removed = client.delete(
            "/api/v1/platform-admin/signup-allowlist/leaving%40example.test", headers=headers
        )
        assert removed.status_code == 200 and removed.json() == {
            "email": "leaving@example.test",
            "removed": True,
        }
        gone = client.delete(
            "/api/v1/platform-admin/signup-allowlist/leaving%40example.test", headers=headers
        )
        assert gone.status_code == 404 and gone.json()["code"] == "not_found"


def test_a_plain_account_is_not_the_operator(app, pg_factory, _schema):
    # Created through the service, not the route: in invite_only mode the sign-up route
    # itself is gated, so a plain member cannot self-serve an account here.
    with pg_factory() as session:
        signup(session, "plain@example.test", PASSWORD, "Plain")
        session.commit()
    with TestClient(app) as client:
        headers = _csrf(client)
        headers = _login(client, headers, "plain@example.test")
        listed = client.get("/api/v1/platform-admin/signup-allowlist", headers=headers)
        assert listed.status_code == 403
        added = client.post(
            "/api/v1/platform-admin/signup-allowlist",
            json={"email": "someone@example.test"},
            headers=headers,
        )
        assert added.status_code == 403


def test_a_taken_address_answers_exactly_as_before_gate_or_no_gate(app, pg_factory, _schema):
    with TestClient(app) as client:
        headers = _csrf(client)
        # The account exists; the invite row does not (the operator removed it).
        operator = _make_operator(pg_factory, "operator@example.test")
        headers = _login(client, headers, operator)
        client.post(
            "/api/v1/platform-admin/signup-allowlist",
            json={"email": "was-invited@example.test"},
            headers=headers,
        )
        first, headers = _signup(client, headers, "was-invited@example.test")
        assert first.status_code == 201, first.text
        headers = _login(client, headers, operator)
        removed = client.delete(
            "/api/v1/platform-admin/signup-allowlist/was-invited%40example.test",
            headers=headers,
        )
        assert removed.status_code == 200

        # The address is taken: the same 201 check_email a gate-less deployment answers.
        again, _headers = _signup(client, headers, "was-invited@example.test")
        assert again.status_code == 201, again.text
        assert again.json()["status"] == "check_email"
