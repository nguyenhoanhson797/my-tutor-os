"""HTTP contract for per-mode/per-agent settings (item 77 slice B, memo §10).

Runs against a real PostgreSQL schema like the provider-profile and settings suites.
Everything here is behind ``PLATFORM_AGENT_AGENT_SETTINGS_ENABLED``: with the flag off
the new routes answer 404 and the pre-existing providers/skills/settings surfaces are
unchanged; with it on, the mode/default/binding/agent cards are asserted against the
slice-A resolver itself. Provider transport is mocked at the router's probe seam:
no test here ever dials a provider.
"""

import base64
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import event, select, update

from mytutoros.platform.agent import agent_settings_router, run_models
from mytutoros.platform.agent.models import (
    AgentBackendPrefs,
    AgentBinding,
    AgentModelPrice,
    AgentModelSettings,
    AgentModeSetting,
    AgentPolicySettings,
    AgentSettingsAudit,
    AgentSkill,
    AgentSubagent,
    AgentTask,
    AgentWorkspaceSkill,
    ProviderModel,
    ProviderProfile,
)
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.context import ActorContext
from mytutoros.platform.identity.models import Membership, User
from mytutoros.platform.operations.inventory import DIRECT
from mytutoros.platform.ratelimit import RateDecision

PASSWORD = "Strong-password-482!"
ORIGIN = {"Origin": "http://localhost:3000"}
SENTINEL = "sk-live-4d9a1c7e55f2b8a6"
KEK = bytes([7]) * 32
BASE_URL = "https://api.example.test/v1"


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())
    from mytutoros.platform.agent import provider_profiles

    monkeypatch.setattr(provider_profiles, "validate_base_url", lambda value: value)


class _NoMail:
    def send(self, address, purpose, token):
        pass


class _AllowLimiter:
    """In-memory stand-in with the full surface the app calls (identity lockout too)."""

    def hit(self, key, limit, window_seconds):  # noqa: ARG001
        return RateDecision(allowed=True)

    def count_failure(self, name, window_seconds):  # noqa: ARG002
        return 0

    def lock_remaining(self, name):  # noqa: ARG002
        return 0

    def start_lock(self, name, seconds):  # noqa: ARG002
        pass

    def clear(self, *names):  # noqa: ARG002
        pass


def _csrf(client):
    return client.get("/api/v1/auth/session").json()["csrf_token"]


def _client(pg_factory, tmp_path, *, agent_settings=False, agent_enabled=False, limiter=True):
    ledger = tmp_path / f"ledger-{uuid4().hex}.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            agent_enabled=agent_enabled,
            agent_agent_settings_enabled=agent_settings,
        ),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
        rate_limiter=_AllowLimiter() if limiter else None,
    )
    return TestClient(app)


def _prepare(pg_factory):
    with pg_factory() as session, session.begin():
        for model in (
            AgentBackendPrefs,
            ProviderProfile,
            ProviderModel,
            AgentModelSettings,
            AgentPolicySettings,
            AgentSettingsAudit,
            AgentModelPrice,
            AgentBinding,
            AgentModeSetting,
            AgentSubagent,
            AgentSkill,
            AgentWorkspaceSkill,
            AgentTask,
        ):
            model.__table__.create(session.connection(), checkfirst=True)


