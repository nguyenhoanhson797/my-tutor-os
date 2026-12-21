"""The endpoint type a provider profile may choose: one field on the wire, validated.

The profile API accepts ``api_format`` only (the user-facing protocol); the OpenAI
``wire_api`` a run uses is derived from it. These are the pure checks - the provider rules,
the derivation, and the two places a resolved turn hands the value on. The HTTP roundtrip and
the stored-value resolution have their own tests beside the routes and the turn path.
"""

from types import SimpleNamespace

import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import provider_profiles, turn_credentials
from mytutoros.platform.agent.provider import ProviderSettings, platform_llm_config
from mytutoros.platform.errors import PlatformError
from mytutoros.runtime.agentic import client as agentic_client

ALL_FORMATS = ("auto", "openai_chat", "openai_responses", "anthropic")


def _resolved(api_format="auto"):
    return turn_credentials.ResolvedTurn(
        provider="profile:1",
        model="model-a",
        base_url="https://api.example.test/v1",
        api_key="sk-test-0123456789",
        binding="custom",
        billing="byok",
        api_format=api_format,
    )


def _refused_fields(call) -> dict:
    with pytest.raises(PlatformError) as refused:
        call()
    assert refused.value.code == "validation_error"
    return refused.value.details["fields"]


def test_a_custom_endpoint_may_choose_any_known_format():
    for value in ALL_FORMATS:
        assert provider_profiles._clean_api_format(value) == value
    # Absent and explicit null both mean auto: the current resolution.
    assert provider_profiles._clean_api_format(None) == "auto"


def test_an_unknown_value_is_refused_not_silently_normalized():
    assert _refused_fields(lambda: provider_profiles._clean_api_format("grpc")) == {
        "api_format": "unknown_api_format"
    }
    assert _refused_fields(lambda: provider_profiles._clean_api_format("")) == {
        "api_format": "unknown_api_format"
    }


def test_a_provider_without_wire_selection_accepts_auto_and_refuses_the_rest():
    # auto is a no-op for every provider: it keeps that provider's own resolution.
    for provider in ("custom", "openai", "anthropic", "openai_codex", "azure_openai"):
        assert provider_profiles._clean_api_format("auto", provider) == "auto"
    # No wire-api selection (OAuth vendor, Azure, Anthropic-only): a non-auto value is
    # refused with a coded error instead of quietly changing that provider's wire api.
    for provider in ("anthropic", "openai_codex", "azure_openai"):
        assert _refused_fields(
            lambda: provider_profiles._clean_api_format("openai_responses", provider)
        ) == {"api_format": "not_supported_for_provider"}
    # A format the provider does not serve is refused too, never clamped silently.
    assert _refused_fields(lambda: provider_profiles._clean_api_format("anthropic", "openai")) == {
        "api_format": "not_supported_for_provider"
    }


def test_the_resolved_turn_derives_the_wire_api_from_the_format():
    expected = {
        "auto": "auto",
        "openai_chat": "chat_completions",
        "openai_responses": "responses",
        "anthropic": "auto",
    }
    for api_format, wire_api in expected.items():
        assert _resolved(api_format).wire_api == wire_api


def test_the_platform_pin_carries_the_profile_format_into_llm_config():
    def settings(api_format):
        return ProviderSettings(
            "https://api.example.test/v1", "model-a", "sk-test", api_format=api_format
        )

    # auto keeps today's legacy protocol exactly.
    assert platform_llm_config(settings("auto")).wire_api == "chat_completions"
    responses = platform_llm_config(settings("openai_responses"))
    assert responses.api_format == "openai_responses"
    assert responses.wire_api == "responses"
    anthropic = platform_llm_config(settings("anthropic"))
    assert anthropic.api_format == "anthropic"
    assert anthropic.wire_api == "auto"


def test_the_endpoint_type_persists_and_reads_back(planner_db):
    """Item 577 storage: create, read, partial update and clear on a real PostgreSQL row."""
    from mytutoros.platform.agent.models import ProviderModel, ProviderProfile

    session, actor, *_ = planner_db
    for model in (ProviderProfile, ProviderModel):
        model.__table__.create(session.connection(), checkfirst=True)

    created = provider_profiles.create_profile(
        session, actor, {"name": "Synthetic", "api_format": "openai_responses"}
    )
    assert created["api_format"] == "openai_responses"
    assert provider_profiles.list_profiles(session, actor)[0]["api_format"] == "openai_responses"

    updated = provider_profiles.update_profile(
        session, actor, created["id"], {"api_format": "anthropic"}
    )
    assert updated["api_format"] == "anthropic"
    # An absent field keeps the value; an explicit null clears it back to auto.
    kept = provider_profiles.update_profile(session, actor, created["id"], {"name": "Renamed"})
    assert kept["api_format"] == "anthropic"
    cleared = provider_profiles.update_profile(session, actor, created["id"], {"api_format": None})
    assert cleared["api_format"] == "auto"

    with pytest.raises(PlatformError) as refused:
        provider_profiles.create_profile(session, actor, {"name": "Bad", "api_format": "grpc"})
    assert refused.value.details["fields"] == {"api_format": "unknown_api_format"}


def test_the_loop_client_config_carries_the_resolved_format(monkeypatch):
    configs = []

    def capture(config):
        configs.append(config)
        return SimpleNamespace()

    monkeypatch.setattr(agentic_client, "build_openai_client", capture)

    agent_loop._production_llm(_resolved())
    assert configs[-1].api_format == "auto"
    assert configs[-1].wire_api == "auto"

    agent_loop._production_llm(_resolved("openai_responses"))
    assert configs[-1].api_format == "openai_responses"
    assert configs[-1].wire_api == "responses"
