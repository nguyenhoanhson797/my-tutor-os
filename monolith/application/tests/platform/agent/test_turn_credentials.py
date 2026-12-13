"""One run resolves its own provider credential, and the usage row says who paid.

Unit tests use a stub session (no database) and capture the client config. The scripted loop test
proves the resolved layer reaches the client builder and that ``billing`` reaches the usage map;
the failure test proves a resolution refusal carries a reason the worker can publish.
"""

from __future__ import annotations

import asyncio
import base64
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import keyvault, run_limits, turn_credentials
from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent.tools import build_agent_tools
from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from mytutoros.runtime.agentic import client as agentic_client

KEK = bytes([7]) * 32
ENV = {"PLATFORM_AGENT_KEY_ENCRYPTION_KEY": base64.urlsafe_b64encode(KEK).decode()}
TENANT = uuid4()
MEMBER = uuid4()
SECRET = "sk-live-0123456789abcdef"
ENDPOINT = "https://api.example.test/v1"


class _Scalars:
    def __init__(self, rows):
        self._rows = list(rows)

    def all(self):
        return list(self._rows)


class _Session:
    """The calls ``resolve_turn`` reaches: one layer load, one flag read, no writes."""

    def __init__(self, *, rows=(), allow_platform_key=False):
        self._rows = list(rows)
        self._allow = allow_platform_key

    def scalars(self, statement):  # noqa: ARG002
        return _Scalars(self._rows)

    def scalar(self, statement):  # noqa: ARG002
        return SimpleNamespace(allow_platform_key=self._allow) if self._allow else None


def _row(scope, *, provider="openai", model="gpt-4o-mini", base_url=None, sealed=None, last4=None):
    return SimpleNamespace(
        scope=scope,
        user_id=MEMBER if scope == "user" else None,
        provider=provider,
        model=model,
        base_url=base_url,
        key_ciphertext=sealed,
        key_last4=last4,
    )


def _sealed(scope_id=TENANT, provider="openai", key=SECRET):
    return keyvault.seal(KEK, key, aad=keyvault.generation(TENANT, scope_id, provider))


@pytest.fixture(autouse=True)
def kek(monkeypatch):
    monkeypatch.setenv(
        "PLATFORM_AGENT_KEY_ENCRYPTION_KEY", ENV["PLATFORM_AGENT_KEY_ENCRYPTION_KEY"]
    )


@pytest.fixture
def captured(monkeypatch):
    seen = {}

    def fake_build(config):
        seen["config"] = config
        return "client"

    monkeypatch.setattr(agentic_client, "build_openai_client", fake_build)
    return seen


def _resolve(rows=(), *, allow=False):
    return turn_credentials.resolve_turn(
        _Session(rows=rows, allow_platform_key=allow),
        ActorContext(MEMBER, TENANT, uuid4()),
    )


def test_a_user_key_wins_and_is_reported_as_byok(captured):
    resolved = _resolve([_row("user", sealed=_sealed(MEMBER), last4="cdef")])
    assert resolved.billing == "byok"
    client, model, binding, _ = agent_loop._production_llm(resolved)
    assert client == "client"
    assert model == "gpt-4o-mini"
    assert binding == "openai"
    assert captured["config"].api_key == SECRET
    # The resolved value carries the key; its repr does not.
    assert SECRET not in repr(resolved)


def test_a_workspace_key_is_used_when_the_member_has_none(captured):
    resolved = _resolve([_row("workspace", model="gpt-4.1", sealed=_sealed(), last4="cdef")])
    assert resolved.billing == "byok"
    client, model, _, _ = agent_loop._production_llm(resolved)
    assert client == "client"
    assert model == "gpt-4.1"


def test_the_platform_key_needs_the_admin_flag(captured, monkeypatch):
    monkeypatch.setenv("PLATFORM_LLM_PROVIDER", "openai")
    monkeypatch.setenv("PLATFORM_LLM_MODEL", "gpt-4o-mini")
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", ENDPOINT)
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "platform-key")

    with pytest.raises(PlatformError) as refused:
        _resolve(allow=False)
    assert refused.value.code == "provider_unavailable"
    assert refused.value.details["reason"] == "not_configured"

    resolved = _resolve(allow=True)
    assert resolved.billing is None
    agent_loop._production_llm(resolved)
    assert captured["config"].api_key == "platform-key"


def test_the_platform_key_defaults_to_openai_when_no_provider_is_set(captured, monkeypatch):
    # The documented deployment sets only base URL, model and key; never PLATFORM_LLM_PROVIDER.
    monkeypatch.delenv("PLATFORM_LLM_PROVIDER", raising=False)
    monkeypatch.setenv("PLATFORM_LLM_MODEL", "gpt-4o-mini")
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", ENDPOINT)
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "platform-key")

    resolved = _resolve(allow=True)
    assert resolved.billing is None
    assert resolved.provider == "openai"
    assert resolved.binding == "openai"
    agent_loop._production_llm(resolved)
    assert captured["config"].api_key == "platform-key"


