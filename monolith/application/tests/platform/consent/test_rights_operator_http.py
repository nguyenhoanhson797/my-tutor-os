"""The operator's view of data-subject requests, over HTTP on a real schema.

These pin the operator surface: the open list ordered by completion deadline with overdue
flags, acknowledgement that stamps the time and clears the acknowledgement overdue, closing a
request with one terminal outcome, and a refusal for every caller who is not an operator.
"""

from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.consent import rights
from mytutoros.platform.consent.models import RightsRequest
from mytutoros.platform.identity.models import User

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"
OPEN_LIST = "/api/v1/operator/rights-requests"


@pytest.fixture
def app(pg_factory, tmp_path):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    return create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
    )


def _csrf(client):
    response = client.get("/api/v1/auth/session")
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _signup(client, headers, email):
    body = {"email": email, "password": PASSWORD, "display_name": "Person", "age_confirmed": True}
    response = client.post("/api/v1/auth/signup", json=body, headers=headers)
    assert response.status_code == 201, response.text


def _login(client, email):
    headers = _csrf(client)
    response = client.post(
        "/api/v1/auth/login", json={"email": email, "password": PASSWORD}, headers=headers
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _account(client, pg_factory, email, *, operator=False):
    _signup(client, _csrf(client), email)
    if operator:
        with pg_factory() as session, session.begin():
            session.scalar(select(User).where(User.email == email)).is_operator = True
    return _login(client, email)


def _insert_request(pg_factory, email, request_type, received):
    with pg_factory() as session, session.begin():
        user_id = session.scalar(select(User.id).where(User.email == email))
        row = RightsRequest(
            user_id=user_id,
            request_type=request_type,
            received_at=received,
            acknowledge_due_at=rights.acknowledge_due(received),
            due_at=rights.completion_due(request_type, received),
        )
        session.add(row)
        session.flush()
        return str(row.id)


def test_operator_lists_open_requests_and_flags_the_unacknowledged_overdue_one(app, pg_factory):
    now = datetime.now(timezone.utc)
    with TestClient(app) as client:
        headers = _account(client, pg_factory, "subject@example.test")
        fresh = client.post(
            "/api/v1/rights-requests", json={"request_type": "access"}, headers=headers
        ).json()["id"]
        overdue = _insert_request(
            pg_factory, "subject@example.test", "erasure", now - timedelta(days=10)
        )
        operator = _account(client, pg_factory, "operator@example.test", operator=True)

        listed = client.get(OPEN_LIST, headers=operator)
    assert listed.status_code == 200, listed.text
    items = listed.json()["items"]
    by_id = {item["id"]: item for item in items}
    assert set(by_id) == {fresh, overdue}
    assert [item["due_at"] for item in items] == sorted(item["due_at"] for item in items)
    assert by_id[overdue]["overdue"] is True
    assert by_id[overdue]["overdue_kind"] == "acknowledgement"
    assert by_id[overdue]["acknowledged_at"] is None
    assert by_id[fresh]["overdue"] is False
    assert by_id[fresh]["overdue_kind"] == "none"
    assert by_id[fresh]["request_type"] == "access"


def test_acknowledge_stamps_the_time_and_clears_the_acknowledgement_overdue(app, pg_factory):
    now = datetime.now(timezone.utc)
    with TestClient(app) as client:
        _account(client, pg_factory, "late@example.test")
        request_id = _insert_request(
            pg_factory, "late@example.test", "erasure", now - timedelta(days=10)
        )
        operator = _account(client, pg_factory, "operator@example.test", operator=True)

        acknowledged = client.post(
            f"/api/v1/operator/rights-requests/{request_id}/acknowledge", headers=operator
        )
        assert acknowledged.status_code == 200, acknowledged.text
        body = acknowledged.json()
        assert body["acknowledged_at"] is not None
        assert body["overdue"] is False
        assert body["overdue_kind"] == "none"

        again = client.post(
            f"/api/v1/operator/rights-requests/{request_id}/acknowledge", headers=operator
        )
        assert again.json()["acknowledged_at"] == body["acknowledged_at"]
        listed = client.get(OPEN_LIST, headers=operator).json()["items"]
    assert [item["overdue_kind"] for item in listed] == ["none"]
    with pg_factory() as session:
        row = session.get(RightsRequest, UUID(request_id))
        assert row.acknowledged_at is not None


def test_complete_sets_the_outcome_and_leaves_the_open_list(app, pg_factory):
    with TestClient(app) as client:
        person = _account(client, pg_factory, "closing@example.test")
        opened = client.post(
            "/api/v1/rights-requests", json={"request_type": "rectification"}, headers=person
        ).json()
    with TestClient(app) as client:
        operator = _account(client, pg_factory, "operator@example.test", operator=True)
        path = f"/api/v1/operator/rights-requests/{opened['id']}/complete"

        refused = client.post(path, json={"outcome": "closed-ish"}, headers=operator)
        assert refused.status_code == 422, refused.text
        closed = client.post(path, json={"outcome": "partially_completed"}, headers=operator)
        assert closed.status_code == 200, closed.text
        assert closed.json()["outcome"] == "partially_completed"
        assert closed.json()["overdue"] is False

        again = client.post(path, json={"outcome": "completed"}, headers=operator)
        assert again.status_code == 409, again.text
        assert client.get(OPEN_LIST, headers=operator).json()["items"] == []
    with TestClient(app) as client:
        person = _login(client, "closing@example.test")
        own = client.get("/api/v1/rights-requests", headers=person).json()["items"]
    assert set(own[0]) == {
        "id",
        "request_type",
        "purpose",
        "received_at",
        "acknowledge_due_at",
        "due_at",
    }


def test_a_normal_user_cannot_call_any_operator_route(app, pg_factory):
    with TestClient(app) as client:
        person = _account(client, pg_factory, "ordinary@example.test")
        opened = client.post(
            "/api/v1/rights-requests", json={"request_type": "access"}, headers=person
        ).json()
        request_id = opened["id"]
        routes = [
            ("GET", OPEN_LIST, None),
            ("POST", f"/api/v1/operator/rights-requests/{request_id}/acknowledge", None),
            (
                "POST",
                f"/api/v1/operator/rights-requests/{request_id}/complete",
                {"outcome": "completed"},
            ),
        ]
        statuses = [
            client.request(method, path, json=body, headers=person).status_code
            for method, path, body in routes
        ]
        client.cookies.clear()
        unauthenticated = client.get(OPEN_LIST).status_code
    assert statuses == [403, 403, 403]
    assert unauthenticated == 401
    with pg_factory() as session:
        row = session.get(RightsRequest, UUID(request_id))
        assert row.acknowledged_at is None
        assert row.completed_at is None
