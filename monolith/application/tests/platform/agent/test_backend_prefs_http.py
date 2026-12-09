"""HTTP contract for the per-engine prefs routes (0.0.8 slice 2c).

Runs against a real PostgreSQL schema, like the other platform agent routes.
The probe is scripted here: this file proves the prefs GET/PUT, their flag and
auth gates, the picker rule (a disabled engine cannot be saved as the tutor
backend) and the reset rule (disabling the engine the tutor uses clears the
choice in the same transaction). It never spawns a CLI or sends a prompt.
"""

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select, update

from mytutoros.platform.agent import backends_router, settings_service
from mytutoros.platform.agent.models import (
    AgentBackendPrefs,
    AgentModelPrice,
    AgentModelSettings,
    AgentPolicySettings,
    AgentSettingsAudit,
    ProviderProfile,
)
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.identity.models import User
from mytutoros.services.subagent.backend_probe import BackendHealth

PASSWORD = "Strong-password-482!"
ORIGIN = {"Origin": "http://localhost:3000"}


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _csrf(client):
    response = client.get("/api/v1/auth/session")
    body = response.json()
    assert "csrf_token" in body, (response.status_code, response.text)
    return body["csrf_token"]


def _client(pg_factory, tmp_path, *, enabled: bool):
    ledger = tmp_path / f"ledger-{uuid4().hex}.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            agent_backends_enabled=enabled,
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
    )
    return TestClient(app)


def _seed(pg_factory, tmp_path, *, enabled: bool):
    # The prefs table and the tables the tutor-backend save touches (audit, model
    # settings) are feature tables outside the planner schema; create them here
    # like test_settings_http._prepare does.
    with pg_factory() as session, session.begin():
        for model in (
            AgentBackendPrefs,
            ProviderProfile,
            AgentModelSettings,
            AgentPolicySettings,
            AgentSettingsAudit,
            AgentModelPrice,
        ):
            model.__table__.create(session.connection(), checkfirst=True)
    client = _client(pg_factory, tmp_path, enabled=enabled)
    email = f"backend-prefs-{uuid4()}@test.invalid"
    created = client.post(
        "/api/v1/auth/signup",
        json={"email": email, "password": PASSWORD, "display_name": "Prefs", "age_confirmed": True},
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert created.status_code in (200, 201), created.text
    with pg_factory() as session, session.begin():
        session.execute(update(User).where(User.email == email).values(email_verified=True))
    signed_in = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert signed_in.status_code == 200, signed_in.text
    return client, {**ORIGIN, "X-CSRF-Token": signed_in.json()["csrf_token"]}


def _signed_in_claude():
    return [
        BackendHealth(
            id="claude",
            label="Claude Code",
            installed=True,
            version="2.1.332",
            signed_in=True,
            mode="cli",
            policy="conditions",
            available=True,
            models_source="none",
            models=[],
            reason=None,
        ),
    ]


def _save_tutor_backend(client, headers, backend_id, model=None):
    return client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "cli", "id": backend_id, "model": model}},
        headers=headers,
    )


def test_prefs_routes_are_dark_until_the_flag_is_on(pg_factory, tmp_path):
    client, headers = _seed(pg_factory, tmp_path, enabled=False)
    assert client.get("/api/v1/agent/backends/prefs", headers=headers).status_code == 404
    assert (
        client.put(
            "/api/v1/agent/backends/claude/prefs",
            json={"enabled": False},
            headers=headers,
        ).status_code
        == 404
    )


def test_an_anonymous_caller_cannot_read_or_write_prefs(pg_factory, tmp_path):
    client = _client(pg_factory, tmp_path, enabled=True)
    assert client.get("/api/v1/agent/backends/prefs").status_code == 401
    # CSRF is checked before a session is resolved, so an anonymous write is 403;
    # the settings routes accept either for an anonymous write (same sweep rule).
    assert client.put(
        "/api/v1/agent/backends/claude/prefs",
        json={"enabled": False},
    ).status_code in (401, 403)


def test_an_empty_or_unknown_prefs_save_is_refused(pg_factory, tmp_path):
    client, headers = _seed(pg_factory, tmp_path, enabled=True)
    empty = client.put("/api/v1/agent/backends/claude/prefs", json={}, headers=headers)
    # An empty body passes the optional fields but carries no change: the route
    # answers 422 carrying the field error the service uses, not a bare envelope.
    assert empty.status_code == 422, empty.text
    assert empty.json()["details"]["fields"] == {"prefs": "required"}
    unknown = client.put(
        "/api/v1/agent/backends/not-a-tool/prefs", json={"enabled": False}, headers=headers
    )
    assert unknown.status_code == 422, unknown.text
    assert unknown.json()["details"]["fields"] == {"backend_id": "unknown_backend"}