def test_an_unreadable_stored_key_refuses_instead_of_falling_back(monkeypatch):
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "platform-key")
    with pytest.raises(PlatformError) as refused:
        _resolve([_row("user", sealed="v1.AAAA", last4="cdef")], allow=True)
    assert refused.value.details["reason"] == "key_unreadable"


def test_a_stored_base_url_is_checked_again_before_the_client_is_built(captured):
    with pytest.raises(PlatformError) as refused:
        _resolve(
            [_row("user", base_url="http://api.example.com/v1", sealed=_sealed(MEMBER))],
        )
    assert refused.value.details["reason"] == "unsafe_endpoint"
    assert "config" not in captured


def test_a_member_url_with_a_workspace_key_refuses_at_send_and_test_sites(captured, monkeypatch):
    # #37/#38/#61: the member's row sets only the endpoint, the workspace row pays. Neither
    # the turn (send) nor the settings test-connection may send the workspace key there.
    from mytutoros.platform.agent import settings_service

    monkeypatch.setattr(turn_credentials, "require_safe_endpoint", lambda url: url)
    rows = [
        _row("user", base_url="https://member.example.test/v1"),
        _row("workspace", sealed=_sealed(), last4="cdef"),
    ]
    with pytest.raises(PlatformError) as refused:
        _resolve(rows)
    assert refused.value.details["reason"] == "key_url_layer_mismatch"
    assert "config" not in captured

    with pytest.raises(PlatformError) as refused:
        settings_service.resolved_endpoint(
            _Session(rows=rows), ActorContext(MEMBER, TENANT, uuid4())
        )
    assert refused.value.details["reason"] == "key_url_layer_mismatch"


def test_a_workspace_url_with_the_workspace_key_still_resolves(captured, monkeypatch):
    monkeypatch.setattr(turn_credentials, "require_safe_endpoint", lambda url: url)
    resolved = _resolve(
        [
            _row(
                "workspace",
                base_url="https://ws.example.test/v1",
                sealed=_sealed(),
                last4="cdef",
            )
        ]
    )
    assert resolved.billing == "byok"
    assert resolved.base_url == "https://ws.example.test/v1"
    assert resolved.api_key == SECRET


def test_missing_settings_refuse_with_not_configured(captured):
    with pytest.raises(PlatformError) as refused:
        _resolve()
    assert refused.value.details["reason"] == "not_configured"


def test_a_saved_user_key_reaches_the_client(planner_db, monkeypatch, captured):
    """The real write path: save_key seals it, resolve_turn opens exactly that row."""
    from mytutoros.platform.agent.models import (
        AgentModelSettings,
        AgentPolicySettings,
        AgentSettingsAudit,
        ProviderProfile,
    )
    from mytutoros.platform.agent.settings_service import save_key

    session, actor, *_ = planner_db
    # The settings row's tutor choice references the profile table, so it is created first.
    for model in (ProviderProfile, AgentModelSettings, AgentPolicySettings, AgentSettingsAudit):
        model.__table__.create(session.connection(), checkfirst=True)
    monkeypatch.setenv(
        "PLATFORM_AGENT_KEY_ENCRYPTION_KEY", ENV["PLATFORM_AGENT_KEY_ENCRYPTION_KEY"]
    )

    save_key(
        session,
        actor,
        {"scope": "user", "provider": "openai", "model": "gpt-4o-mini", "api_key": SECRET},
    )
    resolved = turn_credentials.resolve_turn(session, actor)
    assert resolved.billing == "byok"
    assert resolved.model == "gpt-4o-mini"
    agent_loop._production_llm(resolved)
    assert captured["config"].api_key == SECRET


def test_the_legacy_turn_settings_use_the_resolved_endpoint_and_key():
    from mytutoros.platform.agent.gateway import provider_settings_for

    settings = provider_settings_for(_resolved())
    assert settings.base_url == ENDPOINT
    assert settings.model == "gpt-4o-mini"
    assert settings.api_key == SECRET
    # An openai row without a base URL falls back to the catalog endpoint, not to the env model.
    bare = turn_credentials.ResolvedTurn(
        provider="openai",
        model="gpt-4.1",
        base_url=None,
        api_key=SECRET,
        binding="openai",
    )
    assert provider_settings_for(bare).base_url == "https://api.openai.com/v1"


