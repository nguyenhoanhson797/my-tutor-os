"""The invite-only sign-up gate, answered without a database.

The gate must change exactly one thing: creating a *new* account now needs an allowlist
row. A taken address is answered before the gate runs, an unconfigured caller keeps
today's behavior, and the row is stamped the moment the invited address becomes an
account. These properties are pinned here with a fake session; the HTTP shapes ride the
existing integration suite (marked, skipped without a test database).
"""

from datetime import datetime, timezone
import json
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from mytutoros.platform.app import create_app
from mytutoros.platform.config import ConfigError, PlatformSettings
from mytutoros.platform.consent.models import ConsentRecord
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity import allowlist, google
from mytutoros.platform.identity.models import ExternalIdentity, Membership, SignupAllowlist, User
from mytutoros.platform.identity.service import signup

PASSWORD = "a valid long password"


class FakeSession:
    """Answers the queries the gate makes and records every write."""

    def __init__(self, allow_row=None, existing_user=None):
        self.allow_row = allow_row
        self.existing_user = existing_user
        self.info = {}
        self.added = []
        self.flushed = 0

    def scalar(self, statement):
        description = statement.column_descriptions[0]
        entity = description["entity"]
        if entity is SignupAllowlist:
            return self.allow_row
        if entity is User:
            return self.existing_user
        if entity is ExternalIdentity:
            return None
        if entity is Membership:
            if description["name"] == "tenant_id":
                return uuid4()
            return SimpleNamespace(role="owner")
        raise AssertionError(f"unexpected query for {entity}")

    def get(self, model, key, **kwargs):
        if model is User:
            if self.existing_user is not None:
                return self.existing_user
            for row in self.added:
                if isinstance(row, User):
                    return row
        return None

    def add_all(self, rows):
        self.added.extend(rows)

    def add(self, row):
        self.added.append(row)

    def flush(self):
        self.flushed += 1


def _settings():
    return PlatformSettings(signup_mode="invite_only")


def _users(fake):
    return [row for row in fake.added if isinstance(row, User)]


def test_an_uninvited_address_cannot_create_an_account():
    fake = FakeSession()
    with pytest.raises(PlatformError) as raised:
        signup(fake, "stranger@example.test", PASSWORD, "Stranger", _settings())
    assert raised.value.code == "signup_not_invited"
    assert raised.value.status_code == 403
    assert _users(fake) == [], "nothing is written before the gate answers"


def test_an_invited_address_creates_the_account_and_stamps_the_row():
    row = SignupAllowlist(email="invited@example.test", note="wave 1")
    fake = FakeSession(allow_row=row)
    user, tenant = signup(fake, "invited@example.test", PASSWORD, "Invited", _settings())
    assert user is not None and tenant is not None
    assert [item.email for item in _users(fake)] == ["invited@example.test"]
    assert row.consumed_user_id == user.id
    assert row.consumed_at is not None


def test_the_gate_never_answers_a_taken_address():
    taken = User(email="invited@example.test", password_hash="x", display_name="Taken")
    fake = FakeSession(existing_user=taken)
    existing, tenant = signup(fake, "invited@example.test", PASSWORD, "Again", _settings())
    assert existing is taken and tenant is None
    assert _users(fake) == [], "a taken address is answered, not re-created"


def test_a_caller_without_settings_keeps_todays_behavior():
    fake = FakeSession()
    user, tenant = signup(fake, "anyone@example.test", PASSWORD, "Anyone")
    assert user is not None and tenant is not None


def test_consume_is_best_effort_and_one_shot():
    gone = SignupAllowlist(email="invited@example.test")
    allowlist.consume_invite(FakeSession(), "invited@example.test", uuid4())
    assert gone.consumed_at is None, "no row, no stamp"

    row = SignupAllowlist(email="invited@example.test")
    user_id = uuid4()
    allowlist.consume_invite(FakeSession(allow_row=row), "invited@example.test", user_id)
    assert row.consumed_user_id == user_id
    assert row.consumed_at is not None

    stamped = SignupAllowlist(email="invited@example.test")
    stamped.consumed_at = datetime.now(timezone.utc)
    stamped.consumed_user_id = uuid4()
    allowlist.consume_invite(FakeSession(allow_row=stamped), "invited@example.test", user_id)
    assert stamped.consumed_user_id != user_id, "the first account keeps the stamp"


