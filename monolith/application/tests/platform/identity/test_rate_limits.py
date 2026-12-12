from itertools import count
import time
import uuid

from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"


class RecordingMail:
    def __init__(self):
        self.sent = []

    def send(self, address, purpose, token):
        self.sent.append((address, purpose))


def _app(pg_factory, tmp_path, *, rate_store=True, email_adapter=None, trusted_proxy=None):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    settings = PlatformSettings(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        trusted_proxy=trusted_proxy,
    )
    if not rate_store:
        settings.redis_url = None
    return create_app(settings, session_factory=pg_factory, email_adapter=email_adapter)


def _signup(client, headers, email):
    return client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Tester",
            "age_confirmed": True,
        },
        headers=headers,
    )


def test_sign_in_limit_applies_per_ip_across_emails_without_revealing_email(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path)) as client:
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        for _ in range(10):
            attempt = client.post(
                "/api/v1/auth/login",
                json={"email": f"{uuid.uuid4().hex}@example.test", "password": PASSWORD},
                headers=headers,
            )
            assert attempt.status_code == 401
        email = f"blocked-{uuid.uuid4().hex}@example.test"
        denied = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": PASSWORD},
            headers=headers,
        )
        assert denied.status_code == 429
        assert denied.json()["code"] == "rate_limited"
        assert email not in denied.text


def test_sign_up_is_limited_to_five_per_hour_per_ip(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path)) as client:
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        for _ in range(5):
            created = _signup(client, headers, f"{uuid.uuid4().hex}@example.test")
            assert created.status_code == 201, created.text
            headers["X-CSRF-Token"] = created.json()["csrf_token"]
        denied = _signup(client, headers, f"{uuid.uuid4().hex}@example.test")
        assert denied.status_code == 429
        assert denied.json()["code"] == "rate_limited"
        assert denied.json()["details"]["retry_after_seconds"] > 0


def test_verification_resend_is_limited_to_three_per_hour_per_account(pg_factory, tmp_path):
    mail = RecordingMail()
    with TestClient(_app(pg_factory, tmp_path, email_adapter=mail)) as client:
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        email = f"{uuid.uuid4().hex}@example.test"
        created = _signup(client, headers, email)
        assert created.status_code == 201, created.text
        signed_in = client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": PASSWORD},
            headers={**headers, "X-CSRF-Token": created.json()["csrf_token"]},
        )
        assert signed_in.status_code == 200, signed_in.text
        headers["X-CSRF-Token"] = signed_in.json()["csrf_token"]
        for _ in range(3):
            resend = client.post("/api/v1/auth/verification/request", headers=headers)
            assert resend.status_code == 202
        denied = client.post("/api/v1/auth/verification/request", headers=headers)
        assert denied.status_code == 429
        # One mail at sign-up, then the three allowed resends. The sign-up mail is not a resend.
        assert len(mail.sent) == 4


def test_sign_in_fails_closed_without_rate_limit_store(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path, rate_store=False)) as client:
        # Without the store, even a new anonymous session is refused, so sign-in never starts.
        handshake = client.get("/api/v1/auth/session")
        assert handshake.status_code == 503
        assert handshake.json()["code"] == "service_unavailable"


# The eleventh failed password locks its source. The first lock lasts one second, and every
# further wrong password doubles it, up to 30 seconds. The failure count is per email and
# drives the timing, but the lock itself is per (email, source) (item 217): a correct
# password from the locked source is refused until the delay passes, while the same correct
# password from any other source goes straight through, and a successful sign-in resets the
# delay.
WRONG_PASSWORD = "a wrong long password"
_forwarded_clients = count(2)


def _sign_in_from(client, headers, email, password, forwarded):
    return client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
        headers={**headers, "X-Forwarded-For": forwarded},
    )


def _sign_in(client, headers, email, password):
    # Each attempt comes from its own forwarded address, so the per-IP limit never binds
    # and only the per-email failure count is under test.
    forwarded = f"198.51.100.{next(_forwarded_clients)}"
    return _sign_in_from(client, headers, email, password, forwarded)


def _new_account(client):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    email = f"lock-{uuid.uuid4().hex}@example.test"
    created = _signup(client, {**ORIGIN, "X-CSRF-Token": csrf}, email)
    assert created.status_code == 201, created.text
    return email, {**ORIGIN, "X-CSRF-Token": created.json()["csrf_token"]}


def _fail_ten_times(client, email, headers):
    for _ in range(10):
        assert _sign_in(client, headers, email, WRONG_PASSWORD).status_code == 401


def test_eleventh_wrong_password_locks_the_email_for_one_second(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path, trusted_proxy="testclient")) as client:
        email, headers = _new_account(client)
        _fail_ten_times(client, email, headers)
        eleventh = _sign_in(client, headers, email, WRONG_PASSWORD)
        assert eleventh.status_code == 429
        assert eleventh.json()["code"] == "rate_limited"
        assert eleventh.json()["details"]["retry_after_seconds"] == 1
        assert email not in eleventh.text


