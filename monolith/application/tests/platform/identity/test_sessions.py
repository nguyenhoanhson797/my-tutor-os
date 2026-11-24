from uuid import uuid4

import pytest


def test_signup_never_grants_operator():
    from sqlalchemy.dialects import postgresql
    from sqlalchemy.schema import CreateTable

    from mytutoros.platform.database import Base
    from mytutoros.platform.identity.models import AuthSession, Membership, Tenant, User

    assert User.__table__.c.is_operator.default.arg is False
    for model in (User, Tenant, Membership, AuthSession):
        assert "CREATE TABLE" in str(
            CreateTable(model.__table__).compile(dialect=postgresql.dialect())
        )


def test_membership_roles_do_not_grant_operator():
    from mytutoros.platform.identity.service import role_permissions

    for role in ["owner", "admin", "creator", "learner", "viewer"]:
        assert "platform.operator" not in role_permissions(role)
        assert "catalog.moderate" not in role_permissions(role)


def test_sign_in_commits_the_session_the_cookie_names(pg_factory):
    """The browser can use the new cookie on its very next request.

    Sign-in rotates the token and hands the new one out in Set-Cookie. The web
    shell reads /ui/context immediately after signing in, so that row has to be
    committed when the response leaves the handler; while the insert is still open
    in the request's transaction the read is a 401 for a session that already
    exists (the first-load gate). The observation below uses a second connection,
    exactly as the next request would.
    """
    from types import SimpleNamespace

    from sqlalchemy import select
    from starlette.responses import Response

    from mytutoros.platform.config import PlatformSettings
    from mytutoros.platform.identity.models import AuthSession
    from mytutoros.platform.identity.router import establish
    from mytutoros.platform.identity.service import create_session, digest, signup

    settings = PlatformSettings(insecure_loopback_cookies=True)
    request = SimpleNamespace(
        cookies={}, app=SimpleNamespace(state=SimpleNamespace(settings=settings))
    )
    response = Response()

    with pg_factory() as session:
        user, tenant = signup(
            session, f"commit-{uuid4().hex}@example.test", "a valid long password", "Tester"
        )
        old, old_token = create_session(session)
        session.commit()
        request.cookies = {"mt_session": old_token}

        establish(request, response, session, user, tenant)

        token = response.headers["set-cookie"].split(";", 1)[0].split("=", 1)[1]
        with pg_factory() as observer:
            record = observer.scalar(
                select(AuthSession).where(AuthSession.token_digest == digest(token))
            )
            assert record is not None and record.user_id == user.id
            assert record.revoked_at is None
            # The token the browser is replacing must already be dead.
            replaced = observer.scalar(
                select(AuthSession).where(AuthSession.token_digest == digest(old_token))
            )
            assert replaced is not None and replaced.revoked_at is not None


def test_anonymous_session_is_committed_before_the_cookie_leaves(pg_factory):
    """The same ordering on the first read of /auth/session.

    The sign-in page gets its cookie there and then posts /auth/login with it. An
    insert still open in the first request's transaction made that login a 401
    without a wrong password ever being tried.
    """
    from types import SimpleNamespace

    from sqlalchemy import select
    from starlette.requests import Request
    from starlette.responses import Response

    from mytutoros.platform.config import PlatformSettings
    from mytutoros.platform.identity.models import AuthSession
    from mytutoros.platform.identity.router import current_session
    from mytutoros.platform.identity.service import digest
    from mytutoros.platform.ratelimit import RateDecision

    class AllowAll:
        def hit(self, *_args):
            return RateDecision(allowed=True)

    app = SimpleNamespace(
        state=SimpleNamespace(
            settings=PlatformSettings(insecure_loopback_cookies=True), rate_limiter=AllowAll()
        )
    )
    request = Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/api/v1/auth/session",
            "headers": [],
            "query_string": b"",
            "client": ("127.0.0.1", 1234),
            "server": ("127.0.0.1", 80),
            "scheme": "http",
            "app": app,
        }
    )
    response = Response()

    with pg_factory() as session:
        current_session(request, response, session)

    token = response.headers["set-cookie"].split(";", 1)[0].split("=", 1)[1]
    with pg_factory() as observer:
        record = observer.scalar(
            select(AuthSession).where(AuthSession.token_digest == digest(token))
        )
        assert record is not None and record.user_id is None and record.revoked_at is None
