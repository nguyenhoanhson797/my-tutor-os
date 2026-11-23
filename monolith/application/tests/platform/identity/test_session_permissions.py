"""GET /auth/session reports the operator permissions that operator routes check."""

from fastapi.testclient import TestClient
from sqlalchemy import select

from mytutoros.platform.database import session_scope
from mytutoros.platform.identity.models import Membership, utcnow


def test_operator_session_lists_the_operator_permissions(learner_http):
    app = learner_http.app()
    email = learner_http.email()
    with TestClient(app) as client:
        learner_http.account(client, email)
        learner_http.make_operator(email)
        view = client.get("/api/v1/auth/session").json()
        assert view["permissions"] == ["catalog.moderate", "platform.operator"]


def test_normal_user_session_has_empty_permissions(learner_http):
    app = learner_http.app()
    with TestClient(app) as client:
        learner_http.account(client, learner_http.email())
        view = client.get("/api/v1/auth/session").json()
        assert view["permissions"] == []


def test_signed_out_caller_gets_empty_permissions(learner_http):
    with TestClient(learner_http.app()) as client:
        view = client.get("/api/v1/auth/session").json()
        assert view["user"] is None
        assert view["permissions"] == []


def test_operator_outside_the_session_tenant_gets_empty_permissions(learner_http):
    app = learner_http.app()
    email = learner_http.email()
    with TestClient(app) as client:
        learner_http.account(client, email)
        learner_http.make_operator(email)
        user_id = learner_http.user_id(email)
        # Revoking the membership leaves the operator flag but no membership in the session's tenant.
        with session_scope(learner_http.pg_factory) as session:
            for membership in session.scalars(
                select(Membership).where(Membership.user_id == user_id)
            ):
                membership.revoked_at = utcnow()
        view = client.get("/api/v1/auth/session").json()
        assert view["user"] is not None
        assert view["permissions"] == []
