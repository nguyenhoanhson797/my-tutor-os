"""Per-purpose consent, withdrawal, the age gate and the rights log, over HTTP on a real schema.

These pin what the sign-up form and Settings will code against: one row per purpose at
signup, optional purposes off by default, withdrawal that keeps the row, the under-18 refusal,
and the due dates the rights log records.
"""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.consent import rights, service
from mytutoros.platform.consent.models import ConsentRecord, RightsRequest
from mytutoros.platform.identity.models import User

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"


@pytest.fixture
def app(pg_factory, tmp_path):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    return create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
    )


def _csrf(client):
    return {**ORIGIN, "X-CSRF-Token": client.get("/api/v1/auth/session").json()["csrf_token"]}


def _signup(client, headers, email, **extra):
    body = {"email": email, "password": PASSWORD, "display_name": "Learner", **extra}
    return client.post("/api/v1/auth/signup", json=body, headers=headers)


def _login(client, headers, email):
    headers = {**ORIGIN, "X-CSRF-Token": client.get("/api/v1/auth/session").json()["csrf_token"]}
    response = client.post(
        "/api/v1/auth/login", json={"email": email, "password": PASSWORD}, headers=headers
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _user_rows(pg_factory, email):
    with pg_factory() as session:
        user = session.scalar(select(User).where(User.email == email))
        rows = session.scalars(
            select(ConsentRecord)
            .where(ConsentRecord.user_id == user.id)
            .order_by(ConsentRecord.purpose)
        ).all()
        return user.id, [
            (row.purpose, row.granted, row.text_version, row.withdrawn_at) for row in rows
        ]


def test_signup_writes_one_row_per_purpose_with_optional_purposes_off(app, pg_factory):
    email = "purposes@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        created = _signup(client, headers, email, age_confirmed=True)
        assert created.status_code == 201, created.text
    _, rows = _user_rows(pg_factory, email)
    by_purpose = {purpose: (granted, text) for purpose, granted, text, _ in rows}
    assert set(by_purpose) == {
        "service",
        "age_16_plus",
        "ai_tutor",
        "product_email",
        "marketplace",
    }
    assert by_purpose["service"] == (True, service.TEXT_VERSION)
    assert by_purpose["age_16_plus"] == (True, service.TEXT_VERSION)
    for purpose in service.OPTIONAL_PURPOSES:
        assert by_purpose[purpose] == (False, service.TEXT_VERSION)


def test_ticked_optional_purposes_are_granted_and_only_those(app, pg_factory):
    email = "ticked@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        created = _signup(
            client,
            headers,
            email,
            age_confirmed=True,
            optional_consents=["ai_tutor", "marketplace"],
        )
        assert created.status_code == 201, created.text
        headers = _login(client, headers, email)
        read = client.get("/api/v1/consent", headers=headers)
    items = read.json()["items"]
    assert items["ai_tutor"]["granted"] is True
    assert items["marketplace"]["granted"] is True
    assert items["product_email"]["granted"] is False
    assert items["service"]["granted"] is True


def test_withdrawal_keeps_the_row_and_stamps_withdrawn_at(app, pg_factory):
    email = "withdraw@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        _signup(client, headers, email, age_confirmed=True, optional_consents=["product_email"])
        headers = _login(client, headers, email)
        withdrawn = client.post(
            "/api/v1/consent", json={"purpose": "product_email", "granted": False}, headers=headers
        )
        assert withdrawn.status_code == 200, withdrawn.text
    user_id, _ = _user_rows(pg_factory, email)
    with pg_factory() as session:
        rows = session.scalars(
            select(ConsentRecord).where(
                ConsentRecord.user_id == user_id, ConsentRecord.purpose == "product_email"
            )
        ).all()
        assert len(rows) == 1
        assert rows[0].granted is True
        assert rows[0].withdrawn_at is not None
    assert withdrawn.json()["items"]["product_email"]["granted"] is False


def test_regranting_after_withdrawal_adds_a_row_and_keeps_the_first(app, pg_factory):
    email = "regrant@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        _signup(client, headers, email, age_confirmed=True, optional_consents=["ai_tutor"])
        headers = _login(client, headers, email)
        client.post(
            "/api/v1/consent", json={"purpose": "ai_tutor", "granted": False}, headers=headers
        )
        again = client.post(
            "/api/v1/consent", json={"purpose": "ai_tutor", "granted": True}, headers=headers
        )
        assert again.status_code == 200, again.text
    user_id, _ = _user_rows(pg_factory, email)
    with pg_factory() as session:
        rows = session.scalars(
            select(ConsentRecord).where(
                ConsentRecord.user_id == user_id, ConsentRecord.purpose == "ai_tutor"
            )
        ).all()
        assert len(rows) == 2
        assert sum(1 for row in rows if row.withdrawn_at is None) == 1


