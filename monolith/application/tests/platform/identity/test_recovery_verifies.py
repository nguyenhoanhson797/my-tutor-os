from mytutoros.platform.identity.service import (
    consume_identity_token,
    issue_identity_token,
    signup,
)


def test_consuming_a_recovery_token_verifies_the_mailbox(pg_session):
    user, _ = signup(pg_session, "recover@example.test", "a valid long password", "Recover")
    pg_session.flush()
    assert user.email_verified is False
    token = issue_identity_token(pg_session, user, "recovery")
    consume_identity_token(pg_session, token, "recovery", "a brand new long password")
    assert user.email_verified is True
