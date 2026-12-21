"""A saved provider-profile tutor choice resolves through the profile (R1b, 0.0.8 slice 2d).

Runs against the planner's real PostgreSQL schema. It proves the turn path reads the owner's own
profile - endpoint, sealed key and model - and that every failure refuses with a reason instead of
falling back to another owner's or the platform's credential. It also proves the existing key path
is what a non-profile tutor choice still uses, and that the start gate sees a profile as a member
credential.
"""

import base64
from uuid import uuid4

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import (
    keyvault,
    model_settings,
    network_guard,
    provider_profiles,
    settings_service,
    turn_credentials,
)
from mytutoros.platform.agent.models import (
    AgentModelSettings,
    AgentPolicySettings,
    AgentSettingsAudit,
    ProviderModel,
    ProviderProfile,
)
from mytutoros.platform.errors import PlatformError

KEK = bytes([7]) * 32
SECRET = "sk-live-0123456789abcdef"
ENDPOINT = "https://api.example.test/v1"


@pytest.fixture(autouse=True)
def kek(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())


@pytest.fixture(autouse=True)
def public_dns(monkeypatch):
    """Answer the endpoint guard deterministically; the SSRF cases have their own tests."""

    monkeypatch.setattr(
        network_guard.socket,
        "getaddrinfo",
        lambda host, port, *args, **kwargs: [(2, 1, 6, "", ("104.18.7.192", 0))],
    )


def _ensure_tables(session):
    for model in (
        ProviderProfile,
        ProviderModel,
        AgentModelSettings,
        AgentPolicySettings,
        AgentSettingsAudit,
    ):
        model.__table__.create(session.connection(), checkfirst=True)


def _profile(
    session,
    actor,
    *,
    models=("model-a", "model-b"),
    base_url=ENDPOINT,
    key=SECRET,
    name=None,
):
    profile = ProviderProfile(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        name=name or f"Provider {uuid4().hex[:8]}",
        base_url=base_url,
    )
    session.add(profile)
    session.flush()
    for model_id in models:
        session.add(ProviderModel(profile_id=profile.id, model_id=model_id))
    session.flush()
    if key is not None:
        provider_profiles.save_profile_key(session, actor, profile.id, {"api_key": key})
        session.flush()
    return profile


def _select(session, actor, profile, model=None):
    return settings_service.save_settings(
        session,
        actor,
        {
            "tutor_backend": {
                "kind": "profile",
                "profile_id": str(profile.id),
                "model": model,
            }
        },
    )


def _row(session, actor):
    return session.scalar(
        select(AgentModelSettings).where(
            AgentModelSettings.tenant_id == actor.tenant_id,
            AgentModelSettings.user_id == actor.user_id,
            AgentModelSettings.scope == "user",
        )
    )


def _refusal(session, actor):
    with pytest.raises(PlatformError) as refused:
        turn_credentials.resolve_turn(session, actor)
    assert refused.value.code == "provider_unavailable"
    return refused.value.details


def test_a_saved_profile_choice_resolves_its_endpoint_key_and_model(planner_db):
    session, actor, *_ = planner_db
    _ensure_tables(session)
    profile = _profile(session, actor)
    _select(session, actor, profile, model="model-b")

    resolved = turn_credentials.resolve_turn(session, actor)
    assert resolved.provider == f"profile:{profile.id}"
    assert resolved.model == "model-b"
    assert resolved.base_url == ENDPOINT
    assert resolved.api_key == SECRET
    assert resolved.binding == "custom"
    assert resolved.billing == "byok"
    assert SECRET not in repr(resolved)

    # The same read the start gate and the status screen use, without decrypting.
    assert turn_credentials.key_source(session, actor) == "user"
    metadata = turn_credentials.key_metadata(session, actor)
    assert metadata.key_source == "user"
    assert metadata.model == "model-b"
    assert metadata.base_url == ENDPOINT
    assert metadata.key_last4 == SECRET[-4:]


def test_a_switched_off_saved_profile_refuses_and_no_fallback_layer_pays(planner_db, monkeypatch):
    session, actor, *_ = planner_db
    _ensure_tables(session)
    profile = _profile(session, actor)
    _select(session, actor, profile)
    profile.enabled = False
    session.flush()
    # Every fallback is on: a platform key the flag allows. Without the refusal the turn would
    # resolve that platform credential, so the refusal proves nothing fell through.
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "sk-platform-fallback-0000")
    monkeypatch.setenv("PLATFORM_LLM_BASE_URL", "https://platform.example.test/v1")
    monkeypatch.setenv("PLATFORM_LLM_MODEL", "platform-model")
    monkeypatch.setattr(settings_service, "allow_platform_key", lambda s: True)

    with pytest.raises(PlatformError) as refused:
        turn_credentials.resolve_turn(session, actor)
    assert refused.value.details["reason"] == "not_configured"

    # The start gate and the run limits read this: a switched-off profile is no credential at all.
    metadata = turn_credentials.key_metadata(session, actor)
    assert metadata.provider is None
    assert metadata.key_source == model_settings.NONE


def test_the_stored_model_is_a_default_and_falls_back_to_the_first_listed(planner_db):
    session, actor, *_ = planner_db
    _ensure_tables(session)
    profile = _profile(session, actor, models=("alpha", "beta"))

    # An omitted model is stored as the first listed one: a default, not a pin.
    _select(session, actor, profile, model=None)
    row = _row(session, actor)
    assert row.tutor_backend_kind == "profile"
    assert row.tutor_backend_model == "alpha"
    assert turn_credentials.resolve_turn(session, actor).model == "alpha"

    # A row saved before the profile listed models still resolves its first model now.
    row.tutor_backend_model = None
    session.flush()
    assert turn_credentials.resolve_turn(session, actor).model == "alpha"


