"""A conversation's own model choice changes the run's resolved profile and model, within the owner's registry.

Stub session, no database. The override is the caller's own profile and one model it lists. An absent,
unowned, unlisted or unreadable choice returns no override, so the caller falls back to the saved default.
A profile the caller owns but has switched off is refused instead: no fallback layer pays for it.
"""

from __future__ import annotations

import base64
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import (
    keyvault,
    model_settings,
    network_guard,
    provider_profiles,
    turn_credentials,
)
from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError

KEK = bytes([7]) * 32
SECRET = "sk-live-0123456789abcdef"
ENDPOINT = "https://api.example.test/v1"
TENANT = uuid4()
MEMBER = uuid4()
OUTSIDER = uuid4()


@pytest.fixture(autouse=True)
def kek(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())


@pytest.fixture(autouse=True)
def public_dns(monkeypatch):
    monkeypatch.setattr(
        network_guard.socket,
        "getaddrinfo",
        lambda host, port, *args, **kwargs: [(2, 1, 6, "", ("104.18.7.192", 0))],
    )


def _actor():
    return ActorContext(user_id=MEMBER, tenant_id=TENANT, session_id=uuid4())


def _profile(owner=MEMBER, key=SECRET):
    profile_id = uuid4()
    return SimpleNamespace(
        id=profile_id,
        tenant_id=TENANT,
        user_id=owner,
        base_url=ENDPOINT,
        enabled=True,
        key_ciphertext=keyvault.seal(
            keyvault.load_kek(),
            key,
            aad=keyvault.generation(TENANT, profile_id, "profile"),
        ),
    )


class _Session:
    """Returns the one profile row the override selects, and nothing else."""

    def __init__(self, profile):
        self._profile = profile

    def scalar(self, statement):  # noqa: ARG002
        return self._profile


def _listed(models):
    def fake(session, actor, profile_id):  # noqa: ARG001
        return list(models)

    return fake


def test_a_conversation_model_resolves_its_own_profile_model_and_effort(monkeypatch):
    profile = _profile()
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a", "model-b"]))

    resolved = turn_credentials._conversation_profile_choice(
        _Session(profile),
        _actor(),
        {"profile_id": str(profile.id), "model_id": "model-b", "reasoning_effort": "high"},
    )

    assert resolved is not None
    assert resolved.provider == f"profile:{profile.id}"
    assert resolved.model == "model-b"
    assert resolved.base_url == ENDPOINT
    assert resolved.api_key == SECRET
    assert resolved.reasoning_effort == "high"
    assert SECRET not in repr(resolved)


def test_an_unknown_reasoning_effort_is_dropped(monkeypatch):
    profile = _profile()
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))

    resolved = turn_credentials._conversation_profile_choice(
        _Session(profile),
        _actor(),
        {"profile_id": str(profile.id), "model_id": "model-a", "reasoning_effort": "ultra"},
    )

    assert resolved is not None
    assert resolved.reasoning_effort is None


def test_a_profile_the_caller_does_not_own_is_refused(monkeypatch):
    foreign = _profile(owner=OUTSIDER)
    # The ownership-scoped list returns None for a profile the caller does not own.
    monkeypatch.setattr(provider_profiles, "profile_model_ids", lambda s, a, p: None)

    assert (
        turn_credentials._conversation_profile_choice(
            _Session(foreign),
            _actor(),
            {"profile_id": str(foreign.id), "model_id": "model-a"},
        )
        is None
    )


def test_a_model_the_profile_does_not_list_is_refused(monkeypatch):
    profile = _profile()
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))

    assert (
        turn_credentials._conversation_profile_choice(
            _Session(profile),
            _actor(),
            {"profile_id": str(profile.id), "model_id": "not-listed"},
        )
        is None
    )


def test_an_absent_choice_is_no_override():
    assert turn_credentials._conversation_profile_choice(_Session(None), _actor(), None) is None


def test_a_conversation_without_an_override_keeps_the_saved_default(monkeypatch):
    """A second conversation carries no override, so the run resolves the saved tutor default."""
    saved = SimpleNamespace(model="saved-model", provider="profile:saved")
    monkeypatch.setattr(turn_credentials, "_saved_profile_choice", lambda s, a: saved)
    monkeypatch.setattr(turn_credentials, "_conversation_profile_choice", lambda s, a, c: None)

    assert turn_credentials.resolve_turn(_Session(None), _actor(), None) is saved


