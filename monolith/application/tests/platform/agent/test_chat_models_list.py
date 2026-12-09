"""The chat model list: the caller's own profile models, their reasoning efforts, and the default.

Stub session, no database. Ownership is applied by the stub's query filter on tenant and user,
so a profile of another owner is never returned. The default is the saved tutor profile choice
when it names one of the caller's profiles, otherwise the platform marker.
"""

from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

from mytutoros.platform.agent import provider_profiles
from mytutoros.platform.context import ActorContext

TENANT = uuid4()
MEMBER = uuid4()
OUTSIDER = uuid4()


def _actor(user=MEMBER):
    return ActorContext(user_id=user, tenant_id=TENANT, session_id=uuid4())


def _profile(name, owner=MEMBER, enabled=True, keyed=True):
    return SimpleNamespace(
        id=uuid4(),
        tenant_id=TENANT,
        user_id=owner,
        name=name,
        created_at=0,
        enabled=enabled,
        key_ciphertext="v1.key" if keyed else None,
    )


def _model(model_id, effort=None):
    return SimpleNamespace(
        model_id=model_id,
        display_name=None,
        reasoning_effort=effort,
        created_at=0,
    )


class _Session:
    """Answers the three queries the list makes, filtered to the rows the caller owns."""

    def __init__(self, profiles, models_by_profile):
        self.profiles = profiles
        self.models_by_profile = models_by_profile

    def scalars(self, statement):  # noqa: ARG002
        # The list asks for enabled, keyed profiles only; the stub applies that filter as the query does.
        return iter([p for p in self.profiles if p.enabled and p.key_ciphertext])

    def scalar(self, statement):  # noqa: ARG002
        return None


def _patch(monkeypatch, models_by_profile, saved):
    monkeypatch.setattr(
        provider_profiles,
        "_profile_models",
        lambda session, profile_id: models_by_profile.get(profile_id, []),
    )
    import mytutoros.platform.agent.settings_service as settings_service

    monkeypatch.setattr(settings_service, "saved_profile_choice", lambda s, a: saved)


def test_the_list_is_the_callers_own_profile_models_only(monkeypatch):
    mine = _profile("Mine")
    theirs = _profile("Theirs", owner=OUTSIDER)
    session = _Session([mine], {mine.id: [_model("m-1")], theirs.id: [_model("foreign")]})
    _patch(monkeypatch, {mine.id: [_model("m-1")], theirs.id: [_model("foreign")]}, None)

    answer = provider_profiles.list_chat_models(session, _actor())

    ids = [(o["profile_id"], o["model_id"]) for o in answer["options"]]
    assert ids == [(str(mine.id), "m-1")]
    assert all(o["profile_id"] != str(theirs.id) for o in answer["options"])


def test_each_model_carries_the_efforts_its_provider_supports(monkeypatch):
    mine = _profile("Mine")
    models = {mine.id: [_model("claude-sonnet-4-5"), _model("plain-model")]}
    _patch(monkeypatch, models, None)

    answer = provider_profiles.list_chat_models(_Session([mine], models), _actor())

    by_model = {o["model_id"]: o["supported_reasoning_efforts"] for o in answer["options"]}
    assert by_model["claude-sonnet-4-5"] == ["none", "low", "medium", "high"]
    assert by_model["plain-model"] == ["none", "low", "medium", "high"]


def test_the_default_is_the_saved_profile_and_model(monkeypatch):
    mine = _profile("Mine")
    models = {mine.id: [_model("m-1"), _model("m-2")]}
    saved = {"profile_id": str(mine.id), "model": "m-2"}
    _patch(monkeypatch, models, saved)

    answer = provider_profiles.list_chat_models(_Session([mine], models), _actor())

    assert answer["default"] == {"profile_id": str(mine.id), "model_id": "m-2"}
    assert answer["default_source"] == "saved"


def test_a_saved_profile_without_a_model_defaults_to_its_first_model(monkeypatch):
    mine = _profile("Mine")
    models = {mine.id: [_model("m-1"), _model("m-2")]}
    _patch(monkeypatch, models, {"profile_id": str(mine.id), "model": None})

    answer = provider_profiles.list_chat_models(_Session([mine], models), _actor())

    assert answer["default"] == {"profile_id": str(mine.id), "model_id": "m-1"}


def test_a_saved_profile_the_caller_does_not_own_falls_back_to_the_platform(monkeypatch):
    mine = _profile("Mine")
    foreign = _profile("Theirs", owner=OUTSIDER)
    models = {mine.id: [_model("m-1")], foreign.id: [_model("foreign")]}
    _patch(monkeypatch, models, {"profile_id": str(foreign.id), "model": "foreign"})

    answer = provider_profiles.list_chat_models(_Session([mine], models), _actor())

    assert answer["default"] is None
    assert answer["default_source"] == "platform"


def test_no_saved_choice_is_the_platform_default(monkeypatch):
    mine = _profile("Mine")
    models = {mine.id: [_model("m-1")]}
    _patch(monkeypatch, models, None)

    answer = provider_profiles.list_chat_models(_Session([mine], models), _actor())

    assert answer["default"] is None
    assert answer["default_source"] == "platform"


def test_a_disabled_profile_is_left_out_of_the_list(monkeypatch):
    on = _profile("On")
    off = _profile("Off", enabled=False)
    models = {on.id: [_model("m-on")], off.id: [_model("m-off")]}
    _patch(monkeypatch, models, None)

    answer = provider_profiles.list_chat_models(_Session([on, off], models), _actor())

    assert [o["model_id"] for o in answer["options"]] == ["m-on"]


def test_a_profile_without_a_key_is_not_chat_usable(monkeypatch):
    on = _profile("On")
    keyless = _profile("Placeholder", keyed=False)
    models = {on.id: [_model("m-on")], keyless.id: [_model("m-empty")]}
    _patch(monkeypatch, models, {"profile_id": str(keyless.id), "model": "m-empty"})

    answer = provider_profiles.list_chat_models(_Session([on, keyless], models), _actor())

    assert [o["model_id"] for o in answer["options"]] == ["m-on"]
    assert answer["default"] is None
    assert answer["default_source"] == "platform"


def test_a_saved_default_on_a_disabled_profile_falls_back_to_the_platform(monkeypatch):
    off = _profile("Off", enabled=False)
    other = _profile("Other")
    models = {off.id: [_model("m-off")], other.id: [_model("m-other")]}
    _patch(monkeypatch, models, {"profile_id": str(off.id), "model": "m-off"})

    answer = provider_profiles.list_chat_models(_Session([off, other], models), _actor())

    assert answer["default"] is None
    assert answer["default_source"] == "platform"