def test_a_legacy_task_hands_its_resolved_credential_to_the_gateway(monkeypatch):
    from contextlib import nullcontext

    from mytutoros.platform.agent import tasks
    from mytutoros.platform.agent.policy import AgentPolicy

    sentinel = _resolved()
    seen = {}

    class _Gateway:
        supports_resolved_turn = True
        resolved_turns_enabled = True
        policy = AgentPolicy(enabled=True)

        def run(self, actor, task_type, context, prompt, sid, pulse, **kwargs):
            seen["resolved"] = kwargs.get("resolved")
            return {"text": "ok"}, {"total_tokens": 1, "total_cost_usd": 0.0}, {}

    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(handler, "_agent_session", lambda: nullcontext(object()))
    monkeypatch.setattr(
        "mytutoros.platform.agent.tasks.resolve_turn", lambda session, actor, *_: sentinel
    )
    loaded = SimpleNamespace(
        task_id=uuid4(),
        task_type="tutor",
        prompt="",
        context={},
        scope=None,
    )
    output, _, _ = handler.run(loaded, SimpleNamespace(actor=object()))
    assert output == {"text": "ok"}
    assert seen["resolved"] is sentinel


def test_a_legacy_resolution_refusal_is_published_before_it_fails(monkeypatch):
    from contextlib import nullcontext

    from mytutoros.platform.agent import tasks
    from mytutoros.platform.agent.policy import AgentPolicy

    recorded = []

    class _Gateway:
        supports_resolved_turn = True
        resolved_turns_enabled = True
        policy = AgentPolicy(enabled=True)

        def run(self, *args, **kwargs):  # pragma: no cover - it must not be reached
            raise AssertionError("the gateway must not run without a credential")

    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(handler, "_agent_session", lambda: nullcontext(object()))
    monkeypatch.setattr(
        handler,
        "_store_event",
        lambda task_id, kind, payload, scope=None: recorded.append((kind, payload)),
    )
    monkeypatch.setattr(
        "mytutoros.platform.agent.tasks.resolve_turn",
        lambda session, actor, *_: (_ for _ in ()).throw(
            PlatformError(
                "provider_unavailable", "not configured", details={"reason": "not_configured"}
            )
        ),
    )
    loaded = SimpleNamespace(task_id=uuid4(), task_type="tutor", prompt="", context={}, scope=None)
    with pytest.raises(PlatformError):
        handler.run(loaded, SimpleNamespace(actor=object()))
    assert recorded == [("error", {"code": "provider_unavailable", "reason": "not_configured"})]