def test_a_profile_without_a_key_refuses_instead_of_using_the_platform_key(planner_db, monkeypatch):
    monkeypatch.setenv("PLATFORM_LLM_API_KEY", "platform-key")
    monkeypatch.setenv("PLATFORM_LLM_MODEL", "gpt-4o-mini")
    session, actor, *_ = planner_db
    _ensure_tables(session)
    profile = _profile(session, actor, key=None)
    _select(session, actor, profile)

    assert _refusal(session, actor)["reason"] == "not_configured"
    # The gate agrees: no member credential was stored.
    assert turn_credentials.key_source(session, actor) == "none"


def test_an_unreadable_profile_key_refuses_instead_of_falling_back(planner_db):
    session, actor, *_ = planner_db
    _ensure_tables(session)
    profile = _profile(session, actor)
    profile.key_ciphertext = "v1.AAAA"
    session.flush()
    _select(session, actor, profile)

    assert _refusal(session, actor)["reason"] == "key_unreadable"


def test_a_profile_id_from_another_owner_never_resolves(planner_db):
    session, actor, outsider, *_ = planner_db
    _ensure_tables(session)
    foreign = _profile(session, outsider, name="Other owner's provider")
    # A row written before an ownership change, simulated directly: the save path refuses it.
    session.add(
        AgentModelSettings(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            scope="user",
            tutor_backend_kind="profile",
            tutor_backend_profile_id=foreign.id,
            tutor_backend_model="model-a",
        )
    )
    session.flush()

    assert _refusal(session, actor)["reason"] == "not_configured"
    # And the start gate does not treat another owner's profile as the actor's credential.
    assert turn_credentials.key_source(session, actor) == "none"


def test_a_stored_profile_endpoint_is_checked_again_before_the_turn(planner_db):
    session, actor, *_ = planner_db
    _ensure_tables(session)
    # The save path would refuse this URL; a stored row must still be checked at turn time.
    profile = _profile(session, actor, base_url="http://api.example.com/v1")
    _select(session, actor, profile)

    assert _refusal(session, actor)["reason"] == "unsafe_endpoint"


def test_a_conversation_pinned_to_a_hidden_model_still_resolves(planner_db):
    # Hide (migration 0046) removes a model from the chat picker for new picks only. A
    # conversation already pinned to that model keeps running through its profile, billed
    # to the owner's own key exactly as before; neither flag touches resolution.
    session, actor, *_ = planner_db
    _ensure_tables(session)
    profile = _profile(session, actor)
    _select(session, actor, profile, model="model-a")
    row = session.scalar(
        select(ProviderModel).where(
            ProviderModel.profile_id == profile.id, ProviderModel.model_id == "model-b"
        )
    )
    row.hidden = True
    session.flush()

    resolved = turn_credentials.resolve_turn(
        session,
        actor,
        {"profile_id": str(profile.id), "model_id": "model-b"},
    )
    assert resolved.provider == f"profile:{profile.id}"
    assert resolved.model == "model-b"
    assert resolved.api_key == SECRET
    assert resolved.billing == "byok"

    # The saved default naming a hidden model resolves the same way, with no pin at all.
    saved_row = _row(session, actor)
    saved_row.tutor_backend_model = "model-b"
    session.flush()
    assert turn_credentials.resolve_turn(session, actor).model == "model-b"


def test_a_saved_endpoint_type_reaches_the_resolved_wire_api(planner_db, monkeypatch):
    """Item 577: the profile's saved api_format is what a run's wire api is derived from."""
    from types import SimpleNamespace

    from mytutoros.platform.agent import loop as agent_loop
    from mytutoros.runtime.agentic import client as agentic_client

    session, actor, *_ = planner_db
    _ensure_tables(session)
    profile = _profile(session, actor)
    _select(session, actor, profile)

    # A profile that never chose one resolves exactly as before: auto.
    default = turn_credentials.resolve_turn(session, actor)
    assert default.api_format == "auto"
    assert default.wire_api == "auto"

    profile.api_format = "openai_responses"
    session.flush()
    resolved = turn_credentials.resolve_turn(session, actor)
    assert resolved.api_format == "openai_responses"
    assert resolved.wire_api == "responses"
    # A conversation pinned to the profile carries the same stored value.
    pinned = turn_credentials.resolve_turn(
        session, actor, {"profile_id": str(profile.id), "model_id": "model-a"}
    )
    assert pinned.api_format == "openai_responses"

    # And it reaches the client config the loop builds, not just the ResolvedTurn.
    configs = []
    monkeypatch.setattr(
        agentic_client,
        "build_openai_client",
        lambda config: configs.append(config) or SimpleNamespace(),
    )
    agent_loop._production_llm(resolved)
    assert configs[-1].api_format == "openai_responses"
    assert configs[-1].wire_api == "responses"


def test_a_non_profile_choice_still_uses_the_key_path(planner_db):
    session, actor, *_ = planner_db
    _ensure_tables(session)
    settings_service.save_key(
        session,
        actor,
        {"scope": "user", "provider": "openai", "model": "gpt-4o-mini", "api_key": SECRET},
    )
    session.flush()
    row = _row(session, actor)
    # A CLI choice is not a profile: the turn keeps resolving the saved key layer.
    row.tutor_backend_kind = "cli"
    row.tutor_backend_id = "claude"
    row.tutor_backend_model = None
    row.tutor_backend_profile_id = None
    session.flush()

    resolved = turn_credentials.resolve_turn(session, actor)
    assert resolved.provider == "openai"
    assert resolved.model == "gpt-4o-mini"
    assert resolved.binding == "openai"
    assert resolved.billing == "byok"
    assert resolved.api_key == SECRET
    assert turn_credentials.key_source(session, actor) == "user"
