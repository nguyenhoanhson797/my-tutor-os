"""The desktop's local owner, and the hosted deployment that must never gain one.

A fresh desktop install has no account and no cookie. With
``MYTUTOROS_DESKTOP_LOCAL_AUTH=1`` its first session read creates one passwordless
owner and personal workspace, so the product opens on the agent home instead of a
sign-in wall. The same read without the flag stays anonymous and every product route
still answers 401, exactly as today.

The flag is refused at settings construction outside the local profile or behind a
public origin, so a hosted deployment cannot turn the path on even with the variable
set by mistake.
"""

import uuid

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.local_owner import LOCAL_OWNER_EMAIL
from mytutoros.platform.identity.models import AuthSession, Membership, Tenant, User
from mytutoros.platform.identity.service import authenticate, create_session, signup
from mytutoros.platform.ratelimit import RateDecision

pytestmark = pytest.mark.integration

PASSWORD = "a valid long password"
HOSTED = "https://app.example.test"
# Dummy per-install secret (never a real one): the shell's stand-in.
DESKTOP_SECRET = "test-desktop-local-secret-0123456789"


class AllowAll:
    def hit(self, *_args):
        return RateDecision(allowed=True)


class RecordingMail:
    def __init__(self):
        self.tokens = {}

    def send(self, address, purpose, token):
        self.tokens[(address, purpose)] = token


def _client(
    pg_factory,
    tmp_path,
    *,
    mail=None,
    peer=("127.0.0.1", 50000),
    secret_header=DESKTOP_SECRET,
    **overrides,
):
    with pg_factory() as session:
        CourseDraft.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    overrides.setdefault("desktop_local_secret", DESKTOP_SECRET)
    settings = PlatformSettings(
        insecure_loopback_cookies=True,
        deletion_ledger_path=str(ledger),
        **overrides,
    )
    headers = {"x-mytutoros-desktop-secret": secret_header} if secret_header else {}
    return TestClient(
        create_app(
            settings,
            session_factory=pg_factory,
            rate_limiter=AllowAll(),
            email_adapter=mail,
        ),
        client=peer,
        headers=headers,
    )


def _rows(pg_factory):
    with pg_factory() as session:
        return (
            session.scalars(select(User)).all(),
            session.scalars(select(Tenant)).all(),
            session.scalars(select(Membership)).all(),
        )


def test_fresh_install_opens_without_a_cookie_or_password(pg_factory, tmp_path):
    mail = RecordingMail()
    client = _client(pg_factory, tmp_path, mail=mail, desktop_local_auth=True)

    opened = client.get("/api/v1/auth/session")

    assert opened.status_code == 200, opened.text
    view = opened.json()
    assert view["user"]["local_owner"] is True
    # The placeholder that keeps the unique column honest is never handed to a client.
    assert view["user"]["email"] is None
    # Publish and invites are gated on this flag; a local owner has no mailbox to verify.
    assert view["user"]["email_verified"] is True
    assert view["tenant"]["kind"] == "personal"
    assert view["memberships"] == [
        {
            "tenant_id": view["tenant"]["id"],
            "name": view["tenant"]["name"],
            "role": "owner",
        }
    ]
    # The shell's very next reads are the ones that used to 401.
    courses = client.get("/api/v1/courses")
    assert courses.status_code == 200, courses.text
    assert courses.json()["items"] == []
    context = client.get("/api/v1/ui/context")
    assert context.status_code == 200, context.text
    assert context.json()["capabilities"]["create"] is True

    users, tenants, memberships = _rows(pg_factory)
    assert len(users) == 1 and users[0].is_local_owner
    assert len(tenants) == 1 and len(memberships) == 1
    assert mail.tokens == {}
    # No password exists that could sign this account in.
    with pg_factory() as session, pytest.raises(PlatformError):
        authenticate(session, LOCAL_OWNER_EMAIL, "any password at all")


def test_fresh_install_bootstrap_creates_the_owner_and_compiles_context(pg_factory, tmp_path):
    # The shell's first read on a fresh install is the bootstrap aggregate: it
    # creates the local owner (the request carries no cookie yet, so the
    # context must compile from the record this read just created) and answers
    # session + context together.
    client = _client(pg_factory, tmp_path, desktop_local_auth=True)

    opened = client.get("/api/v1/ui/bootstrap")

    assert opened.status_code == 200, opened.text
    body = opened.json()
    assert body["session"]["user"]["local_owner"] is True
    assert body["session"]["user"]["email"] is None
    assert body["context"]["capabilities"]["create"] is True
    assert body["context"]["tenant"]["id"] == body["session"]["tenant"]["id"]
    # The cookie issued by bootstrap is the session the next reads ride on.
    assert client.get("/api/v1/auth/session").json()["user"]["id"] == body["session"]["user"]["id"]
    users, _, _ = _rows(pg_factory)
    assert len(users) == 1 and users[0].is_local_owner


def test_local_owner_is_created_once_not_per_request(pg_factory, tmp_path):
    first = _client(pg_factory, tmp_path, desktop_local_auth=True)
    second = _client(pg_factory, tmp_path, desktop_local_auth=True)

    one = first.get("/api/v1/auth/session").json()["user"]["id"]
    again = first.get("/api/v1/auth/session").json()["user"]["id"]
    other_browser = second.get("/api/v1/auth/session").json()["user"]["id"]

    assert one == again == other_browser
    users, tenants, memberships = _rows(pg_factory)
    assert len(users) == 1
    assert len(tenants) == 1
    assert len(memberships) == 1