def test_the_quiz_tool_uses_the_resolved_byok_key_not_the_environment(monkeypatch):
    """Finding: auxiliary model calls were built from env at gateway construction.

    BYOK present, environment absent: the completion handed to ``quiz.generate`` must carry the
    member's credential, and must not be the gateway's own (here absent) completion.
    """
    from contextlib import nullcontext
    import json

    from mytutoros.platform.agent import tasks
    from mytutoros.platform.agent.policy import AgentPolicy
    from mytutoros.platform.agent.tools.builder import QuizGenerateTool

    for name in ("PLATFORM_LLM_BASE_URL", "PLATFORM_LLM_MODEL", "PLATFORM_LLM_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    seen = {}

    def fake_make_completion(settings, **kwargs):  # noqa: ARG001
        seen["settings"] = settings
        seen["max_tokens"] = kwargs.get("max_tokens")
        seen["timeout"] = kwargs.get("timeout")

        async def complete(prompt, system):  # noqa: ARG001
            seen["called"] = True
            return json.dumps({"blocks": []})

        return complete

    monkeypatch.setattr("mytutoros.platform.agent.provider.make_completion", fake_make_completion)
    monkeypatch.setattr(
        "mytutoros.platform.agent.tasks.resolve_turn", lambda session, actor, *_: _resolved()
    )

    class _Gateway:
        supports_resolved_turn = True
        resolved_turns_enabled = True
        completion = None  # no PLATFORM_LLM_*: the deployment gateway has no completion
        policy = AgentPolicy(enabled=True)

    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(handler, "_agent_session", lambda: nullcontext(object()))
    complete = handler._auxiliary_completion(
        SimpleNamespace(actor=object()),
        lambda *a: None,
        run_limits.defaults_for("home_chat"),
    )
    # The run's resolved cap is what the auxiliary client was built with.
    assert seen["max_tokens"] == run_limits.defaults_for("home_chat").completion_max_tokens
    assert seen["timeout"] == run_limits.defaults_for("home_chat").completion_timeout_seconds
    assert complete is not None
    assert seen["settings"].api_key == SECRET
    assert seen["settings"].base_url == ENDPOINT

    context = {"course": {"modules": [{"lessons": [{"id": "l1", "title": "T", "blocks": []}]}]}}
    result = asyncio.run(QuizGenerateTool(context, complete=complete).execute(lesson_id="l1"))
    assert seen.get("called") is True
    assert SECRET not in repr(result.content)


def test_a_non_resolving_gateway_keeps_its_own_completion():
    from mytutoros.platform.agent import tasks

    sentinel = object()
    gateway = SimpleNamespace(resolved_turns_enabled=False, completion=sentinel)
    handler = tasks.AgentTaskHandler(gateway, None, None, None, None, None)
    assert (
        handler._auxiliary_completion(None, None, run_limits.defaults_for("home_chat")) is sentinel
    )


def test_a_byok_start_skips_the_platform_probe(monkeypatch):
    from mytutoros.platform.agent.gateway import SDKGateway
    from mytutoros.platform.agent.policy import AgentPolicy

    gateway = SDKGateway(
        AgentPolicy(enabled=True), turn_host_factory=lambda *args: None, probe=None
    )
    actor = SimpleNamespace(tenant_id=TENANT, user_id=MEMBER)

    monkeypatch.setattr(turn_credentials, "key_source", lambda session, actor: "user")
    gateway.require_startable(actor, object())  # BYOK: no platform probe needed

    monkeypatch.setattr(turn_credentials, "key_source", lambda session, actor: "none")
    with pytest.raises(PlatformError) as refused:
        gateway.require_startable(actor, object())
    assert refused.value.details["reason"] == "not_configured"

    monkeypatch.setattr(turn_credentials, "key_source", lambda session, actor: "platform")
    with pytest.raises(PlatformError) as refused:
        gateway.require_startable(actor, object())
    assert refused.value.details["reason"] == "not_configured"


def test_the_tool_runtime_no_longer_requires_a_process_wide_key():
    from mytutoros.platform.agent.gateway import SDKGateway
    from mytutoros.platform.agent.policy import AgentPolicy

    gateway = SDKGateway(AgentPolicy(enabled=True), turn_host_factory=lambda *args: None)
    gateway.require_tool_runtime()


# --- the loop resolves once, then labels the usage ------------------------------------------

CONTEXT = {
    "lesson": {
        "id": "lesson-1",
        "title": "Photosynthesis",
        "blocks": [{"id": "b1", "type": "prose", "text": "Light becomes sugar."}],
    },
    "message": "hello",
}


def _task(actor):
    return {
        "task_type": "learner_chat",
        "prompt": "hello",
        "course_id": uuid4(),
        "enrollment_id": uuid4(),
        "lesson_id": uuid4(),
        "user_id": actor.user_id,
        "tenant_id": actor.tenant_id,
    }


def _run(monkeypatch, resolution):
    from tests.platform.agent._scripted import FINAL_TURN, ScriptedClient, with_usage

    actor = ActorContext(user_id=uuid4(), tenant_id=uuid4(), session_id=uuid4())
    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", lambda *args: actor)
    monkeypatch.setattr(agent_loop, "authorize_course", lambda *args, **kwargs: None)
    monkeypatch.setattr(agent_loop, "authorize_learning", lambda *args, **kwargs: None)
    client = ScriptedClient([with_usage(list(FINAL_TURN), 10)])
    if isinstance(resolution, Exception):
        monkeypatch.setattr(
            agent_loop, "resolve_turn", lambda *args: (_ for _ in ()).throw(resolution)
        )
    else:
        monkeypatch.setattr(agent_loop, "resolve_turn", lambda *args: resolution)
        monkeypatch.setattr(
            agent_loop,
            "_production_llm",
            lambda resolved=None, *, limits=None: (client, "gpt-4o-mini", "openai", {}),
        )
    task = _task(actor)
    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            task,
            build_agent_tools("learner_chat", context=CONTEXT),
            agent_loop.Budget(),
            session=object(),
            client=None,
            context=CONTEXT,
        )
    )
    return outcome, client


def _resolved(billing="byok"):
    return turn_credentials.ResolvedTurn(
        provider="openai",
        model="gpt-4o-mini",
        base_url=ENDPOINT,
        api_key=SECRET,
        binding="openai",
        billing=billing,
    )


def test_a_scripted_run_uses_the_resolved_client_and_labels_byok(monkeypatch):
    outcome, client = _run(monkeypatch, _resolved())
    assert outcome.status == "ok"
    assert client.requests, "the resolved client was the one called"
    assert outcome.usage["billing"] == "byok"


def test_a_platform_turn_has_no_byok_label(monkeypatch):
    outcome, _ = _run(monkeypatch, _resolved(billing=None))
    assert outcome.status == "ok"
    assert "billing" not in outcome.usage


def test_a_resolution_refusal_is_a_task_error_with_a_reason(monkeypatch):
    error = PlatformError(
        "provider_unavailable", "not configured", details={"reason": "not_configured"}
    )
    outcome, client = _run(monkeypatch, error)
    assert outcome.status == "error"
    assert outcome.code == "provider_unavailable"
    assert outcome.events == [
        {"type": "error", "code": "provider_unavailable", "reason": "not_configured"}
    ]
    assert not client.requests
