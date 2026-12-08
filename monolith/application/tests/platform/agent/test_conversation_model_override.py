"""A conversation's own model choice changes the run's resolved profile and model, within the owner's registry.

Stub session, no database. The override is the caller's own profile and one model it lists. An absent,
unowned, unlisted or unreadable choice returns no override, so the caller falls back to the saved default.
"""

from __future__ import annotations

import base64
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import keyvault, network_guard, provider_profiles, turn_credentials
from mytutoros.platform.context import ActorContext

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


def test_a_conversation_naming_a_disabled_profile_falls_back(monkeypatch):
    """A switched-off profile is not used: the caller falls back to the saved default."""
    profile = _profile()
    profile.enabled = False
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))

    assert (
        turn_credentials._conversation_profile_choice(
            _Session(profile),
            _actor(),
            {"profile_id": str(profile.id), "model_id": "model-a"},
        )
        is None
    )


def test_a_saved_tutor_profile_switched_off_resolves_to_the_platform_not_another_profile(
    monkeypatch,
):
    """The saved choice on a disabled profile yields no profile turn, so the platform path runs."""
    profile = _profile()
    profile.enabled = False
    monkeypatch.setattr(
        turn_credentials.settings_service,
        "saved_profile_choice",
        lambda s, a: {"profile_id": str(profile.id), "model": "model-a"},
    )

    assert turn_credentials._saved_profile_choice(_Session(profile), _actor()) is None