def test_a_first_google_sign_in_walks_the_same_gate():
    claims = {"sub": "google-sub-1", "email": "stranger@example.test", "email_verified": True}
    fake = FakeSession()
    with pytest.raises(PlatformError) as raised:
        google.sign_in_user(fake, claims, _settings())
    assert raised.value.code == "signup_not_invited"
    assert _users(fake) == []

    row = SignupAllowlist(email="stranger@example.test")
    invited = FakeSession(allow_row=row)
    user, _tenant = google.sign_in_user(invited, claims, _settings(), consent=True)
    assert user.email == "stranger@example.test"
    assert row.consumed_user_id == user.id

    # An existing account is only linked, never created: the gate does not answer it.
    # Linking by email match requires step-up proof (K9): the account's own
    # authenticated id, as the router resolves it from mt_session. The fake
    # session never flushes ids, so the fixture assigns one explicitly.
    existing = User(email="linked@example.test", password_hash="x", display_name="Linked")
    existing.id = uuid4()
    existing.email_verified = True
    linking = FakeSession(existing_user=existing)
    user, _tenant = google.sign_in_user(
        linking, {"sub": "s", "email": "linked@example.test"}, authenticated_user_id=existing.id
    )
    assert user is existing
    # Without step-up proof the same email match is refused, never linked.
    with pytest.raises(PlatformError) as refused:
        google.sign_in_user(linking, {"sub": "s2", "email": "linked@example.test"})
    assert refused.value.code == "account_link_required"
    assert len([row for row in linking.added if isinstance(row, ExternalIdentity)]) == 1


def test_the_mode_is_validated_at_startup(tmp_path):
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    factory = sessionmaker(create_engine("sqlite://"))
    with pytest.raises(ConfigError):
        create_app(
            PlatformSettings(
                signup_mode="invite-only",
                insecure_loopback_cookies=True,
                deletion_ledger_path=str(ledger),
            ),
            session_factory=factory,
            storage=object(),
        )
    ledger.write_text("")
    app = create_app(
        PlatformSettings(
            signup_mode="invite_only",
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
        ),
        session_factory=factory,
        storage=object(),
    )
    assert app.state.settings.signup_mode == "invite_only"


def test_the_shared_address_form_and_the_row_view():
    stamp = datetime.now(timezone.utc)
    row = SignupAllowlist(
        email="invited@example.test",
        note="wave 1",
        created_at=stamp,
        consumed_at=stamp,
        consumed_user_id=uuid4(),
    )
    view = allowlist.invite_view(row)
    assert view["email"] == "invited@example.test"
    assert view["note"] == "wave 1"
    assert view["consumed_at"] == stamp.isoformat()
    assert view["consumed_user_id"] == str(row.consumed_user_id)
    assert allowlist.normalize("  Invited@Example.TEST ") == "invited@example.test"
    with pytest.raises(PlatformError):
        allowlist.validate_address("not-an-address")
    with pytest.raises(PlatformError):
        allowlist.validate_address("")


def test_a_new_google_account_without_consent_is_refused():
    claims = {"sub": "google-sub-1", "email": "stranger@example.test", "email_verified": True}
    row = SignupAllowlist(email="stranger@example.test")
    fake = FakeSession(allow_row=row)
    with pytest.raises(PlatformError) as raised:
        google.sign_in_user(fake, claims, _settings())
    assert raised.value.code == "age_requirement_not_met"
    assert raised.value.status_code == 403
    assert _users(fake) == [], "no account is created before consent is confirmed"


def test_a_new_google_account_with_consent_records_the_signup_consents():
    claims = {"sub": "google-sub-1", "email": "stranger@example.test", "email_verified": True}
    row = SignupAllowlist(email="stranger@example.test")
    fake = FakeSession(allow_row=row)
    user, _tenant = google.sign_in_user(fake, claims, _settings(), consent=True)
    assert user.email == "stranger@example.test"
    granted = {
        record.purpose: record.granted for record in fake.added if isinstance(record, ConsentRecord)
    }
    assert granted["service"] is True
    assert granted["age_16_plus"] is True
    assert granted["ai_tutor"] is False  # optional purposes are present, not granted


def test_sealed_state_carries_consent_and_an_old_cookie_reads_as_none():
    sealed = google.seal_state("state", "nonce", "verifier", "key", now=1000, consent=True)
    assert google.open_state(sealed, "key", now=1000)["consent"] is True
    sealed_off = google.seal_state("state", "nonce", "verifier", "key", now=1000)
    assert google.open_state(sealed_off, "key", now=1000)["consent"] is False
    payload = {"state": "state", "nonce": "nonce", "verifier": "verifier", "exp": 1600}
    body = google._b64(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode())
    older = f"{body}.{google._mac(body, 'key')}"
    assert not google.open_state(older, "key", now=1000).get("consent")
