"""The funnel endpoint over HTTP, on a real schema.

The web phase (item 5, phase 2) codes against these shapes: 202 and a count for a good
batch, the same 422 envelope for a bad one, user binding only when the request has a
session, and rows the week-one SQL can read.
"""

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.funnel.models import FunnelEvent
from mytutoros.platform.identity.service import signup

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"


@pytest.fixture
def app(pg_factory, tmp_path):
    with pg_factory() as session:
        FunnelEvent.__table__.create(session.get_bind(), checkfirst=True)
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    return create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
    )


def _headers(client):
    return {
        **ORIGIN,
        "X-CSRF-Token": client.get("/api/v1/auth/session").json()["csrf_token"],
    }


def _post(client, headers, events):
    return client.post("/api/v1/funnel/events", json={"events": events}, headers=headers)


def test_anonymous_and_signed_in_batches_are_accepted_and_bound(app, pg_factory):
    with TestClient(app) as client:
        headers = _headers(client)
        batch = [
            {"event_type": "page_view", "screen": "/signup", "visit_id": "visit-abc123"},
            {"event_type": "page_view", "screen": "/learn/today", "visit_id": "visit-abc123"},
        ]
        response = _post(client, headers, batch)
        assert response.status_code == 202, response.text
        assert response.json() == {"accepted": 2}
        with pg_factory() as session:
            anonymous = session.scalars(select(FunnelEvent)).all()
            assert [row.screen for row in anonymous] == ["/signup", "/learn/today"]
            assert all(row.user_id is None for row in anonymous)
            assert all(row.event_type == "page_view" for row in anonymous)
            assert all(row.props == {} for row in anonymous)
            assert all(row.occurred_at is not None for row in anonymous)

        with pg_factory() as session:
            signup(session, "learner@example.test", PASSWORD, "Learner")
            session.commit()
        signed_in = client.post(
            "/api/v1/auth/login",
            json={"email": "learner@example.test", "password": PASSWORD},
            headers=headers,
        )
        assert signed_in.status_code == 200, signed_in.text
        headers = {**ORIGIN, "X-CSRF-Token": signed_in.json()["csrf_token"]}
        response = _post(
            client,
            headers,
            [{"event_type": "page_view", "screen": "/learn/today", "visit_id": "visit-def456"}],
        )
        assert response.status_code == 202
        with pg_factory() as session:
            user_id = session.scalar(
                select(FunnelEvent.user_id).where(FunnelEvent.visit_id == "visit-def456")
            )
            assert user_id is not None


def test_a_bad_batch_is_refused_whole_with_the_standard_envelope(app, pg_factory):
    with TestClient(app) as client:
        headers = _headers(client)
        cases = (
            [],
            [{"event_type": "click", "screen": "/signup"}],
            [{"event_type": "page_view", "screen": "signup"}],
            [{"event_type": "page_view", "screen": "/signup", "props": {"blob": "x" * 300}}],
        )
        for events in cases:
            response = _post(client, headers, events)
            assert response.status_code == 422, (events, response.text)
            assert response.json()["code"] == "validation_error"
        with pg_factory() as session:
            assert session.scalar(select(func.count()).select_from(FunnelEvent)) == 0


def test_a_batch_with_no_session_cookie_is_refused_before_the_body_is_checked(app, pg_factory):
    # The auth check runs as a dependency, so a caller with no cookie gets the auth refusal even
    # when the body is invalid, not a 422 about the schema.
    with TestClient(app) as client:
        valid = _post(client, ORIGIN, [{"event_type": "page_view", "screen": "/signup"}])
        assert valid.status_code == 401, valid.text
        assert valid.json()["code"] == "unauthenticated"
        invalid = _post(client, ORIGIN, [])
        assert invalid.status_code == 401, invalid.text
        with pg_factory() as session:
            assert session.scalar(select(func.count()).select_from(FunnelEvent)) == 0