def test_correct_password_from_the_locked_source_is_refused_until_the_delay_passes(
    pg_factory, tmp_path
):
    with TestClient(_app(pg_factory, tmp_path, trusted_proxy="testclient")) as client:
        email, headers = _new_account(client)
        source = "198.51.100.200"
        # Ten wrong passwords from rotating sources bring the account count to the lock
        # threshold; the eleventh, from this source, locks this source alone. (Eleven
        # attempts from one source would stop at the login-ip limit first.)
        _fail_ten_times(client, email, headers)
        assert _sign_in_from(client, headers, email, WRONG_PASSWORD, source).status_code == 429
        refused = _sign_in_from(client, headers, email, PASSWORD, source)
        assert refused.status_code == 429
        assert refused.json()["details"]["retry_after_seconds"] >= 1
        time.sleep(1.1)
        assert _sign_in_from(client, headers, email, PASSWORD, source).status_code == 200


def test_attacker_from_rotating_addresses_cannot_lock_the_victim_out(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path, trusted_proxy="testclient")) as client:
        email, headers = _new_account(client)
        # The attacker knows the e-mail and spams wrong passwords from fresh addresses.
        # Their own attempts lock after the tenth, but every lock is theirs alone.
        for _ in range(15):
            _sign_in(client, headers, email, WRONG_PASSWORD)
        victim = _sign_in_from(client, headers, email, PASSWORD, "203.0.113.9")
        assert victim.status_code == 200, victim.text


def test_one_wrong_password_after_expiry_relocks_only_the_attacker_source(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path, trusted_proxy="testclient")) as client:
        email, headers = _new_account(client)
        _fail_ten_times(client, email, headers)
        attacker = "198.51.100.201"
        locked = _sign_in_from(client, headers, email, WRONG_PASSWORD, attacker)
        assert locked.status_code == 429
        assert locked.json()["details"]["retry_after_seconds"] == 1
        time.sleep(1.1)
        # One wrong password after expiry restarts the attacker's lock (doubled), not the
        # victim's: the victim signs in from their own source right away.
        restarted = _sign_in_from(client, headers, email, WRONG_PASSWORD, attacker)
        assert restarted.status_code == 429
        assert restarted.json()["details"]["retry_after_seconds"] == 2
        victim = _sign_in_from(client, headers, email, PASSWORD, "203.0.113.10")
        assert victim.status_code == 200, victim.text


def test_login_ip_limit_counts_an_ipv6_slash_64_as_one_source(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path, trusted_proxy="testclient")) as client:
        csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}

        def attempt(forwarded):
            return client.post(
                "/api/v1/auth/login",
                json={
                    "email": f"{uuid.uuid4().hex}@example.test",
                    "password": PASSWORD,
                },
                headers={**headers, "X-Forwarded-For": forwarded},
            )

        # Ten attempts from ten addresses inside one /64 exhaust the shared budget; an
        # eleventh address in the same /64 is refused, another /64 is independent.
        for i in range(1, 11):
            assert attempt(f"2001:db8:1:2::{i}").status_code == 401
        denied = attempt("2001:db8:1:2::99")
        assert denied.status_code == 429
        assert denied.json()["code"] == "rate_limited"
        assert attempt("2001:db8:1:3::1").status_code == 401
        # IPv4 is unchanged: the budget is still per full address.
        for _ in range(10):
            assert attempt("198.51.100.10").status_code == 401
        assert attempt("198.51.100.10").status_code == 429
        assert attempt("198.51.100.11").status_code == 401


def test_each_wrong_password_during_a_lock_doubles_the_delay(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path, trusted_proxy="testclient")) as client:
        email, headers = _new_account(client)
        _fail_ten_times(client, email, headers)
        first = _sign_in(client, headers, email, WRONG_PASSWORD)
        assert first.json()["details"]["retry_after_seconds"] == 1
        time.sleep(1.1)
        second = _sign_in(client, headers, email, WRONG_PASSWORD)
        assert second.status_code == 429
        assert second.json()["details"]["retry_after_seconds"] == 2
        time.sleep(2.1)
        third = _sign_in(client, headers, email, WRONG_PASSWORD)
        assert third.json()["details"]["retry_after_seconds"] == 4


def test_successful_sign_in_resets_the_delay(pg_factory, tmp_path):
    with TestClient(_app(pg_factory, tmp_path, trusted_proxy="testclient")) as client:
        email, headers = _new_account(client)
        _fail_ten_times(client, email, headers)
        assert _sign_in(client, headers, email, WRONG_PASSWORD).status_code == 429
        time.sleep(1.1)
        accepted = _sign_in(client, headers, email, PASSWORD)
        assert accepted.status_code == 200
        headers = {**ORIGIN, "X-CSRF-Token": accepted.json()["csrf_token"]}
        _fail_ten_times(client, email, headers)
        after_reset = _sign_in(client, headers, email, WRONG_PASSWORD)
        assert after_reset.status_code == 429
        assert after_reset.json()["details"]["retry_after_seconds"] == 1
