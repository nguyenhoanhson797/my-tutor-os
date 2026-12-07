"""HTTP contracts for agent settings, keys, limits and usage (contract 04).

Runs against a real PostgreSQL schema (``PLATFORM_TEST_DATABASE_URL``) so the migration-created
tables and the routes are exercised together. Rate limits and provider calls are never reached:
the agent is off in every case here, and test-connection must refuse before it could dial.
"""

from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select, text, update

from mytutoros.platform.agent import keyvault, settings_service, turn_credentials
from mytutoros.platform.agent.models import (
    AgentBackendPrefs,
    AgentModelPrice,
    AgentModelSettings,
    AgentPolicySettings,
    AgentSettingsAudit,
    AgentTask,
    ProviderProfile,
)
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.context import ActorContext
from mytutoros.platform.identity.models import User

PASSWORD = "Strong-password-482!"
ORIGIN = {"Origin": "http://localhost:3000"}
SENTINEL = "sk-live-4d9a1c7e55f2b8a6"
KEK = bytes([7]) * 32


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _csrf(client):
    return client.get("/api/v1/auth/session").json()["csrf_token"]


def _signup(client):
    email = f"settings-{uuid4()}@test.invalid"
    response = client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Settings",
            "age_confirmed": True,
        },
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert response.status_code in (200, 201), response.text
    return email


def _login(client, email):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _client(pg_factory, tmp_path, *, enabled=False, backends=False):
    ledger = tmp_path / f"ledger-{uuid4().hex}.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            agent_enabled=enabled,
            agent_backends_enabled=backends,
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
    )
    return TestClient(app)


def _prepare(pg_session_factory):
    with pg_session_factory() as session, session.begin():
        # The settings row's tutor choice references the profile table, so it is created first.
        for model in (
            AgentBackendPrefs,
            ProviderProfile,
            AgentModelSettings,
            AgentPolicySettings,
            AgentSettingsAudit,
            AgentModelPrice,
            AgentTask,
        ):
            model.__table__.create(session.connection(), checkfirst=True)


def _verify(pg_session_factory, email):
    with pg_session_factory() as session, session.begin():
        session.execute(update(User).where(User.email == email).values(email_verified=True))


def _seed(pg_factory, tmp_path, *, enabled=False, backends=False):
    _prepare(pg_factory)
    client = _client(pg_factory, tmp_path, enabled=enabled, backends=backends)
    email = _signup(client)
    _verify(pg_factory, email)
    return client, email, _login(client, email)


