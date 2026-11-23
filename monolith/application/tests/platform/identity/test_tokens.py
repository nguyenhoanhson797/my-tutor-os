from datetime import timedelta

import pytest
from sqlalchemy import select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import AuthSession, IdentityToken, utcnow
from mytutoros.platform.identity.service import (
    consume_identity_token,
    create_session,
    issue_identity_token,
    resolve_actor,
    signup,
)

pytestmark = pytest.mark.integration


def test_one_use_purpose_expiry_and_recovery_session_revocation(pg_session):
    session = pg_session
    user, tenant = signup(session, "tokens@example.test", "a valid long password", "Tokens")
    record, cookie = create_session(session, user, tenant)
    token = issue_identity_token(session, user, "verification")
    with pytest.raises(PlatformError):
        consume_identity_token(session, token, "recovery", "another valid password")
    consume_identity_token(session, token, "verification")
    assert user.email_verified
    with pytest.raises(PlatformError):
        consume_identity_token(session, token, "verification")
    expired = issue_identity_token(session, user, "verification")
    row = session.scalar(select(IdentityToken).where(IdentityToken.consumed_at.is_(None)))
    row.expires_at = utcnow() - timedelta(seconds=1)
    session.flush()
    with pytest.raises(PlatformError):
        consume_identity_token(session, expired, "verification")
    recovery = issue_identity_token(session, user, "recovery")
    consume_identity_token(session, recovery, "recovery", "another valid password")
    with pytest.raises(PlatformError):
        resolve_actor(session, cookie)