def test_hosted_request_without_the_flag_still_401(pg_factory, tmp_path):
    client = _client(pg_factory, tmp_path)

    anonymous = client.get("/api/v1/auth/session")
    assert anonymous.status_code == 200
    assert anonymous.json()["user"] is None
    # The anonymous cookie is what the sign-in page uses; it grants no product read.
    assert client.get("/api/v1/ui/context").status_code == 401
    assert client.get("/api/v1/courses").status_code == 401

    # A client that never read a session is refused at the same route.
    assert _client(pg_factory, tmp_path).get("/api/v1/ui/context").status_code == 401
    users, _, _ = _rows(pg_factory)
    assert users == []


def test_a_real_account_coexists_with_the_local_owner(pg_factory, tmp_path):
    # The desktop is local-first: an account signed in for cloud sync does not close the
    # local path, and the next start still opens on the local owner's workspace.
    with pg_factory() as session, session.begin():
        signup(session, f"{uuid.uuid4().hex}@example.test", PASSWORD, "Tester")

    client = _client(pg_factory, tmp_path, desktop_local_auth=True)

    view = client.get("/api/v1/auth/session").json()
    assert view["user"]["local_owner"] is True
    assert client.get("/api/v1/ui/context").status_code == 200
    users, _, _ = _rows(pg_factory)
    assert len(users) == 2
    assert sorted(user.is_local_owner for user in users) == [False, True]


def test_anonymous_cookie_from_an_older_install_becomes_the_local_owner(pg_factory, tmp_path):
    client = _client(pg_factory, tmp_path, desktop_local_auth=True)
    with pg_factory() as session, session.begin():
        record, token = create_session(session)
        anonymous_id = record.id
    client.cookies.set("mt_session", token)

    view = client.get("/api/v1/auth/session").json()

    assert view["user"]["local_owner"] is True
    with pg_factory() as session:
        assert session.get(AuthSession, anonymous_id).revoked_at is not None


def test_a_request_from_another_machine_never_gets_the_local_owner(pg_factory, tmp_path):
    client = _client(
        pg_factory,
        tmp_path,
        peer=("203.0.113.9", 50000),
        desktop_local_auth=True,
    )

    assert client.get("/api/v1/auth/session").json()["user"] is None
    assert client.get("/api/v1/ui/context").status_code == 401
    users, _, _ = _rows(pg_factory)
    assert users == []


def test_loopback_caller_without_the_install_secret_gets_no_owner(pg_factory, tmp_path):
    # Loopback alone is not authority: any local process can call from
    # 127.0.0.1, so without the per-install secret it stays anonymous.
    client = _client(pg_factory, tmp_path, desktop_local_auth=True, secret_header=None)

    assert client.get("/api/v1/auth/session").json()["user"] is None
    assert client.get("/api/v1/ui/context").status_code == 401
    users, _, _ = _rows(pg_factory)
    assert users == []


def test_loopback_caller_with_a_wrong_secret_gets_no_owner(pg_factory, tmp_path):
    client = _client(
        pg_factory,
        tmp_path,
        desktop_local_auth=True,
        secret_header="wrong-secret-wrong-secret-00",
    )

    assert client.get("/api/v1/auth/session").json()["user"] is None
    assert client.get("/api/v1/ui/context").status_code == 401
    users, _, _ = _rows(pg_factory)
    assert users == []


def test_local_auth_without_a_desktop_secret_is_refused_at_settings():
    with pytest.raises(ValueError, match="MYTUTOROS_DESKTOP_LOCAL_SECRET"):
        PlatformSettings(
            desktop_local_auth=True,
            insecure_loopback_cookies=False,
            signing_key="test-signing-key",
            profile="local",
            frontend_origins=("http://localhost:3000",),
        )


def test_a_hosted_deployment_cannot_enable_the_local_owner():
    for overrides in (
        # A hosted profile is refused even on loopback.
        {"profile": "free", "frontend_origins": ("http://localhost:3000",)},
        {"profile": "scale", "frontend_origins": ("http://localhost:3000",)},
        # The local profile is refused behind a public origin.
        {"profile": "local", "frontend_origins": (HOSTED,)},
    ):
        with pytest.raises(ValueError, match="MYTUTOROS_DESKTOP_LOCAL_AUTH"):
            # Explicit values keep the assertion about this gate, not an ambient setting
            # from the check environment (which turns insecure loopback cookies on).
            PlatformSettings(
                desktop_local_auth=True,
                insecure_loopback_cookies=False,
                # Deployed profiles refuse the CI literal in the job env; the
                # assertion must stay about the desktop-local-auth gate.
                signing_key="test-signing-key",
                **overrides,
            )


def test_the_environment_flag_is_off_by_default_and_refused_outside_local(monkeypatch):
    monkeypatch.delenv("MYTUTOROS_DESKTOP_LOCAL_AUTH", raising=False)
    assert PlatformSettings().desktop_local_auth is False

    monkeypatch.setenv("MYTUTOROS_DESKTOP_LOCAL_AUTH", "1")
    monkeypatch.setenv("PLATFORM_PROFILE", "free")
    # Deployed profiles refuse the CI literal in the job env; keep the refusal
    # about the desktop-local-auth gate only.
    monkeypatch.setenv("PLATFORM_SIGNING_KEY", "test-signing-key")
    with pytest.raises(ValueError, match="PLATFORM_PROFILE=local"):
        PlatformSettings()