def _signup(client, prefix="agent-settings"):
    email = f"{prefix}-{uuid4()}@test.invalid"
    response = client.post(
        "/api/v1/auth/signup",
        json={
            "email": email,
            "password": PASSWORD,
            "display_name": "Agent Settings",
            "age_confirmed": True,
        },
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert response.status_code in (200, 201), response.text
    return email


def _verify(pg_factory, email):
    with pg_factory() as session, session.begin():
        session.execute(update(User).where(User.email == email).values(email_verified=True))


def _login(client, email):
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": _csrf(client)},
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _seed(pg_factory, tmp_path, **client_kwargs):
    _prepare(pg_factory)
    client = _client(pg_factory, tmp_path, **client_kwargs)
    email = _signup(client)
    _verify(pg_factory, email)
    return client, email, _login(client, email)


def _actor_for(pg_factory, email):
    with pg_factory() as session:
        user_id = session.scalar(select(User.id).where(User.email == email))
        tenant_id = session.scalar(
            select(Membership.tenant_id).where(Membership.user_id == user_id)
        )
    return ActorContext(user_id, tenant_id, uuid4())


def _join_same_tenant(client, pg_factory, email_a, *, role="learner"):
    with pg_factory() as session:
        tenant_id = session.scalar(
            select(Membership.tenant_id)
            .join(User, User.id == Membership.user_id)
            .where(User.email == email_a)
        )
    email_b = _signup(client)
    _verify(pg_factory, email_b)
    with pg_factory() as session, session.begin():
        user_id = session.scalar(select(User.id).where(User.email == email_b))
        membership = session.scalar(select(Membership).where(Membership.user_id == user_id))
        membership.tenant_id = tenant_id
        membership.role = role
    return email_b, _login(client, email_b)


def _provider(client, headers, name="Main provider", models=("model-a", "model-b")):
    created = client.post(
        "/api/v1/agent/providers", json={"name": name, "base_url": BASE_URL}, headers=headers
    )
    assert created.status_code == 201, created.text
    profile = created.json()
    saved = client.put(
        f"/api/v1/agent/providers/{profile['id']}/models",
        json={"models": [{"model_id": model} for model in models]},
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    keyed = client.put(
        f"/api/v1/agent/providers/{profile['id']}/key",
        json={"api_key": SENTINEL},
        headers=headers,
    )
    assert keyed.status_code == 200, keyed.text
    assert SENTINEL not in created.text and SENTINEL not in keyed.text
    return profile["id"]


def _doc(name, description="Checks claims against the lesson.", skills=(), body="Check it."):
    skills_yaml = ", ".join(skills)
    return (
        "---\n"
        f"name: {name}\n"
        f"description: {description}\n"
        "tools: [lesson.read]\n"
        f"skills: [{skills_yaml}]\n"
        "modes: [chat, build, teach]\n"
        "budget: {steps: 0, tokens: 0}\n"
        "---\n\n"
        f"{body}\n"
    )


def _mode_card(client, headers, mode):
    cards = client.get("/api/v1/agent/modes", headers=headers).json()["modes"]
    return next(card for card in cards if card["mode"] == mode)


def _agent_card(client, headers, name):
    cards = client.get("/api/v1/agent/agents", headers=headers).json()["agents"]
    return next(card for card in cards if card["name"] == name)


# -- Pure inventory pin (runs without a database) ------------------------------------


def test_deletion_inventory_still_covers_the_slice_a_tables():
    for table in (
        "platform_agent_agent_bindings",
        "platform_agent_mode_settings",
        "platform_agent_subagents",
        "platform_agent_skills",
    ):
        assert DIRECT[table] == "user_id"


# -- Flag and auth gates ---------------------------------------------------------------


def test_flag_off_answers_404_on_every_new_route_and_existing_surfaces_stay_up(
    pg_factory, tmp_path
):
    client, _, headers = _seed(pg_factory, tmp_path)
    provider_id = _provider(client, headers)
    skill_id = str(uuid4())
    checks = [
        ("GET", "/api/v1/agent/modes", None),
        ("PATCH", "/api/v1/agent/modes/chat", {}),
        ("DELETE", "/api/v1/agent/modes/chat/binding", None),
        ("GET", "/api/v1/agent/default", None),
        ("PUT", "/api/v1/agent/default", {"provider_id": provider_id, "model": "model-a"}),
        ("GET", "/api/v1/agent/bindings", None),
        ("PUT", "/api/v1/agent/bindings/default", {"provider_id": provider_id, "model": "a"}),
        ("DELETE", "/api/v1/agent/bindings/default", None),
        ("GET", "/api/v1/agent/agents", None),
        ("POST", "/api/v1/agent/agents", {"source_text": _doc("fact-check")}),
        ("PATCH", "/api/v1/agent/agents/fact-check", {"enabled": False}),
        ("DELETE", "/api/v1/agent/agents/fact-check", None),
        ("GET", "/api/v1/agent/agents/fact-check/export", None),
        (
            "PUT",
            "/api/v1/agent/agents/fact-check/model",
            {"provider_id": provider_id, "model": "a"},
        ),
        ("DELETE", "/api/v1/agent/agents/fact-check/model", None),
        ("POST", "/api/v1/agent/modes/chat/test", None),
        ("POST", "/api/v1/agent/agents/fact-check/test", None),
        ("GET", "/api/v1/agent/provider-kinds", None),
        ("POST", f"/api/v1/agent/providers/{provider_id}/models", {"model_id": "new-model"}),
        ("PATCH", f"/api/v1/agent/providers/{provider_id}/models/model-a", {}),
        ("DELETE", f"/api/v1/agent/providers/{provider_id}/models/model-a", None),
        ("DELETE", f"/api/v1/agent/skills/{skill_id}", None),
    ]
    for method, path, body in checks:
        response = client.request(method, path, json=body, headers=headers)
        assert response.status_code == 404, (method, path, response.status_code, response.text)

    # The pre-existing surfaces are untouched: providers list, the legacy workspace
    # skills list at the same path, and the legacy settings shape.
    providers = client.get("/api/v1/agent/providers", headers=headers)
    assert providers.status_code == 200 and len(providers.json()["providers"]) == 1
    skills = client.get("/api/v1/agent/skills", headers=headers)
    assert skills.status_code == 200
    assert any(item["source"] == "builtin" for item in skills.json()["skills"])
    settings = client.get("/api/v1/agent/settings", headers=headers)
    assert settings.status_code == 200, settings.text
    assert {"configured", "providers", "limits", "permissions"} <= set(settings.json())


def test_new_routes_require_a_signed_in_actor(pg_factory, tmp_path):
    client = _client(pg_factory, tmp_path, agent_settings=True)
    _prepare(pg_factory)
    for path in (
        "/api/v1/agent/modes",
        "/api/v1/agent/default",
        "/api/v1/agent/bindings",
        "/api/v1/agent/agents",
        "/api/v1/agent/provider-kinds",
    ):
        assert client.get(path).status_code == 401, path
    writes = [
        client.put("/api/v1/agent/default", json={"provider_id": str(uuid4()), "model": "m"}),
        client.patch("/api/v1/agent/modes/chat", json={}),
        client.post("/api/v1/agent/agents", json={"source_text": "x"}),
        client.post("/api/v1/agent/modes/chat/test"),
    ]
    # CSRF is checked before a session resolves, so anonymous writes are 401 or 403.
    assert {response.status_code for response in writes} <= {401, 403}


# -- Modes, default and bindings --------------------------------------------------------


def test_modes_default_and_bindings_happy_path_with_resolver_parity(pg_factory, tmp_path):
    client, email, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_a = _provider(client, headers, name="Provider A")
    provider_b = _provider(client, headers, name="Provider B", models=("model-b",))

    default = client.put(
        "/api/v1/agent/default",
        json={"provider_id": provider_a, "model": "model-a"},
        headers=headers,
    )
    assert default.status_code == 200, default.text
    assert default.json() == {
        "binding": {"provider_id": provider_a, "model": "model-a", "params": {}}
    }
    assert client.get("/api/v1/agent/default", headers=headers).json() == default.json()

    patched = client.patch(
        "/api/v1/agent/modes/teach",
        json={
            "provider_id": provider_b,
            "model": "model-b",
            "params": {
                "temperature": 0.5,
                "top_p": 1,
                "max_output_tokens": 100,
                "reasoning_effort": "low",
            },
            "guideline": "Prefer worked examples.",
            "config": {"allow_subagents": False, "max_delegations": 2},
        },
        headers=headers,
    )
    assert patched.status_code == 200, patched.text
    card = patched.json()
    assert set(card) == {"mode", "label", "guideline", "config", "binding", "effective", "fixed"}
    assert card["mode"] == "teach" and card["label"] == "Teach"
    assert card["guideline"] == "Prefer worked examples."
    assert card["config"] == {"allow_subagents": False, "max_delegations": 2}
    assert card["binding"] == {
        "provider_id": provider_b,
        "model": "model-b",
        "params": {
            "temperature": 0.5,
            "top_p": 1.0,
            "max_output_tokens": 100,
            "reasoning_effort": "low",
        },
    }
    assert card["effective"] == {
        "provider_id": provider_b,
        "model": "model-b",
        "params": card["binding"]["params"],
        "source": "mode",
    }
    assert card["fixed"]["tools"] == sorted(card["fixed"]["tools"])
    assert "mode.switch" in card["fixed"]["tools"]
    assert SENTINEL not in patched.text

    modes = client.get("/api/v1/agent/modes", headers=headers).json()["modes"]
    assert [item["mode"] for item in modes] == ["chat", "build", "teach"]
    chat = modes[0]
    assert chat["binding"] is None
    assert chat["effective"] == {
        "provider_id": provider_a,
        "model": "model-a",
        "params": {},
        "source": "default",
    }

    # Parity: the cards' effective values are the resolver's own, field for field.
    actor = _actor_for(pg_factory, email)
    with pg_factory() as session:
        resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed("chat"))
    for mode_card in modes:
        resolution = resolved.mode(mode_card["mode"])
        assert resolution is not None
        assert mode_card["effective"] == {
            "provider_id": str(resolution.binding.provider_id),
            "model": resolution.binding.model,
            "params": resolution.binding.params,
            "source": resolution.source,
        }
        assert mode_card["guideline"] == resolution.guideline
        assert mode_card["config"] == resolution.config

    # Removing the mode binding falls back to default, through the resolver.
    removed = client.delete("/api/v1/agent/modes/teach/binding", headers=headers)
    assert removed.status_code == 204, removed.text
    teach = _mode_card(client, headers, "teach")
    assert teach["binding"] is None
    assert teach["effective"]["source"] == "default"
    assert teach["effective"]["model"] == "model-a"
    second = client.delete("/api/v1/agent/modes/teach/binding", headers=headers)
    assert second.status_code == 404


def test_mode_patch_partial_semantics_and_null_rules(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_id = _provider(client, headers)
    client.put(
        "/api/v1/agent/default",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers,
    )

    # Omitted fields are unchanged; a sent config object merges over the stored one.
    client.patch(
        "/api/v1/agent/modes/chat",
        json={"guideline": "Keep.", "config": {"max_delegations": 9}},
        headers=headers,
    )
    card = _mode_card(client, headers, "chat")
    assert card["guideline"] == "Keep."
    assert card["config"] == {"allow_subagents": True, "max_delegations": 9}
    client.patch(
        "/api/v1/agent/modes/chat",
        json={"config": {"allow_subagents": False}},
        headers=headers,
    )
    card = _mode_card(client, headers, "chat")
    assert card["config"] == {"allow_subagents": False, "max_delegations": 9}

    # Explicit null clears a guideline, resets a config, and is refused for the
    # binding identity fields.
    cleared = client.patch("/api/v1/agent/modes/chat", json={"guideline": None}, headers=headers)
    assert cleared.status_code == 200 and cleared.json()["guideline"] == ""
    reset = client.patch("/api/v1/agent/modes/chat", json={"config": None}, headers=headers)
    assert reset.status_code == 200, reset.text
    assert reset.json()["config"] == {"allow_subagents": True, "max_delegations": 4}
    refused = client.patch("/api/v1/agent/modes/chat", json={"provider_id": None}, headers=headers)
    assert refused.status_code == 422, refused.text
    assert refused.json()["details"]["fields"] == {"provider_id": "required"}

    # A model-only patch keeps the provider; a params-only patch replaces params.
    bound = client.put(
        "/api/v1/agent/bindings/main:chat",
        json={"provider_id": provider_id, "model": "model-a", "params": {"temperature": 0.2}},
        headers=headers,
    )
    assert bound.status_code == 200, bound.text
    moved = client.patch("/api/v1/agent/modes/chat", json={"model": "model-b"}, headers=headers)
    assert moved.status_code == 200, moved.text
    assert moved.json()["binding"] == {
        "provider_id": provider_id,
        "model": "model-b",
        "params": {"temperature": 0.2},
    }
    paramed = client.patch(
        "/api/v1/agent/modes/chat", json={"params": {"top_p": 0.9}}, headers=headers
    )
    assert paramed.json()["binding"]["params"] == {"top_p": 0.9}
    emptied = client.patch("/api/v1/agent/modes/chat", json={"params": None}, headers=headers)
    assert emptied.json()["binding"]["params"] == {}

    # An empty patch is a no-op read of the card.
    noop = client.patch("/api/v1/agent/modes/chat", json={}, headers=headers)
    assert noop.status_code == 200 and noop.json()["binding"]["model"] == "model-b"


def test_binding_params_validation_matrix(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_id = _provider(client, headers)

    for key in ("api_key", "base_url", "extra_headers", "tools", "stream"):
        refused = client.put(
            "/api/v1/agent/default",
            json={"provider_id": provider_id, "model": "model-a", "params": {key: 1}},
            headers=headers,
        )
        assert refused.status_code == 422, (key, refused.text)
        fields = refused.json()["details"]["fields"]
        assert fields[f"params.{key}"] == "unknown_param", (key, fields)
        assert fields["params"] == "unknown_param"

    bad = [
        ({"temperature": True}, "temperature"),
        ({"temperature": 2.01}, "temperature"),
        ({"top_p": False}, "top_p"),
        ({"top_p": -0.1}, "top_p"),
        ({"max_output_tokens": True}, "max_output_tokens"),
        ({"max_output_tokens": 1.5}, "max_output_tokens"),
        ({"max_output_tokens": 0}, "max_output_tokens"),
        ({"max_output_tokens": 200_001}, "max_output_tokens"),
        ({"reasoning_effort": "ultra"}, "reasoning_effort"),
    ]
    for params, field in bad:
        refused = client.put(
            "/api/v1/agent/bindings/default",
            json={"provider_id": provider_id, "model": "model-a", "params": params},
            headers=headers,
        )
        assert refused.status_code == 422, (params, refused.text)
        assert f"params.{field}" in refused.json()["details"]["fields"]

    good = client.put(
        "/api/v1/agent/bindings/default",
        json={
            "provider_id": provider_id,
            "model": "model-a",
            "params": {"temperature": 1, "reasoning_effort": "high"},
        },
        headers=headers,
    )
    assert good.status_code == 200, good.text
    assert good.json()["params"] == {"temperature": 1.0, "reasoning_effort": "high"}


def test_guideline_config_and_mode_validation(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True)

    refused = client.patch(
        "/api/v1/agent/modes/chat", json={"guideline": "x" * 1401}, headers=headers
    )
    assert refused.status_code == 422, refused.text
    assert refused.json()["details"]["fields"] == {"guideline": "too_long"}

    cases = [
        ({"surprise": True}, {"config": "unknown_keys"}),
        ({"allow_subagents": "yes"}, {"config.allow_subagents": "must_be_boolean"}),
        ({"max_delegations": True}, {"config.max_delegations": "must_be_integer"}),
        ({"max_delegations": 11}, {"config.max_delegations": "out_of_range"}),
    ]
    for config, fields in cases:
        refused = client.patch("/api/v1/agent/modes/chat", json={"config": config}, headers=headers)
        assert refused.status_code == 422, (config, refused.text)
        assert refused.json()["details"]["fields"] == fields

    # An unknown mode is a 422 here, the slice-A convention, never a silent default.
    for method, path in (
        ("PATCH", "/api/v1/agent/modes/grade"),
        ("DELETE", "/api/v1/agent/modes/grade/binding"),
        ("POST", "/api/v1/agent/modes/grade/test"),
    ):
        response = client.request(method, path, json={}, headers=headers)
        assert response.status_code == 422, (method, path, response.text)
        assert response.json()["details"]["fields"] == {"mode": "unknown_mode"}


def test_binding_key_grammar_orphan_and_disabled_provider_rules(pg_factory, tmp_path):
    client, email, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_id = _provider(client, headers)

    for key in ("main:grade", "sub:a", "chat", "DEFAULT", "sub:A1", "main:chat:extra"):
        refused = client.put(
            f"/api/v1/agent/bindings/{key}",
            json={"provider_id": provider_id, "model": "model-a"},
            headers=headers,
        )
        assert refused.status_code == 422, (key, refused.text)
        assert refused.json()["details"]["fields"] == {"key": "invalid"}

    ghost = client.put(
        "/api/v1/agent/bindings/sub:ghost-agent",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers,
    )
    assert ghost.status_code == 404, ghost.text

    builtin = client.put(
        "/api/v1/agent/bindings/sub:lesson-critic",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers,
    )
    assert builtin.status_code == 200, builtin.text
    assert builtin.json()["key"] == "sub:lesson-critic"

    # An unlisted model and a disabled provider are named refusals; a missing or
    # foreign provider is an invisible 404.
    unlisted = client.put(
        "/api/v1/agent/bindings/default",
        json={"provider_id": provider_id, "model": "nope"},
        headers=headers,
    )
    assert unlisted.status_code == 422, unlisted.text
    assert unlisted.json()["details"]["fields"] == {"model": "model_disabled"}
    foreign = client.put(
        "/api/v1/agent/bindings/default",
        json={"provider_id": str(uuid4()), "model": "model-a"},
        headers=headers,
    )
    assert foreign.status_code == 404, foreign.text

    off = client.patch(
        f"/api/v1/agent/providers/{provider_id}", json={"enabled": False}, headers=headers
    )
    assert off.status_code == 200, off.text
    disabled = client.put(
        "/api/v1/agent/bindings/default",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers,
    )
    assert disabled.status_code == 422, disabled.text
    assert disabled.json()["details"]["fields"] == {"provider_id": "provider_disabled"}

    # A hand-seeded orphan sub binding stays in the raw view, is refused on write,
    # and is ignored by resolution (the slice-A rule), never silently deleted.
    actor = _actor_for(pg_factory, email)
    with pg_factory() as session, session.begin():
        session.add(
            AgentBinding(
                tenant_id=actor.tenant_id,
                user_id=actor.user_id,
                agent_key="sub:ghost-agent",
                provider_id=UUID(provider_id),
                model="model-a",
                params={},
            )
        )
    listed = client.get("/api/v1/agent/bindings", headers=headers).json()["bindings"]
    assert "sub:ghost-agent" in {item["key"] for item in listed}
    assert (
        client.delete("/api/v1/agent/bindings/sub:ghost-agent", headers=headers).status_code == 404
    )
    listed = client.get("/api/v1/agent/bindings", headers=headers).json()["bindings"]
    assert "sub:ghost-agent" in {item["key"] for item in listed}


# -- Agents ------------------------------------------------------------------------


def test_agents_crud_cards_export_and_model_binding(pg_factory, tmp_path):
    client, email, headers_b = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_a = _provider(client, headers_b, name="Provider A")
    provider_b = _provider(client, headers_b, name="Provider B", models=("model-b",))
    client.put(
        "/api/v1/agent/default",
        json={"provider_id": provider_a, "model": "model-a"},
        headers=headers_b,
    )

    created = client.post(
        "/api/v1/agent/agents", json={"source_text": _doc("fact-check")}, headers=headers_b
    )
    assert created.status_code == 201, created.text
    card = created.json()
    assert set(card) == {
        "key",
        "name",
        "description",
        "builtin",
        "fixed",
        "enabled",
        "available",
        "source_sha",
        "source_text",
        "binding",
        "effective",
        "tools",
        "skills",
        "modes",
    }
    assert card["key"] == "sub:fact-check" and card["builtin"] is False
    assert card["fixed"] is False and card["enabled"] is True and card["available"] is True
    assert card["binding"] is None
    assert card["effective"] == {"model": "model-a", "source": "main:chat"}
    assert provider_a not in created.text and SENTINEL not in created.text

    agents = client.get("/api/v1/agent/agents", headers=headers_b).json()["agents"]
    assert [item["name"] for item in agents[:2]] == ["lesson-critic", "researcher"]
    builtin = agents[0]
    assert builtin["builtin"] is True and builtin["fixed"] is True
    assert builtin["effective"] == {"model": "model-a", "source": "main:chat"}

    bound = client.put(
        "/api/v1/agent/agents/fact-check/model",
        json={"provider_id": provider_b, "model": "model-b", "params": {"temperature": 0.3}},
        headers=headers_b,
    )
    assert bound.status_code == 200, bound.text
    assert bound.json() == {
        "key": "sub:fact-check",
        "provider_id": provider_b,
        "model": "model-b",
        "params": {"temperature": 0.3},
    }
    card = _agent_card(client, headers_b, "fact-check")
    assert card["binding"]["provider_id"] == provider_b
    assert card["effective"] == {"model": "model-b", "source": "agent"}

    # Export carries no provider id, and a second account can import it as a valid
    # but unbound agent (its binding is None until it binds its own provider).
    exported = client.get("/api/v1/agent/agents/fact-check/export", headers=headers_b)
    assert exported.status_code == 200, exported.text
    portable = exported.json()["source_text"]
    assert provider_b not in portable and provider_b not in exported.text
    assert "provider_id" not in portable and SENTINEL not in portable

    unbound = client.delete("/api/v1/agent/agents/fact-check/model", headers=headers_b)
    assert unbound.status_code == 204, unbound.text
    assert _agent_card(client, headers_b, "fact-check")["effective"] == {
        "model": "model-a",
        "source": "main:chat",
    }

    # PATCH: enabled flips without touching the document; nulls are refused; a new
    # document re-projects in the same save.
    disabled = client.patch(
        "/api/v1/agent/agents/fact-check", json={"enabled": False}, headers=headers_b
    )
    assert disabled.status_code == 200 and disabled.json()["enabled"] is False
    assert disabled.json()["available"] is False
    for body in ({"enabled": None}, {"enabled": "false"}, {"source_text": None}):
        refused = client.patch("/api/v1/agent/agents/fact-check", json=body, headers=headers_b)
        assert refused.status_code == 422, (body, refused.text)
    updated = client.patch(
        "/api/v1/agent/agents/fact-check",
        json={"source_text": _doc("fact-check", description="Rechecks every number.")},
        headers=headers_b,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["description"] == "Rechecks every number."
    assert updated.json()["enabled"] is False  # omitted enabled is unchanged
    client.patch("/api/v1/agent/agents/fact-check", json={"enabled": True}, headers=headers_b)

    invalid = client.patch(
        "/api/v1/agent/agents/fact-check",
        json={"source_text": "no frontmatter"},
        headers=headers_b,
    )
    assert invalid.status_code == 422, invalid.text
    assert invalid.json()["details"]["fields"] == {"source_text": "invalid_agent_file"}
    assert (
        client.patch(
            "/api/v1/agent/agents/ghost-agent", json={"enabled": False}, headers=headers_b
        ).status_code
        == 404
    )
    # Built-ins are fixed: no PATCH or DELETE through the user routes.
    assert (
        client.patch(
            "/api/v1/agent/agents/researcher", json={"enabled": False}, headers=headers_b
        ).status_code
        == 404
    )
    assert client.delete("/api/v1/agent/agents/researcher", headers=headers_b).status_code == 404

    # The exported document imports for another account, unbound.
    _email_c, headers_c = _join_same_tenant(client, pg_factory, email)
    imported = client.post(
        "/api/v1/agent/agents", json={"source_text": portable}, headers=headers_c
    )
    assert imported.status_code == 201, imported.text
    assert imported.json()["binding"] is None

    headers_b = _login(client, email)
    deleted = client.delete("/api/v1/agent/agents/fact-check", headers=headers_b)
    assert deleted.status_code == 204, deleted.text
    names = [
        item["name"]
        for item in client.get("/api/v1/agent/agents", headers=headers_b).json()["agents"]
    ]
    assert "fact-check" not in names
    assert (
        client.patch(
            "/api/v1/agent/agents/fact-check", json={"enabled": True}, headers=headers_b
        ).status_code
        == 404
    )


def test_agent_limits_and_skill_reference_refusals(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    created_skill = client.post(
        "/api/v1/agent/skills",
        json={"name": "claim-check", "description": "Check a claim", "body": "Trace it."},
        headers=headers,
    )
    assert created_skill.status_code == 201, created_skill.text
    referenced = client.post(
        "/api/v1/agent/agents",
        json={"source_text": _doc("fact-check", skills=("claim-check",))},
        headers=headers,
    )
    assert referenced.status_code == 201, referenced.text
    missing = client.post(
        "/api/v1/agent/agents",
        json={"source_text": _doc("other-agent", skills=("missing-skill",))},
        headers=headers,
    )
    assert missing.status_code == 422, missing.text
    assert missing.json()["details"]["fields"] == {"skills": "unknown_skill"}

    def create(name):
        return client.post(
            "/api/v1/agent/agents", json={"source_text": _doc(name)}, headers=headers
        )

    names = ["fact-check"] + [f"agent-{index:02d}" for index in range(1, 6)]
    for name in names[1:]:
        assert create(name).status_code == 201, name
    seventh = create("agent-06")
    assert seventh.status_code == 422, seventh.text
    assert seventh.json()["details"]["fields"] == {"subagents": "too_many_enabled"}

    for name in names:
        patched = client.patch(
            f"/api/v1/agent/agents/{name}", json={"enabled": False}, headers=headers
        )
        assert patched.status_code == 200, (name, patched.text)
    for index in range(6, 10):
        created = create(f"agent-{index:02d}")
        assert created.status_code == 201, created.text
        client.patch(
            f"/api/v1/agent/agents/agent-{index:02d}",
            json={"enabled": False},
            headers=headers,
        )
    eleventh = create("agent-10")
    assert eleventh.status_code == 422, eleventh.text
    assert eleventh.json()["details"]["fields"] == {"subagents": "too_many"}


# -- Skills (user library beside the legacy workspace surface) -------------------------


def test_user_skills_crud_limits_reserved_names_and_legacy_dispatch(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True)

    assert client.get("/api/v1/agent/skills", headers=headers).json() == {"skills": []}
    created = client.post(
        "/api/v1/agent/skills",
        json={
            "name": "my-skill",
            "description": "Mine",
            "body": "Do mine.",
            "enabled": True,
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    skill = created.json()
    assert skill["name"] == "my-skill" and skill["body"] == "Do mine."
    skill_id = skill["id"]

    reserved = client.post(
        "/api/v1/agent/skills",
        json={"name": "hint-ladder", "description": "Shadow", "body": "Body."},
        headers=headers,
    )
    assert reserved.status_code == 422, reserved.text
    assert reserved.json()["details"]["fields"] == {"name": "reserved"}
    duplicate = client.post(
        "/api/v1/agent/skills",
        json={"name": "MY-SKILL", "description": "Again", "body": "Body."},
        headers=headers,
    )
    # Names are case-insensitive identifiers in the service: MY-SKILL is invalid
    # shape first, a same-case retry is the name_taken refusal.
    assert duplicate.status_code == 422, duplicate.text
    taken = client.post(
        "/api/v1/agent/skills",
        json={"name": "my-skill", "description": "Again", "body": "Body."},
        headers=headers,
    )
    assert taken.status_code == 422
    assert taken.json()["details"]["fields"] == {"name": "name_taken"}

    patched = client.patch(
        f"/api/v1/agent/skills/{skill_id}",
        json={"description": "Mine, updated", "enabled": False},
        headers=headers,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["description"] == "Mine, updated"
    assert patched.json()["body"] == "Do mine."  # omitted body is unchanged
    assert patched.json()["enabled"] is False
    for body in ({"enabled": None}, {"description": None}, {"body": None}):
        refused = client.patch(f"/api/v1/agent/skills/{skill_id}", json=body, headers=headers)
        assert refused.status_code == 422, (body, refused.text)
    assert (
        client.patch(
            f"/api/v1/agent/skills/{uuid4()}", json={"enabled": True}, headers=headers
        ).status_code
        == 404
    )

    # The legacy workspace surface still works at the same paths when the flag is on:
    # a {content} POST adds a workspace card and a name PATCH toggles it.
    legacy = client.post(
        "/api/v1/agent/skills",
        json={
            "content": (
                "---\nname: exam-drill\ndescription: Drill past-exam questions\n---\n\nBody.\n"
            )
        },
        headers=headers,
    )
    assert legacy.status_code == 201, legacy.text
    toggled = client.patch(
        "/api/v1/agent/skills/exam-drill", json={"enabled": False}, headers=headers
    )
    assert toggled.status_code == 200 and toggled.json()["enabled"] is False
    refused = client.patch(
        "/api/v1/agent/skills/hint-ladder", json={"enabled": False}, headers=headers
    )
    assert refused.status_code == 422, refused.text
    assert refused.json()["details"]["fields"] == {"name": "builtin_not_toggleable"}
    # ...while the flag-on GET is the actor's own library only.
    listed = client.get("/api/v1/agent/skills", headers=headers).json()["skills"]
    assert [item["name"] for item in listed] == ["my-skill"]

    for index in range(1, 20):
        made = client.post(
            "/api/v1/agent/skills",
            json={
                "name": f"skill-{index:02d}",
                "description": f"Skill {index}",
                "body": "Body.",
            },
            headers=headers,
        )
        assert made.status_code == 201, made.text
    too_many = client.post(
        "/api/v1/agent/skills",
        json={"name": "one-more", "description": "Extra", "body": "Body."},
        headers=headers,
    )
    assert too_many.status_code == 422, too_many.text
    assert too_many.json()["details"]["fields"] == {"skills": "too_many"}

    deleted = client.delete(f"/api/v1/agent/skills/{skill_id}", headers=headers)
    assert deleted.status_code == 204, deleted.text
    assert client.delete(f"/api/v1/agent/skills/{skill_id}", headers=headers).status_code == 404
    names = {
        item["name"]
        for item in client.get("/api/v1/agent/skills", headers=headers).json()["skills"]
    }
    assert "my-skill" not in names and len(names) == 19


# -- Scoping ------------------------------------------------------------------------


def test_other_users_rows_are_invisible_and_unwritable(pg_factory, tmp_path):
    client, email_a, headers_a = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_id = _provider(client, headers_a)
    client.put(
        "/api/v1/agent/default",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers_a,
    )
    client.patch("/api/v1/agent/modes/teach", json={"guideline": "A only."}, headers=headers_a)
    client.post("/api/v1/agent/agents", json={"source_text": _doc("fact-check")}, headers=headers_a)
    skill = client.post(
        "/api/v1/agent/skills",
        json={"name": "my-skill", "description": "Mine", "body": "Body."},
        headers=headers_a,
    ).json()

    _, headers_b = _join_same_tenant(client, pg_factory, email_a, role="learner")
    assert client.get("/api/v1/agent/default", headers=headers_b).json() == {"binding": None}
    assert client.get("/api/v1/agent/bindings", headers=headers_b).json() == {"bindings": []}
    teach = _mode_card(client, headers_b, "teach")
    assert teach["guideline"] == "" and teach["binding"] is None
    assert teach["effective"]["model"] is None
    assert teach["effective"]["reason"] == "mode_model_unconfigured"
    names = [
        item["name"]
        for item in client.get("/api/v1/agent/agents", headers=headers_b).json()["agents"]
    ]
    assert names == ["lesson-critic", "researcher"]
    assert client.get("/api/v1/agent/skills", headers=headers_b).json() == {"skills": []}

    attempts = [
        ("PUT", "/api/v1/agent/bindings/default", {"provider_id": provider_id, "model": "model-a"}),
        ("PATCH", "/api/v1/agent/modes/teach", {"provider_id": provider_id}),
        ("PATCH", "/api/v1/agent/agents/fact-check", {"enabled": False}),
        ("DELETE", "/api/v1/agent/agents/fact-check", None),
        (
            "PUT",
            "/api/v1/agent/agents/fact-check/model",
            {"provider_id": provider_id, "model": "model-a"},
        ),
        ("PATCH", f"/api/v1/agent/skills/{skill['id']}", {"enabled": False}),
        ("DELETE", f"/api/v1/agent/skills/{skill['id']}", None),
        ("DELETE", f"/api/v1/agent/providers/{provider_id}", None),
    ]
    for method, path, body in attempts:
        response = client.request(method, path, json=body, headers=headers_b)
        assert response.status_code == 404, (method, path, response.status_code, response.text)
    assert (
        client.get("/api/v1/agent/agents/fact-check/export", headers=headers_b).status_code == 404
    )

    # No admin gate on the personal routes: B binds B's own provider as a learner.
    own_provider = _provider(client, headers_b, name="B provider")
    bound = client.put(
        "/api/v1/agent/default",
        json={"provider_id": own_provider, "model": "model-a"},
        headers=headers_b,
    )
    assert bound.status_code == 200, bound.text

    headers_a = _login(client, email_a)
    assert _mode_card(client, headers_a, "teach")["guideline"] == "A only."
    assert _agent_card(client, headers_a, "fact-check")["enabled"] is True


# -- Provider kinds, per-model routes, in-use conflicts ---------------------------------


def test_provider_kinds_per_model_routes_and_in_use_conflicts(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_id = _provider(client, headers)

    kinds = client.get("/api/v1/agent/provider-kinds", headers=headers)
    assert kinds.status_code == 200, kinds.text
    assert {"openai", "anthropic"} <= {item["id"] for item in kinds.json()["kinds"]}

    added = client.post(
        f"/api/v1/agent/providers/{provider_id}/models",
        json={"model_id": "new-model"},
        headers=headers,
    )
    assert added.status_code == 201, added.text
    assert [m["model_id"] for m in added.json()["models"]] == ["model-a", "model-b", "new-model"]

    duplicate = client.post(
        f"/api/v1/agent/providers/{provider_id}/models",
        json={"model_id": "NEW-MODEL"},
        headers=headers,
    )
    assert duplicate.status_code == 422, duplicate.text
    assert duplicate.json()["details"]["fields"] == {"models": "duplicate_model_id"}

    patched = client.patch(
        f"/api/v1/agent/providers/{provider_id}/models/new-model",
        json={"display_name": "New", "hidden": True},
        headers=headers,
    )
    assert patched.status_code == 200, patched.text
    entry = next(m for m in patched.json()["models"] if m["model_id"] == "new-model")
    assert entry["display_name"] == "New" and entry["hidden"] is True
    assert (
        client.patch(
            f"/api/v1/agent/providers/{provider_id}/models/ghost",
            json={"hidden": True},
            headers=headers,
        ).status_code
        == 404
    )
    removed = client.delete(
        f"/api/v1/agent/providers/{provider_id}/models/new-model", headers=headers
    )
    assert removed.status_code == 204, removed.text

    client.put(
        "/api/v1/agent/bindings/default",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers,
    )
    client.put(
        "/api/v1/agent/bindings/main:chat",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers,
    )
    blocked_model = client.delete(
        f"/api/v1/agent/providers/{provider_id}/models/model-a", headers=headers
    )
    assert blocked_model.status_code == 409, blocked_model.text
    assert blocked_model.json()["details"]["keys"] == ["default", "main:chat"]
    assert blocked_model.json()["details"]["reason"] == "model_in_use"

    blocked_provider = client.delete(f"/api/v1/agent/providers/{provider_id}", headers=headers)
    assert blocked_provider.status_code == 409, blocked_provider.text
    assert blocked_provider.json()["details"]["keys"] == ["default", "main:chat"]
    assert blocked_provider.json()["details"]["reason"] == "provider_in_use"

    assert client.delete("/api/v1/agent/bindings/default", headers=headers).status_code == 204
    assert client.delete("/api/v1/agent/bindings/main:chat", headers=headers).status_code == 204
    assert (
        client.delete(
            f"/api/v1/agent/providers/{provider_id}/models/model-a", headers=headers
        ).status_code
        == 204
    )
    assert (
        client.delete(f"/api/v1/agent/providers/{provider_id}", headers=headers).status_code == 204
    )


def test_per_model_routes_accept_wire_names_containing_slashes(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_id = _provider(client, headers)
    wire = "openai/gpt-4.1"
    added = client.post(
        f"/api/v1/agent/providers/{provider_id}/models",
        json={"model_id": wire},
        headers=headers,
    )
    assert added.status_code == 201, added.text
    patched = client.patch(
        f"/api/v1/agent/providers/{provider_id}/models/{wire}",
        json={"display_name": "Routed", "hidden": True},
        headers=headers,
    )
    assert patched.status_code == 200, patched.text
    entry = next(m for m in patched.json()["models"] if m["model_id"] == wire)
    assert entry["display_name"] == "Routed" and entry["hidden"] is True
    assert (
        client.patch(
            f"/api/v1/agent/providers/{provider_id}/models/{wire}",
            json={"display_name": "Again"},
            headers=headers,
        ).json()["models"][-1]["display_name"]
        == "Again"
    )
    assert (
        client.delete(
            f"/api/v1/agent/providers/{provider_id}/models/{wire}", headers=headers
        ).status_code
        == 204
    )
    assert wire not in [
        m["model_id"]
        for m in client.get("/api/v1/agent/providers", headers=headers).json()["providers"][0][
            "models"
        ]
    ]


# -- Live test routes (transport mocked at the probe seam) -------------------------------


def test_test_routes_probe_through_the_mocked_seam(pg_factory, tmp_path, monkeypatch):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True, agent_enabled=True)
    provider_id = _provider(client, headers)
    client.put(
        "/api/v1/agent/default",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers,
    )
    client.post("/api/v1/agent/agents", json={"source_text": _doc("fact-check")}, headers=headers)

    seen = []

    def fake_probe(binding):
        seen.append((binding.model, binding.base_url))
        return {"ok": True, "latency_ms": 3}

    def boom(*args, **kwargs):
        raise AssertionError("a test route dialled the provider transport")

    monkeypatch.setattr(agent_settings_router, "_probe_binding", fake_probe)
    # The real transport probe sits behind _probe_binding; if the route ever reached
    # it, this guard would fail the test instead of touching a network.
    from mytutoros.platform.agent import settings_router

    monkeypatch.setattr(settings_router, "_probe", boom)

    mode_test = client.post("/api/v1/agent/modes/teach/test", headers=headers)
    assert mode_test.status_code == 200, mode_test.text
    assert mode_test.json() == {"ok": True, "latency_ms": 3}
    agent_test = client.post("/api/v1/agent/agents/fact-check/test", headers=headers)
    assert agent_test.status_code == 200, agent_test.text
    assert seen == [("model-a", BASE_URL), ("model-a", BASE_URL)]

    monkeypatch.setattr(
        agent_settings_router,
        "_probe_binding",
        lambda binding: {"ok": False, "code": "provider_unavailable", "reason": "invalid_key"},
    )
    failed = client.post("/api/v1/agent/modes/chat/test", headers=headers)
    assert failed.status_code == 200 and failed.json()["reason"] == "invalid_key"

    assert client.post("/api/v1/agent/modes/grade/test", headers=headers).status_code == 422
    assert client.post("/api/v1/agent/agents/ghost-agent/test", headers=headers).status_code == 404

    # A disabled provider never reaches the probe: the resolver refuses first.
    client.patch(f"/api/v1/agent/providers/{provider_id}", json={"enabled": False}, headers=headers)
    refused = client.post("/api/v1/agent/modes/chat/test", headers=headers)
    assert refused.status_code == 503, refused.text
    assert refused.json()["details"]["reason"] == "provider_disabled"


def test_test_routes_refuse_like_settings_test_when_agent_off_or_no_limiter(pg_factory, tmp_path):
    off_client, _, off_headers = _seed(pg_factory, tmp_path, agent_settings=True)
    refused = off_client.post("/api/v1/agent/modes/chat/test", headers=off_headers)
    assert refused.status_code == 503, refused.text
    assert refused.json()["code"] == "provider_unavailable"
    assert refused.json()["details"]["reason"] == "disabled"

    no_limiter, _, headers = _seed(pg_factory, tmp_path, agent_settings=True, agent_enabled=True)
    # Drop the limiter after sign-in: /auth/session itself uses it, while the test route
    # must refuse with rate_limit_store_missing before resolving anything.
    no_limiter.app.state.rate_limiter = None
    refused = no_limiter.post("/api/v1/agent/modes/chat/test", headers=headers)
    assert refused.status_code == 503, refused.text
    assert refused.json()["details"]["reason"] == "rate_limit_store_missing"


# -- Query counts ---------------------------------------------------------------------


def _count_selects(pg_factory, run):
    with pg_factory() as session:
        engine = session.get_bind()
    statements = []

    def record(conn, cursor, statement, parameters, context, executemany):  # noqa: ARG001
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        run()
    finally:
        event.remove(engine, "before_cursor_execute", record)
    return len(statements)


def test_modes_and_agents_reads_are_bounded_bulk_queries(pg_factory, tmp_path):
    client, _, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_id = _provider(client, headers)
    client.put(
        "/api/v1/agent/default",
        json={"provider_id": provider_id, "model": "model-a"},
        headers=headers,
    )
    client.post("/api/v1/agent/agents", json={"source_text": _doc("fact-check")}, headers=headers)

    modes_once = _count_selects(
        pg_factory, lambda: client.get("/api/v1/agent/modes", headers=headers)
    )
    agents_once = _count_selects(
        pg_factory, lambda: client.get("/api/v1/agent/agents", headers=headers)
    )
    # Two more agents must not buy two more rounds of queries (auth included).
    client.post("/api/v1/agent/agents", json={"source_text": _doc("agent-01")}, headers=headers)
    client.post("/api/v1/agent/agents", json={"source_text": _doc("agent-02")}, headers=headers)
    agents_thrice = _count_selects(
        pg_factory, lambda: client.get("/api/v1/agent/agents", headers=headers)
    )
    assert modes_once <= 40, modes_once
    assert agents_once <= 40, agents_once
    assert agents_thrice <= agents_once + 3, (agents_once, agents_thrice)


def test_agent_card_effective_source_is_document_when_the_document_supplies_the_model(
    pg_factory, tmp_path
):
    client, email, headers = _seed(pg_factory, tmp_path, agent_settings=True)
    provider_a = _provider(client, headers, name="Provider A", models=("model-a",))
    provider_b = _provider(client, headers, name="Provider B", models=("model-b",))
    client.put(
        "/api/v1/agent/default",
        json={"provider_id": provider_a, "model": "model-a"},
        headers=headers,
    )
    doc = _doc("fact-check").replace("tools: [lesson.read]", "model: model-b\ntools: [lesson.read]")
    created = client.post("/api/v1/agent/agents", json={"source_text": doc}, headers=headers)
    assert created.status_code == 201, created.text
    # No binding yet: the document names a wire model no provider is bound to serve.
    card = _agent_card(client, headers, "fact-check")
    assert card["effective"] == {
        "model": None,
        "source": "document",
        "reason": "model_disabled",
    }
    assert card["available"] is False
    # A provider-only binding (empty model) lets the document's model resolve on that provider.
    actor = _actor_for(pg_factory, email)
    with pg_factory() as session:
        session.add(
            AgentBinding(
                tenant_id=actor.tenant_id,
                user_id=actor.user_id,
                agent_key="sub:fact-check",
                provider_id=UUID(provider_b),
                model="",
                params={},
            )
        )
        session.commit()
    card = _agent_card(client, headers, "fact-check")
    assert card["available"] is True
    assert card["effective"] == {"model": "model-b", "source": "document"}
