import pytest

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity import service
from mytutoros.platform.identity.service import DUMMY_PASSWORD_HASH, authenticate, signup


def test_unknown_address_still_runs_one_password_check_against_the_dummy_hash(
    pg_session, monkeypatch
):
    calls = []
    real = service.verify_password

    def recording(password, hashed):
        calls.append(hashed)
        return real(password, hashed)

    monkeypatch.setattr(service, "verify_password", recording)
    with pytest.raises(PlatformError) as refused:
        authenticate(pg_session, "nobody@example.test", "a valid long password")
    assert refused.value.code == "unauthenticated"
    assert calls == [DUMMY_PASSWORD_HASH]


def test_known_address_checks_its_own_hash_and_still_signs_in(pg_session, monkeypatch):
    user, _ = signup(pg_session, "known@example.test", "a valid long password", "Known")
    pg_session.flush()
    calls = []
    real = service.verify_password

    def recording(password, hashed):
        calls.append(hashed)
        return real(password, hashed)

    monkeypatch.setattr(service, "verify_password", recording)
    signed_in, _ = authenticate(pg_session, "known@example.test", "a valid long password")
    assert signed_in.id == user.id
    assert calls == [user.password_hash]