def test_disabling_an_engine_hides_it_from_the_picker(pg_factory, tmp_path, monkeypatch):
    # The save checks the choice against live detection. Script it, so the result does not
    # depend on which CLIs the machine has installed (CI has none).
    monkeypatch.setattr(settings_service, "probe_backends", lambda: _signed_in_claude())
    client, headers = _seed(pg_factory, tmp_path, enabled=True)

    saved = _save_tutor_backend(client, headers, "claude")
    assert saved.status_code == 200, saved.text
    assert saved.json()["tutor_backend"]["kind"] == "cli"

    turned_off = client.put(
        "/api/v1/agent/backends/claude/prefs", json={"enabled": False}, headers=headers
    )
    assert turned_off.status_code == 200, turned_off.text
    assert turned_off.json()["prefs"] == {"enabled": False, "display_name": None}
    # The choice this owner had saved pointed at the engine being turned off, so
    # the same transaction reset it to the provider default.
    assert turned_off.json()["tutor_backend"] == {"kind": "provider"}

    # A save that tries to restore the disabled engine is refused with a field
    # error the screen can word.
    refused = _save_tutor_backend(client, headers, "claude")
    assert refused.status_code == 422, refused.text
    assert refused.json()["details"]["fields"] == {"tutor_backend": "backend_turned_off"}

    stored = client.get("/api/v1/agent/backends/prefs", headers=headers).json()
    assert stored["prefs"]["claude"] == {"enabled": False, "display_name": None}
    # The provider row has no row of its own until it is toggled: absence reads
    # as the defaults, and the view says so explicitly.
    assert stored["provider_prefs"] == {"enabled": True, "display_name": None}


def test_disabling_an_engine_the_tutor_does_not_use_leaves_the_choice_alone(
    pg_factory, tmp_path, monkeypatch
):
    async def fake_probe():
        return [
            BackendHealth(
                id="claude",
                label="Claude Code",
                installed=True,
                version="2.1.332",
                signed_in=True,
                mode="cli",
                policy="conditions",
                available=True,
                models_source="none",
                models=[],
                reason=None,
            ),
            # The second selectable engine (post-D4 antigravity: headless CLI is
            # allowed while its ACP mode stays blocked).
            BackendHealth(
                id="antigravity",
                label="Antigravity CLI",
                installed=True,
                version="1.4.2",
                signed_in=None,
                mode="cli",
                policy="conditions",
                available=True,
                models_source="none",
                models=[],
                reason=None,
            ),
        ]

    monkeypatch.setattr(backends_router, "probe_backends", fake_probe)
    monkeypatch.setattr(settings_service, "probe_backends", lambda: _signed_in_claude())
    client, headers = _seed(pg_factory, tmp_path, enabled=True)

    saved = _save_tutor_backend(client, headers, "claude")
    assert saved.status_code == 200, saved.text

    turned_off = client.put(
        "/api/v1/agent/backends/antigravity/prefs", json={"enabled": False}, headers=headers
    )
    assert turned_off.status_code == 200, turned_off.text
    # The active engine was claude, so disabling antigravity does not touch the choice.
    assert turned_off.json()["tutor_backend"] == {
        "kind": "cli",
        "id": "claude",
        "model": None,
    }


def test_display_name_persists_and_an_empty_save_clears_it(pg_factory, tmp_path):
    client, headers = _seed(pg_factory, tmp_path, enabled=True)

    named = client.put(
        "/api/v1/agent/backends/provider/prefs",
        json={"display_name": "Work API key"},
        headers=headers,
    )
    assert named.status_code == 200, named.text
    assert named.json()["prefs"] == {"enabled": True, "display_name": "Work API key"}

    cleared = client.put(
        "/api/v1/agent/backends/provider/prefs",
        json={"display_name": ""},
        headers=headers,
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["prefs"]["display_name"] is None

    too_long = client.put(
        "/api/v1/agent/backends/provider/prefs",
        json={"display_name": "x" * 81},
        headers=headers,
    )
    assert too_long.status_code == 422, too_long.text
    assert too_long.json()["details"]["fields"] == {"display_name": "too_long"}

    rows = _prefs_rows(pg_factory)
    assert rows["provider"]["display_name"] is None
    assert rows["provider"]["enabled"] is True


def test_prefs_survive_a_recreate_of_the_screen_state(pg_factory, tmp_path):
    """The persistence contract: a saved toggle is still answered after reloads."""
    client, headers = _seed(pg_factory, tmp_path, enabled=True)
    assert (
        client.put(
            "/api/v1/agent/backends/claude/prefs",
            json={"enabled": False, "display_name": "My Claude"},
            headers=headers,
        ).status_code
        == 200
    )
    # A fresh screen state: the prefs GET is what a reload answers from.
    stored = client.get("/api/v1/agent/backends/prefs", headers=headers).json()
    assert stored["prefs"]["claude"] == {"enabled": False, "display_name": "My Claude"}


def test_the_prefs_get_answers_a_stored_provider_row_as_the_wire_shape(pg_factory, tmp_path):
    """A provider row exists once the owner toggles or names the provider card.

    The GET must answer it with the same wire dict everywhere: ``prefs``
    ``provider`` and the top-level ``provider_prefs`` agree, because the page
    reads the row from both.
    """
    client, headers = _seed(pg_factory, tmp_path, enabled=True)
    saved = client.put(
        "/api/v1/agent/backends/provider/prefs",
        json={"enabled": False, "display_name": "x"},
        headers=headers,
    )
    assert saved.status_code == 200, saved.text

    stored = client.get("/api/v1/agent/backends/prefs", headers=headers)
    assert stored.status_code == 200, stored.text
    body = stored.json()
    assert body["prefs"]["provider"] == {"enabled": False, "display_name": "x"}
    assert body["provider_prefs"] == {"enabled": False, "display_name": "x"}


def _prefs_rows(pg_factory):
    with pg_factory() as session:
        rows = session.execute(select(AgentBackendPrefs)).scalars().all()
        return {
            row.backend_id: {"enabled": row.enabled, "display_name": row.display_name}
            for row in rows
        }
