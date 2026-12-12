import asyncio
from uuid import uuid4

import pytest

from mytutoros.platform.agent.adapters import StorageAdapter
from mytutoros.platform.agent.gateway import SDKGateway
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.provider import ProviderSettings, platform_llm_config
from mytutoros.platform.agent.turn_credentials import ResolvedTurn
from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from mytutoros.services.config import provider_runtime
from mytutoros.services.llm import config as llm_config
from mytutoros.services.llm.config import LLMConfig
from mytutoros.services.llm.exceptions import LLMConfigError
from mytutoros.services.llm.factory import _resolve_call_config
from mytutoros.services.model_selection.runtime import (
    activate_llm_selection,
    reset_llm_selection,
)

CATALOG_MODEL = "catalog-default-model"
CATALOG_URL = "https://catalog.example.test/v1"
PLATFORM_MODEL = "platform-model"
PLATFORM_URL = "https://platform.example.test/v1"


@pytest.fixture
def platform_env(monkeypatch):
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", PLATFORM_URL)
    monkeypatch.setenv("PLATFORM_LLM_MODEL", PLATFORM_MODEL)
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "platform-test-key")
    monkeypatch.setattr(llm_config, "_LLM_CONFIG_CACHE", None)
    monkeypatch.setattr(
        llm_config,
        "_get_llm_config_from_resolver",
        lambda: LLMConfig(
            model=CATALOG_MODEL,
            api_key="catalog-test-key",
            base_url=CATALOG_URL,
            effective_url=CATALOG_URL,
            binding="openai",
        ),
    )
    # The catalog's active profile and model, as the resolver reads them.
    monkeypatch.setattr(
        provider_runtime,
        "_active_profile_and_model",
        lambda loaded, service, name: (
            {"binding": "openai", "api_key": "catalog-test-key", "base_url": CATALOG_URL},
            {"model": CATALOG_MODEL},
        ),
    )

    class _Store:
        async def create_session(self, title, session_id):
            return {"id": "chat-1"}

    from mytutoros.services.session import sqlite_store

    monkeypatch.setattr(sqlite_store, "get_sqlite_session_store_for", lambda path: _Store())


def _explicit(model, api_key, base_url):
    return _resolve_call_config(
        model=model,
        api_key=api_key,
        base_url=base_url,
        api_version=None,
        binding="openai",
        extra_headers=None,
        reasoning_effort=None,
    )


def _explicit_model(model, api_key, base_url):
    try:
        return _explicit(model, api_key, base_url)[0].model
    except LLMConfigError:
        return "refused"


# Each probe runs inside the platform turn, in the executor's context.
PROBES = (
    ("resolver", lambda: provider_runtime.resolve_llm_runtime_config(catalog={}).model),
    (
        "explicit_catalog_model",
        lambda: _explicit_model(CATALOG_MODEL, "catalog-test-key", CATALOG_URL),
    ),
    (
        "explicit_catalog_url",
        lambda: _explicit_model(PLATFORM_MODEL, "platform-test-key", CATALOG_URL),
    ),
    (
        "explicit_platform",
        lambda: _explicit_model(PLATFORM_MODEL, "platform-test-key", PLATFORM_URL),
    ),
)


class _TurnHost:
    """Runs the executor's model-scope step, a title-style read and probes, then ends in error."""

    def __init__(self, seen, probes):
        self.seen = seen
        self.probes = probes

    async def start_turn(self, payload):
        # The executor activates the scope from the payload's selection, as in executor.py.
        config, token = activate_llm_selection(payload["llm_selection"])
        try:
            self.seen.append(("executor", config.model))
            self.seen.append(("title", llm_config.get_llm_config().model))
            for name, probe in self.probes:
                self.seen.append((name, probe()))
        finally:
            reset_llm_selection(token)
        return None, {"id": "turn-1"}

    async def stream_turn(self, turn_id):
        yield {"type": "error", "content": "stopped by test"}

    async def cancel_turn(self, turn_id):
        return None


class _Runtimes:
    async def close(self, drain_timeout_seconds=0):
        return None


def _run_platform_turn(tmp_path, seen, probes=()):
    gateway = SDKGateway(
        AgentPolicy(enabled=True),
        StorageAdapter(tmp_path),
        None,
        None,
        turn_host_factory=lambda registry, store: (_TurnHost(seen, probes), _Runtimes()),
    )
    with pytest.raises(PlatformError) as raised:
        # A platform-funded run arrives as a resolved turn like any other layer (item 216);
        # a missing platform setting refuses here, before any turn starts.
        settings = ProviderSettings.from_environment()
        resolved = ResolvedTurn(
            provider="openai",
            model=settings.model,
            base_url=settings.base_url,
            api_key=settings.api_key,
            binding="openai",
        )
        asyncio.run(
            gateway._run(
                ActorContext(uuid4(), uuid4(), uuid4()),
                "tutor",
                "{}",
                "submission-1",
                lambda: None,
                resolved=resolved,
            )
        )
    return raised.value


def test_platform_turn_without_a_selection_uses_the_platform_model(platform_env, tmp_path):
    seen = []
    _run_platform_turn(tmp_path, seen)
    assert seen == [("executor", PLATFORM_MODEL), ("title", PLATFORM_MODEL)]


def test_direct_and_explicit_model_reads_inside_a_turn_stay_on_the_platform_model(
    platform_env, tmp_path
):
    seen = []
    _run_platform_turn(tmp_path, seen, probes=PROBES)
    assert seen[2:] == [
        ("resolver", PLATFORM_MODEL),
        ("explicit_catalog_model", "refused"),
        ("explicit_catalog_url", "refused"),
        ("explicit_platform", PLATFORM_MODEL),
    ]


def test_outside_a_platform_turn_the_catalog_default_is_unchanged(platform_env):
    config, token = activate_llm_selection(None)
    try:
        assert config.model == CATALOG_MODEL
    finally:
        reset_llm_selection(token)
    assert provider_runtime.resolve_llm_runtime_config(catalog={}).model == CATALOG_MODEL
    assert _explicit(CATALOG_MODEL, "catalog-test-key", CATALOG_URL)[0].model == CATALOG_MODEL


def test_pinned_config_repr_does_not_show_the_key(platform_env):
    config = platform_llm_config(ProviderSettings.from_environment())
    assert "platform-test-key" not in repr(config)


def test_resolved_config_repr_does_not_show_the_key(platform_env):
    resolved = provider_runtime.resolve_llm_runtime_config(catalog={})
    assert "catalog-test-key" not in repr(resolved)


@pytest.mark.parametrize(
    "name", ["PLATFORM_LLM_MODEL", "PLATFORM_LLM_BASE_URL", "PLATFORM_LLM_API_KEY"]
)
def test_missing_platform_setting_fails_closed_without_catalog_fallback(
    platform_env, tmp_path, monkeypatch, name
):
    monkeypatch.delenv(name)
    seen = []
    error = _run_platform_turn(tmp_path, seen, probes=PROBES)
    assert error.code == "provider_unavailable"
    assert seen == [], "no turn starts, so nothing can read the catalog default"
