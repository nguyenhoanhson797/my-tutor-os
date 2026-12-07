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


def test_the_auth_check_runs_before_the_body_is_validated(app, pg_factory):
    # check_csrf and the session load run as a dependency, before FastAPI validates the body. A
    # caller with no cookie is refused 401 even with a valid body, and an anonymous session
    # (a cookie and a CSRF token, no sign-in) is accepted with user_id null.
    valid_batch = [{"event_type": "page_view", "screen": "/signup"}]
    with TestClient(app) as client:
        refused = _post(client, ORIGIN, valid_batch)
        assert refused.status_code == 401, refused.text
        assert refused.json()["code"] == "unauthenticated"
        accepted = _post(client, _headers(client), valid_batch)
        assert accepted.status_code == 202, accepted.text
        with pg_factory() as session:
            rows = session.scalars(select(FunnelEvent)).all()
            assert len(rows) == 1
            assert rows[0].user_id is None