def test_an_invalid_override_falls_back_to_the_saved_default(monkeypatch):
    """A refused override never replaces the saved default: the run resolves that default instead."""
    saved = SimpleNamespace(model="saved-model", provider="profile:saved")
    monkeypatch.setattr(turn_credentials, "_saved_profile_choice", lambda s, a: saved)
    monkeypatch.setattr(turn_credentials, "_conversation_profile_choice", lambda s, a, c: None)

    assert turn_credentials.resolve_turn(_Session(None), _actor(), {"profile_id": "x"}) is saved


def _switched_off(monkeypatch, profile):
    """The saved tutor choice names this profile, and the profile is switched off."""
    profile.enabled = False
    monkeypatch.setattr(
        turn_credentials.settings_service,
        "saved_profile_choice",
        lambda s, a: {"profile_id": str(profile.id), "model": "model-a"},
    )


def _fallback_layers(monkeypatch, *, workspace_key, platform_allowed):
    """Fakes for every layer a turn could fall back to, with the chosen ones present.

    ``reached`` records each call into the credential or metadata chain. A fall-through shows there.
    """
    reached = []
    configured = workspace_key or platform_allowed

    def load_layers(session, *, tenant_id, user_id):  # noqa: ARG001
        return ("user-layer", "workspace-layer" if workspace_key else None)

    def resolve_credential(user, workspace, **kwargs):  # noqa: ARG001
        reached.append("resolve_credential")
        return SimpleNamespace(
            provider="openai",
            model="gpt-fallback",
            base_url=None,
            api_key="sk-fallback" if configured else None,
            key_source="workspace" if workspace_key else "platform",
            configured=configured,
        )

    def resolve_metadata(user, workspace, **kwargs):  # noqa: ARG001
        reached.append("resolve_metadata")
        return SimpleNamespace(key_source="workspace" if workspace_key else "platform")

    monkeypatch.setattr(turn_credentials.model_settings, "load_layers", load_layers)
    monkeypatch.setattr(turn_credentials.model_settings, "resolve_credential", resolve_credential)
    monkeypatch.setattr(turn_credentials.model_settings, "resolve_metadata", resolve_metadata)
    monkeypatch.setattr(
        turn_credentials.settings_service, "allow_platform_key", lambda s: platform_allowed
    )
    return reached


@pytest.mark.parametrize(
    ("workspace_key", "platform_allowed"),
    [(True, False), (False, True), (True, True)],
    ids=["workspace_key_present", "platform_key_allowed", "both_present"],
)
def test_a_switched_off_saved_profile_refuses_and_no_fallback_layer_pays(
    monkeypatch, workspace_key, platform_allowed
):
    profile = _profile()
    _switched_off(monkeypatch, profile)
    reached = _fallback_layers(
        monkeypatch, workspace_key=workspace_key, platform_allowed=platform_allowed
    )

    with pytest.raises(PlatformError) as refused:
        turn_credentials.resolve_turn(_Session(profile), _actor())

    assert refused.value.details["reason"] == "not_configured"
    assert reached == []


def test_the_start_gate_sees_no_layer_for_a_switched_off_saved_profile(monkeypatch):
    profile = _profile()
    _switched_off(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)

    metadata = turn_credentials.key_metadata(_Session(profile), _actor())

    assert metadata.provider is None
    assert metadata.key_source == model_settings.NONE
    assert turn_credentials.key_source(_Session(profile), _actor()) == model_settings.NONE
    assert reached == []


def test_a_conversation_pinned_to_a_switched_off_profile_refuses_and_skips_the_saved_default(
    monkeypatch,
):
    profile = _profile()
    profile.enabled = False
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))
    monkeypatch.setattr(
        turn_credentials.settings_service, "saved_profile_choice", lambda s, a: None
    )
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)

    with pytest.raises(PlatformError) as refused:
        turn_credentials.resolve_turn(
            _Session(profile),
            _actor(),
            {"profile_id": str(profile.id), "model_id": "model-a"},
        )

    assert refused.value.details["reason"] == "not_configured"
    assert reached == []