def test_settings_read_works_while_the_agent_is_off(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.get("/api/v1/agent/settings", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["agent_enabled"] is False
    assert body["configured"] is False
    assert body["key_source"] == "none"
    assert body["permissions"]["can_edit_settings"] is True
    assert body["permissions"]["can_edit_global"] is False
    assert body["providers"]
    assert body["limits"]["global"]["source"] == "env"


def test_the_spend_limits_route_saves_a_workspace_cap_and_reports_it(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.patch(
        "/api/v1/agent/settings/limits",
        json={"scope": "workspace", "daily_usd": 0.75},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = client.get("/api/v1/agent/settings", headers=headers).json()
    assert body["limits"]["spend"]["workspace"]["daily_usd"] == 0.75
    assert body["limits"]["spend"]["effective"]["daily_usd"] == 0.75
    assert body["limits"]["spend"]["effective"]["layers"]["daily_usd"] == "workspace"
    assert body["limits"]["spend"]["ceiling"]["source"] == "env"
    # The signup owner is the desktop's local owner: every cap layer is theirs to edit.
    assert body["permissions"]["can_edit_workspace_caps"] is True
    assert body["permissions"]["can_edit_member_caps"] is True
    assert body["permissions"]["can_edit_own_caps"] is True


def test_the_member_default_daily_allowance_is_read_back_non_null(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)
    saved = client.patch(
        "/api/v1/agent/settings/limits",
        json={"scope": "member_default", "daily_tasks": 35},
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    daily = client.get("/api/v1/agent/settings", headers=headers).json()["limits"]["run"][
        "daily_tasks"
    ]
    assert daily["member_default"] == 35
    assert daily["value"] == 35
    assert daily["source"] == "member_default"


def test_the_spend_limits_route_refuses_zero_with_a_field_error(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.patch(
        "/api/v1/agent/settings/limits",
        json={"scope": "self", "daily_usd": 0},
        headers=headers,
    )
    assert response.status_code == 422, response.text
    fields = response.json()["details"]["fields"]
    assert fields == {"self.daily_usd": "must_be_positive"}


def test_the_spend_limits_route_refuses_an_unknown_scope(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.patch(
        "/api/v1/agent/settings/limits",
        json={"scope": "everything", "daily_usd": 1.0},
        headers=headers,
    )
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "validation_error"


def test_a_key_can_be_saved_read_and_deleted_while_the_agent_is_off(
    pg_factory, tmp_path, monkeypatch
):
    import base64

    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())
    client, _, headers = _seed(pg_factory, tmp_path)

    saved = client.put(
        "/api/v1/agent/settings/key",
        json={
            "scope": "user",
            "provider": "openai",
            "model": "gpt-4o-mini",
            "api_key": SENTINEL,
        },
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["last4"] == "b8a6"
    assert SENTINEL not in saved.text

    body = client.get("/api/v1/agent/settings", headers=headers).json()
    assert body["key_source"] == "user"
    assert body["key_last4"] == "b8a6"
    assert body["configured"] is True
    assert SENTINEL not in str(body)

    with pg_factory() as session:
        row = session.scalar(select(AgentModelSettings))
        assert row.key_ciphertext.startswith("v1.")
        assert SENTINEL not in row.key_ciphertext
        opened = keyvault.open_sealed(
            KEK,
            row.key_ciphertext,
            aad=keyvault.generation(row.tenant_id, row.user_id, "openai"),
        )
        assert opened == SENTINEL
        audit = session.scalar(select(AgentSettingsAudit))
        assert audit.action == "key_saved"
        assert SENTINEL not in str(audit.changed_fields)

    deleted = client.delete("/api/v1/agent/settings/key?scope=user", headers=headers)
    assert deleted.status_code == 204
    body = client.get("/api/v1/agent/settings", headers=headers).json()
    assert body["key_source"] == "none"


def test_settings_save_is_audited_without_the_key(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.put(
        "/api/v1/agent/settings",
        json={"provider": "openai", "model": "gpt-4o-mini"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    assert response.json()["provider"] == "openai"
    with pg_factory() as session:
        audit = session.scalar(select(AgentSettingsAudit))
        assert audit.action == "settings_saved"
        assert "provider" in audit.changed_fields


def test_limits_are_saved_and_read_back_through_the_settings_route(
    pg_factory, tmp_path, monkeypatch
):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, _, headers = _seed(pg_factory, tmp_path)

    saved = client.put(
        "/api/v1/agent/settings",
        json={
            "limits": {
                "run": {
                    "tenant": {
                        "max_output_tokens": 12000,
                        "seconds": 240,
                        "prompt_max_chars": 20000,
                    }
                },
                "daily_tasks": {"tenant": 40},
            }
        },
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    run = saved.json()["limits"]["run"]
    assert run["resolved"]["build"]["values"]["max_output_tokens"] == 12000
    assert run["resolved"]["build"]["values"]["seconds"] == 240
    assert run["resolved"]["build"]["values"]["prompt_max_chars"] == 20000
    assert run["resolved"]["build"]["sources"]["max_output_tokens"] == "tenant"
    assert run["resolved"]["chat"]["values"]["seconds"] == 240
    assert run["tenant"] == {
        "max_output_tokens": 12000,
        "seconds": 240,
        "prompt_max_chars": 20000,
    }
    assert saved.json()["limits"]["run"]["daily_tasks"]["value"] == 40
    # The daily caps the settings screen already reads are untouched.
    assert saved.json()["limits"]["tenant"]["source"] == "unset"

    read = client.get("/api/v1/agent/settings", headers=headers)
    assert read.status_code == 200, read.text
    assert read.json()["limits"]["run"]["resolved"]["build"]["values"]["seconds"] == 240

    with pg_factory() as session:
        row = session.scalar(
            select(AgentPolicySettings).where(AgentPolicySettings.scope == "tenant")
        )
        assert row.limits["max_output_tokens"] == 12000
        audit = session.scalar(
            select(AgentSettingsAudit).where(AgentSettingsAudit.action == "limits_saved")
        )
        assert "limits.run.tenant.max_output_tokens" in audit.changed_fields
        assert "limits.daily_tasks.tenant" in audit.changed_fields


def test_a_limit_above_its_rail_is_a_field_error_on_the_route(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, _, headers = _seed(pg_factory, tmp_path)

    response = client.put(
        "/api/v1/agent/settings",
        json={"limits": {"run": {"tenant": {"max_tool_calls": 101}}}},
        headers=headers,
    )
    assert response.status_code == 422, response.text
    assert response.json()["details"]["fields"] == {
        "limits.run.tenant.max_tool_calls": "above_ceiling"
    }


def test_saving_the_pair_wins_over_a_personal_key_row(pg_factory, tmp_path, monkeypatch):
    """The owner's reproduction: a key row first, then Save provider and model.

    The save must land where the read path wins, so the next GET returns it and the form cannot
    snap back.
    """
    import base64

    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())
    # The SSRF guard has its own tests; here the question is which row the save writes.
    monkeypatch.setattr(settings_service, "validate_base_url", lambda value: value)
    client, _, headers = _seed(pg_factory, tmp_path)

    saved = client.put(
        "/api/v1/agent/settings/key",
        json={
            "scope": "user",
            "provider": "openai",
            "model": "gpt-4o-mini",
            "api_key": SENTINEL,
        },
        headers=headers,
    )
    assert saved.status_code == 200, saved.text

    changed = client.put(
        "/api/v1/agent/settings",
        json={
            "provider": "anthropic",
            "model": "claude-sonnet-4",
            "base_url": "https://llm.example.com/v1",
        },
        headers=headers,
    )
    assert changed.status_code == 200, changed.text
    body = changed.json()
    assert (
        body["provider"],
        body["model"],
        body["base_url"],
        body["base_url_override"],
    ) == (
        "anthropic",
        "claude-sonnet-4",
        "https://llm.example.com/v1",
        "https://llm.example.com/v1",
    )

    got = client.get("/api/v1/agent/settings", headers=headers).json()
    assert (got["provider"], got["model"], got["base_url"]) == (
        "anthropic",
        "claude-sonnet-4",
        "https://llm.example.com/v1",
    )

    with pg_factory() as session:
        rows = session.scalars(select(AgentModelSettings)).all()
        assert [row.scope for row in rows] == ["user"]
        row = rows[0]
        # The key was re-sealed for the new provider, so it must still open for this row.
        assert (
            keyvault.open_sealed(
                KEK,
                row.key_ciphertext,
                aad=keyvault.generation(row.tenant_id, row.user_id, "anthropic"),
            )
            == SENTINEL
        )


def test_saving_the_pair_without_a_personal_row_writes_the_workspace(
    pg_factory, tmp_path, monkeypatch
):
    monkeypatch.delenv("PLATFORM_LLM_BASE_URL", raising=False)
    monkeypatch.setattr(settings_service, "validate_base_url", lambda value: value)
    client, _, headers = _seed(pg_factory, tmp_path)

    changed = client.put(
        "/api/v1/agent/settings",
        json={
            "provider": "openai",
            "model": "gpt-4o-mini",
            "base_url": "https://llm.example.com/v1",
        },
        headers=headers,
    )
    assert changed.status_code == 200, changed.text

    got = client.get("/api/v1/agent/settings", headers=headers).json()
    assert (got["provider"], got["model"], got["base_url"]) == (
        "openai",
        "gpt-4o-mini",
        "https://llm.example.com/v1",
    )
    with pg_factory() as session:
        row = session.scalar(select(AgentModelSettings))
        assert row.scope == "workspace" and row.user_id is None
        assert row.base_url == "https://llm.example.com/v1"


def test_the_saved_pair_is_what_a_turn_uses_with_a_personal_row(pg_factory, tmp_path, monkeypatch):
    """Acceptance: save, then the turn resolves exactly the saved provider/model/endpoint."""
    import base64

    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())
    monkeypatch.setattr(settings_service, "validate_base_url", lambda value: value)
    # The save-time guard is tested on its own; the turn path only needs the stored value here.
    monkeypatch.setattr(turn_credentials, "require_safe_endpoint", lambda url: url)
    client, _, headers = _seed(pg_factory, tmp_path)

    assert (
        client.put(
            "/api/v1/agent/settings/key",
            json={
                "scope": "user",
                "provider": "openai",
                "model": "gpt-4o-mini",
                "api_key": SENTINEL,
            },
            headers=headers,
        ).status_code
        == 200
    )
    saved = client.put(
        "/api/v1/agent/settings",
        json={
            "provider": "anthropic",
            "model": "claude-sonnet-4",
            "base_url": "https://llm.example.com/v1",
        },
        headers=headers,
    )
    assert saved.status_code == 200, saved.text

    with pg_factory() as session:
        row = session.scalar(select(AgentModelSettings).where(AgentModelSettings.scope == "user"))
        actor = ActorContext(row.user_id, row.tenant_id, uuid4())
        turn = turn_credentials.resolve_turn(session, actor)
        assert (turn.provider, turn.model, turn.base_url, turn.api_key) == (
            "anthropic",
            "claude-sonnet-4",
            "https://llm.example.com/v1",
            SENTINEL,
        )


def test_the_saved_pair_is_what_a_turn_uses_without_a_personal_row(
    pg_factory, tmp_path, monkeypatch
):
    import base64

    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())
    monkeypatch.setattr(settings_service, "validate_base_url", lambda value: value)
    monkeypatch.setattr(turn_credentials, "require_safe_endpoint", lambda url: url)
    client, email, headers = _seed(pg_factory, tmp_path)

    # No personal row: the workspace key answers, and the pair must land on the workspace row.
    assert (
        client.put(
            "/api/v1/agent/settings/key",
            json={
                "scope": "workspace",
                "provider": "openai",
                "model": "gpt-4o-mini",
                "api_key": SENTINEL,
            },
            headers=headers,
        ).status_code
        == 200
    )
    saved = client.put(
        "/api/v1/agent/settings",
        json={
            "provider": "anthropic",
            "model": "claude-sonnet-4",
            "base_url": "https://llm.example.com/v1",
        },
        headers=headers,
    )
    assert saved.status_code == 200, saved.text

    with pg_factory() as session:
        row = session.scalar(
            select(AgentModelSettings).where(AgentModelSettings.scope == "workspace")
        )
        user = session.scalar(select(User).where(User.email == email))
        actor = ActorContext(user.id, row.tenant_id, uuid4())
        turn = turn_credentials.resolve_turn(session, actor)
        assert (turn.provider, turn.model, turn.base_url, turn.api_key) == (
            "anthropic",
            "claude-sonnet-4",
            "https://llm.example.com/v1",
            SENTINEL,
        )


def test_global_limits_are_refused_on_the_tenant_route(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.put(
        "/api/v1/agent/settings",
        json={
            "provider": "openai",
            "model": "gpt-4o-mini",
            "limits": {"global": {"daily_usd": 5}},
        },
        headers=headers,
    )
    assert response.status_code == 422
    assert response.json()["details"]["fields"]["limits.global"] == "separate_route"


def test_global_limits_need_a_platform_admin(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.put(
        "/api/v1/agent/settings/global",
        json={"daily_usd": 5},
        headers=headers,
    )
    assert response.status_code == 403
    assert response.json()["code"] == "forbidden"


def test_a_platform_operator_may_edit_global_limits(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, email, headers = _seed(pg_factory, tmp_path)
    with pg_factory() as session, session.begin():
        session.execute(update(User).where(User.email == email).values(is_operator=True))
    response = client.put(
        "/api/v1/agent/settings/global",
        json={"daily_usd": 5, "monthly_usd": 50, "allow_platform_key": True},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["limits"]["global"] == {"daily_usd": 5.0, "monthly_usd": 50.0, "source": "global"}
    assert body["allow_platform_key"] is True
    assert body["permissions"]["can_edit_global"] is True
    with pg_factory() as session:
        audit = session.scalar(select(AgentSettingsAudit))
        assert audit.action == "limits_saved"
        assert audit.scope == "global"
        assert "allow_platform_key" in audit.changed_fields


def test_audit_rows_are_immutable_and_never_hold_key_material(pg_factory, tmp_path, monkeypatch):
    """Gate L5 in one test: save, rotate, delete, then try to rewrite history."""
    import base64

    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())
    client, _, headers = _seed(pg_factory, tmp_path)
    for key in (SENTINEL, "sk-live-rotated-9999"):
        saved = client.put(
            "/api/v1/agent/settings/key",
            json={"scope": "user", "provider": "openai", "model": "gpt-4o-mini", "api_key": key},
            headers=headers,
        )
        assert saved.status_code == 200, saved.text
    assert (
        client.delete("/api/v1/agent/settings/key?scope=user", headers=headers).status_code == 204
    )
    client.put(
        "/api/v1/agent/settings",
        json={"provider": "openai", "model": "gpt-4.1"},
        headers=headers,
    )

    with pg_factory() as session:
        rows = session.scalars(select(AgentSettingsAudit)).all()
        actions = {row.action for row in rows}
        assert {"key_saved", "key_rotated", "key_deleted", "settings_saved"} <= actions
        for row in rows:
            assert row.actor_role
            for value in (row.provider, row.model, row.changed_fields):
                assert SENTINEL not in str(value)
                assert "b8a6" not in str(value)
                assert "sk-live-rotated-9999" not in str(value)

    # A JSONB column is not text until cast, so this sweep reads the column the way a report
    # would. It is the check that can actually fail if someone puts a value in changed_fields.
    with pg_factory() as session:
        for needle in (SENTINEL, "b8a6", "sk-live-rotated-9999"):
            leaked = session.execute(
                text(
                    "SELECT count(*) FROM platform_agent_settings_audit "
                    "WHERE CAST(changed_fields AS text) LIKE :needle "
                    "OR provider LIKE :needle OR model LIKE :needle "
                    "OR action LIKE :needle OR scope LIKE :needle"
                ),
                {"needle": f"%{needle}%"},
            ).scalar_one()
            assert leaked == 0, needle

    with pg_factory() as session, session.begin():
        row = session.scalars(select(AgentSettingsAudit)).first()
        row.provider = "tampered"
        with pytest.raises(ValueError, match="immutable"):
            session.flush()

    with pg_factory() as session, session.begin():
        row = session.scalars(select(AgentSettingsAudit)).first()
        session.delete(row)
        with pytest.raises(ValueError, match="immutable"):
            session.flush()


def test_test_connection_refuses_while_the_agent_is_off(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.post("/api/v1/agent/settings/test", headers=headers)
    assert response.status_code == 503
    body = response.json()
    assert body["code"] == "provider_unavailable"
    assert body["details"]["reason"] == "disabled"


def test_usage_reports_windows_caps_and_refuses_an_unknown_timezone(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path)
    response = client.get("/api/v1/agent/usage?tz=Asia/Ho_Chi_Minh", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["timezone"] == "Asia/Ho_Chi_Minh"
    assert body["caps"]["global_daily_usd"] == 15.0
    assert body["today"] == {"usd": 0.0, "tokens": 0, "turns": 0}
    bad = client.get("/api/v1/agent/usage?tz=Mars/Olympus", headers=headers)
    assert bad.status_code == 422
    assert bad.json()["details"]["fields"]["tz"] == "unknown"


def test_settings_routes_authenticate_before_anything_else(pg_factory, tmp_path):
    # The route-auth sweep's rule: an anonymous caller gets 401, never the off-state 503.
    _prepare(pg_factory)
    client = _client(pg_factory, tmp_path)
    for path in ("/api/v1/agent/settings", "/api/v1/agent/usage"):
        assert client.get(path).status_code == 401
    assert client.put("/api/v1/agent/settings", json={}).status_code in (401, 403)
    # CSRF is checked before a session is resolved, so an anonymous write is 403; either way the
    # off-state 503 never reaches an anonymous caller.
    assert client.post("/api/v1/agent/settings/test").status_code in (401, 403)


# --- the tutor's own-account backend choice (0.0.8 slice 2a) -------------------------------


def _claude_probe(signed_in=True):
    """A scripted save-time probe: a healthy signed-in claude, nothing else installed."""
    from mytutoros.services.subagent.backend_probe import BackendHealth

    def probe():
        return [
            BackendHealth(
                id="claude",
                label="Claude Code",
                installed=True,
                version="2.1.332",
                signed_in=signed_in,
                mode="cli",
                policy="conditions",
                available=signed_in is not False,
                models_source="none",
                models=[],
                reason=None if signed_in else "signed_out",
            ),
        ]

    return probe


def test_a_detected_backend_is_saved_and_read_back(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    monkeypatch.setattr(settings_service, "probe_backends", _claude_probe())
    client, _, headers = _seed(pg_factory, tmp_path, backends=True)

    saved = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["tutor_backend"] == {"kind": "cli", "id": "claude", "model": None}

    body = client.get("/api/v1/agent/settings", headers=headers).json()
    assert body["tutor_backend"] == {"kind": "cli", "id": "claude", "model": None}

    with pg_factory() as session:
        audit = session.scalar(select(AgentSettingsAudit))
        assert audit.action == "settings_saved"
        assert audit.changed_fields == ["tutor_backend"]


def test_the_provider_default_is_what_a_read_reports_before_any_choice(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, backends=True)
    body = client.get("/api/v1/agent/settings", headers=headers).json()
    assert body["tutor_backend"] == {"kind": "provider", "profile_id": None}


def test_an_unavailable_backend_is_refused_with_its_reason(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    monkeypatch.setattr(settings_service, "probe_backends", _claude_probe(signed_in=False))
    client, _, headers = _seed(pg_factory, tmp_path, backends=True)

    saved = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
        headers=headers,
    )
    assert saved.status_code == 422, saved.text
    assert saved.json()["details"]["fields"]["tutor_backend"] == "not_available"

    body = client.get("/api/v1/agent/settings", headers=headers).json()
    assert body["tutor_backend"] == {"kind": "provider", "profile_id": None}


def test_the_choice_is_refused_while_the_backends_route_is_dark(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    monkeypatch.setattr(settings_service, "probe_backends", _claude_probe())
    client, _, headers = _seed(pg_factory, tmp_path, backends=False)

    saved = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
        headers=headers,
    )
    assert saved.status_code == 422, saved.text
    assert saved.json()["details"]["fields"]["tutor_backend"] == "disabled"
    assert client.get("/api/v1/agent/backends", headers=headers).status_code == 404


def test_one_workspaces_choice_is_invisible_to_another(pg_factory, tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_LLM_API_KEY", raising=False)
    monkeypatch.setattr(settings_service, "probe_backends", _claude_probe())
    client, email_a, headers_a = _seed(pg_factory, tmp_path, backends=True)
    saved = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "cli", "id": "claude", "model": None}},
        headers=headers_a,
    )
    assert saved.status_code == 200, saved.text

    # A second member in their own workspace signs in on the same client.
    email_b = _signup(client)
    _verify(pg_factory, email_b)
    headers_b = _login(client, email_b)

    seen = client.get("/api/v1/agent/settings", headers=headers_b).json()
    assert seen["tutor_backend"] == {"kind": "provider", "profile_id": None}

    # B saving their own (provider default) choice never lands in A's row.
    other = client.put(
        "/api/v1/agent/settings",
        json={"tutor_backend": {"kind": "provider"}},
        headers=headers_b,
    )
    assert other.status_code == 200, other.text

    with pg_factory() as session:
        rows = session.scalars(select(AgentModelSettings)).all()
        workspace_rows = [row for row in rows if row.scope == "workspace"]
        # One row per workspace: A's carries the claude choice, B's carries none.
        assert sorted((row.tutor_backend_id or "") for row in workspace_rows) == ["", "claude"]

    # A's choice survives B's save.
    headers_a_again = _login(client, email_a)
    body = client.get("/api/v1/agent/settings", headers=headers_a_again).json()
    assert body["tutor_backend"] == {"kind": "cli", "id": "claude", "model": None}