def test_service_consent_cannot_be_withdrawn(app):
    email = "required@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        _signup(client, headers, email, age_confirmed=True)
        headers = _login(client, headers, email)
        refused = client.post(
            "/api/v1/consent", json={"purpose": "service", "granted": False}, headers=headers
        )
    assert refused.status_code == 422, refused.text
    assert refused.json()["code"] == "validation_error"


def test_under_eighteen_is_refused_and_no_account_is_created(app, pg_factory):
    email = "young@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        refused = _signup(client, headers, email, age_confirmed=False)
    assert refused.status_code == 403, refused.text
    body = refused.json()
    assert body["code"] == "age_requirement_not_met"
    assert "18 or older" in body["message"]
    # The refusal must not promise a parental-consent route that does not exist yet.
    assert "do not offer" in body["message"].lower()
    assert "cannot be created" in body["message"].lower()
    with pg_factory() as session:
        assert session.scalar(select(User).where(User.email == email)) is None


def test_missing_age_confirmation_is_refused_as_under_age(app, pg_factory):
    email = "unanswered@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        refused = _signup(client, headers, email)
    assert refused.status_code == 403, refused.text
    assert refused.json()["code"] == "age_requirement_not_met"
    with pg_factory() as session:
        assert session.scalar(select(User).where(User.email == email)) is None


def test_rights_request_records_the_clock_for_each_type(app, pg_factory):
    email = "rights@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        _signup(client, headers, email, age_confirmed=True)
        headers = _login(client, headers, email)
        opened = client.post(
            "/api/v1/rights-requests", json={"request_type": "erasure"}, headers=headers
        )
        assert opened.status_code == 201, opened.text
        body = opened.json()
        received = datetime.fromisoformat(body["received_at"])
        assert datetime.fromisoformat(body["acknowledge_due_at"]) == rights.acknowledge_due(
            received
        )
        assert datetime.fromisoformat(body["due_at"]) == received + timedelta(days=20)
        listed = client.get("/api/v1/rights-requests", headers=headers)
        assert [item["request_type"] for item in listed.json()["items"]] == ["erasure"]


def test_withdraw_consent_request_must_name_an_optional_purpose(app):
    email = "withdrawreq@example.test"
    with TestClient(app) as client:
        headers = _csrf(client)
        _signup(client, headers, email, age_confirmed=True)
        headers = _login(client, headers, email)
        unnamed = client.post(
            "/api/v1/rights-requests", json={"request_type": "withdraw_consent"}, headers=headers
        )
        assert unnamed.status_code == 422
        named = client.post(
            "/api/v1/rights-requests",
            json={"request_type": "withdraw_consent", "purpose": "ai_tutor"},
            headers=headers,
        )
        assert named.status_code == 201, named.text


def test_deleting_the_subject_tokenizes_consent_and_removes_the_rights_log(pg_factory, tmp_path):
    from mytutoros.platform.context import ActorContext
    from mytutoros.platform.identity.service import signup
    from mytutoros.platform.operations.ledger import DeletionLedger
    from mytutoros.platform.operations.service import LifecycleCoordinator
    from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle

    class _Storage:
        def delete(self, key):
            raise AssertionError("No synthetic assets exist")

    path = tmp_path / "external-ledger.jsonl"
    path.touch()
    coordinator = LifecycleCoordinator(
        DeletionLedger(path),
        WorkspaceLifecycle(tmp_path / "upstream"),
        _Storage(),
        DisposableCaches(),
    )
    with pg_factory() as session, session.begin():
        user, tenant = signup(session, "erase@test.invalid", "synthetic-password-123", "Erase")
        service.record_signup(session, user.id, optional={"ai_tutor"}, age_confirmed=True)
        received = datetime(2026, 12, 7, 9, 0, tzinfo=timezone.utc)
        session.add(
            RightsRequest(
                user_id=user.id,
                request_type="erasure",
                received_at=received,
                acknowledge_due_at=rights.acknowledge_due(received),
                due_at=rights.completion_due("erasure", received),
            )
        )
        actor = ActorContext(user.id, tenant.id, uuid4(), frozenset({"owner"}))
    subject = actor.user_id
    with pg_factory() as session, session.begin():
        coordinator.delete(session, actor)
    with pg_factory() as session:
        assert (
            session.scalars(select(RightsRequest).where(RightsRequest.user_id == subject)).all()
            == []
        )
        remaining = session.scalars(select(ConsentRecord)).all()
        assert len(remaining) == 5
        assert all(row.user_id != subject for row in remaining)
        assert {row.purpose for row in remaining} == {
            "service",
            "age_16_plus",
            "ai_tutor",
            "product_email",
            "marketplace",
        }
        assert len({row.user_id for row in remaining}) == 5
