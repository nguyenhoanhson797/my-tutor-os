"""A conversation's own model choice changes the run's resolved profile and model, within the owner's registry.

Stub session, no database. The override is the caller's own profile and one model it lists. An absent,
unowned, not-found or unlisted choice returns no override, so the caller falls back to the saved default.
A profile the caller owns but has switched off is refused instead, whatever model is named: no fallback
layer pays for it. So is one the caller owns, that lists the model, and cannot pay (no key, or a sealed
key that cannot be opened).
"""

from __future__ import annotations

import base64
from contextlib import contextmanager
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import (
    course_build,
    gateway,
    keyvault,
    model_settings,
    network_guard,
    provider,
    provider_profiles,
    tasks,
    turn_credentials,
)
from mytutoros.platform.agent.policy import AgentPolicy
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
        key_last4=None if key is None else SECRET[-4:],
        key_ciphertext=(
            None
            if key is None
            else keyvault.seal(
                keyvault.load_kek(),
                key,
                aad=keyvault.generation(TENANT, profile_id, "profile"),
            )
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


def test_a_profile_that_is_not_the_callers_falls_back_and_reads_nothing_of_it(monkeypatch):
    foreign = _profile(owner=OUTSIDER)

    def unexpected(*args):  # noqa: ARG001
        raise AssertionError("another owner's profile must not be read")

    monkeypatch.setattr(provider_profiles, "profile_model_ids", unexpected)

    # The owner-scoped read finds no row for a profile the caller does not own.
    assert (
        turn_credentials._conversation_profile_choice(
            _Session(None),
            _actor(),
            {"profile_id": str(foreign.id), "model_id": "model-a"},
        )
        is None
    )


def test_a_switched_off_owned_profile_refuses_for_a_model_it_does_not_list(monkeypatch):
    profile = _profile()
    profile.enabled = False
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))
    consulted = []

    def saved(session, actor):  # noqa: ARG001
        consulted.append(actor)
        return None

    monkeypatch.setattr(turn_credentials.settings_service, "saved_profile_choice", saved)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)

    with pytest.raises(PlatformError) as refused:
        turn_credentials.resolve_turn(
            _Session(profile),
            _actor(),
            {"profile_id": str(profile.id), "model_id": "not-listed"},
        )

    assert refused.value.details["reason"] == "not_configured"
    assert consulted == []
    assert reached == []


def test_an_enabled_profile_that_does_not_list_the_model_falls_back_to_the_saved_default(
    monkeypatch,
):
    profile = _profile()
    saved = SimpleNamespace(model="saved-model", provider="profile:saved")
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))
    monkeypatch.setattr(turn_credentials, "_saved_profile_choice", lambda s, a: saved)

    assert (
        turn_credentials.resolve_turn(
            _Session(profile),
            _actor(),
            {"profile_id": str(profile.id), "model_id": "not-listed"},
        )
        is saved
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


def _pinned_to(monkeypatch, profile, models=("model-a",)):
    """The conversation pins this profile and model; the saved default is not set."""
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(models))
    monkeypatch.setattr(
        turn_credentials.settings_service, "saved_profile_choice", lambda s, a: None
    )
    return {"profile_id": str(profile.id), "model_id": models[0]}


def test_a_pinned_profile_with_no_key_refuses_and_skips_every_fallback(monkeypatch):
    profile = _profile(key=None)
    pin = _pinned_to(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)

    with pytest.raises(PlatformError) as refused:
        turn_credentials.resolve_turn(_Session(profile), _actor(), pin)

    assert refused.value.details["reason"] == "not_configured"
    assert reached == []


def test_a_pinned_profile_whose_key_cannot_be_opened_refuses_and_skips_every_fallback(monkeypatch):
    profile = _profile()
    pin = _pinned_to(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)

    def unreadable(*args, **kwargs):  # noqa: ARG001
        raise keyvault.KeyVaultError("the sealed value does not open")

    monkeypatch.setattr(keyvault, "open_sealed", unreadable)

    with pytest.raises(PlatformError) as refused:
        turn_credentials.resolve_turn(_Session(profile), _actor(), pin)

    assert refused.value.details["reason"] == "key_unreadable"
    assert reached == []


def test_a_pinned_profile_that_no_longer_exists_falls_back(monkeypatch):
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))

    assert (
        turn_credentials._conversation_profile_choice(
            _Session(None),
            _actor(),
            {"profile_id": str(uuid4()), "model_id": "model-a"},
        )
        is None
    )


def test_a_course_build_refuses_a_switched_off_saved_profile(monkeypatch):
    """The build resolves its creator's own layer with no conversation choice: the same refusal."""
    profile = _profile()
    _switched_off(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)
    session = _Session(profile)

    @contextmanager
    def scope(factory):  # noqa: ARG001
        yield session

    monkeypatch.setattr(course_build, "session_scope", scope)
    monkeypatch.setattr(course_build, "tag", lambda *args: None)
    monkeypatch.setattr(course_build, "_actor", lambda s, user_id, tenant_id: _actor())
    handler = course_build.CourseBuildHandler(
        SimpleNamespace(tool_client=None, model=None),
        factory=None,
        registry=None,
        storage=None,
        scanner=None,
        deletion_ledger=None,
    )
    handler._bind = lambda session: None
    emitted = []
    loaded = SimpleNamespace(user_id=MEMBER, tenant_id=TENANT, limits=None)

    with pytest.raises(PlatformError) as refused:
        handler._model(loaded, None, lambda *args: emitted.append(args))

    assert refused.value.details["reason"] == "not_configured"
    assert emitted == [
        ("error", "The build cannot reach a model", {"code": "provider_unavailable"})
    ]
    assert reached == []


def test_a_task_run_refuses_a_switched_off_saved_profile(monkeypatch):
    """A task's own completion resolves the run's layer with no conversation choice: the same refusal."""
    profile = _profile()
    _switched_off(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)
    session = _Session(profile)

    @contextmanager
    def agent_session():
        yield session

    handler = tasks.AgentTaskHandler(
        SimpleNamespace(resolved_turns_enabled=True),
        factory=None,
        registry=None,
        storage=None,
        scanner=None,
        deletion_ledger=None,
    )
    handler._agent_session = agent_session
    emitted = []
    lease = SimpleNamespace(actor=_actor())

    with pytest.raises(PlatformError) as refused:
        handler._auxiliary_completion(
            lease, lambda *args: emitted.append(args), SimpleNamespace(completion_max_tokens=1)
        )

    assert refused.value.details["reason"] == "not_configured"
    assert emitted == [("error", {"code": "provider_unavailable", "reason": "not_configured"})]
    assert reached == []


LIMITS = SimpleNamespace(completion_max_tokens=1, completion_timeout_seconds=1.0)


def _task_handler(profile, *, completion=None):
    """A task handler whose gateway resolves each run's layer, with the session the run reads."""
    session = _Session(profile)

    @contextmanager
    def agent_session():
        yield session

    handler = tasks.AgentTaskHandler(
        SimpleNamespace(resolved_turns_enabled=True, completion=completion),
        factory=None,
        registry=None,
        storage=None,
        scanner=None,
        deletion_ledger=None,
    )
    handler._agent_session = agent_session
    return handler


def _capture_completion(monkeypatch):
    """Records the resolved credential the auxiliary completion is built from, and the build call."""
    built, made = [], []
    monkeypatch.setattr(
        gateway, "provider_settings_for", lambda resolved: built.append(resolved) or resolved
    )
    monkeypatch.setattr(
        provider, "make_completion", lambda settings, **kwargs: made.append(kwargs) or "done"
    )
    return built, made


def test_a_run_pinned_to_a_switched_off_profile_builds_no_auxiliary_completion(monkeypatch):
    profile = _profile()
    profile.enabled = False
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))
    monkeypatch.setattr(
        turn_credentials.settings_service, "saved_profile_choice", lambda s, a: None
    )
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)
    built, made = _capture_completion(monkeypatch)
    emitted = []

    with pytest.raises(PlatformError) as refused:
        _task_handler(profile)._auxiliary_completion(
            SimpleNamespace(actor=_actor()),
            lambda *args: emitted.append(args),
            LIMITS,
            {"profile_id": str(profile.id), "model_id": "model-a"},
        )

    assert refused.value.details["reason"] == "not_configured"
    assert emitted == [("error", {"code": "provider_unavailable", "reason": "not_configured"})]
    assert reached == [] and built == [] and made == []


def test_a_langgraph_run_pinned_to_a_switched_off_profile_never_reaches_the_graph(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "langgraph")
    profile = _profile()
    profile.enabled = False
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))
    monkeypatch.setattr(
        turn_credentials.settings_service, "saved_profile_choice", lambda s, a: None
    )
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)
    built, made = _capture_completion(monkeypatch)

    # A gateway with its own completion: LangGraph runs only when the run has one, and it has none.
    with pytest.raises(PlatformError) as refused:
        _task_handler(profile, completion=lambda *args, **kwargs: "gateway")._auxiliary_completion(
            SimpleNamespace(actor=_actor()),
            lambda *args: None,
            LIMITS,
            {"profile_id": str(profile.id), "model_id": "model-a"},
        )

    assert refused.value.details["reason"] == "not_configured"
    assert reached == [] and built == [] and made == []


def test_a_pinned_enabled_profile_builds_the_auxiliary_completion_from_that_profile(monkeypatch):
    profile = _profile()
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))
    monkeypatch.setattr(
        turn_credentials.settings_service, "saved_profile_choice", lambda s, a: None
    )
    # The workspace key would pay if the pin were ignored: it must not be the one used.
    _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)
    built, made = _capture_completion(monkeypatch)

    complete = _task_handler(profile)._auxiliary_completion(
        SimpleNamespace(actor=_actor()),
        lambda *args: None,
        LIMITS,
        {"profile_id": str(profile.id), "model_id": "model-a"},
    )

    assert complete == "done"
    (resolved,) = built
    assert resolved.provider == f"profile:{profile.id}"
    assert resolved.model == "model-a"
    assert resolved.api_key == SECRET
    # member=True: a pinned profile is a member layer, so its auxiliary completion
    # client is address-pinned like the turn clients (item 214 2b QA fix).
    assert made == [{"max_tokens": 1, "timeout": 1.0, "member": True}]


def test_a_run_without_a_pin_builds_its_auxiliary_completion_from_the_saved_default(monkeypatch):
    profile = _profile()
    monkeypatch.setattr(
        turn_credentials.settings_service,
        "saved_profile_choice",
        lambda s, a: {"profile_id": str(profile.id), "model": "model-b"},
    )
    built, _made = _capture_completion(monkeypatch)

    _task_handler(profile)._auxiliary_completion(
        SimpleNamespace(actor=_actor()), lambda *a: None, LIMITS
    )

    (resolved,) = built
    assert resolved.provider == f"profile:{profile.id}"
    assert resolved.model == "model-b"


def test_a_pinned_run_refuses_at_the_completion_call_site(monkeypatch):
    """Drives the run's own path, ``_run_tool_task``, to the auxiliary-completion call site.

    A call site that drops the conversation's pin resolves the workspace or platform layer instead,
    builds a completion and reaches the loop. Both fallback layers are available here, and the
    loop is patched to fail if the run gets past the refusal.
    """
    from mytutoros.platform.agent import loop, run_limits

    profile = _profile()
    profile.enabled = False
    pin = _pinned_to(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)
    monkeypatch.setattr(
        turn_credentials.model_settings,
        "load_layers",
        lambda session, **kwargs: (SimpleNamespace(base_url=None), SimpleNamespace(base_url=None)),
    )
    built, made = _capture_completion(monkeypatch)

    def unreached(*args, **kwargs):  # noqa: ARG001
        raise AssertionError("the run must refuse before the loop")

    monkeypatch.setattr(loop, "run_platform_agent", unreached)
    handler = _task_handler(profile)
    handler.gateway.require_available = lambda: None
    limits = run_limits.defaults_for("learner_chat")
    handler._run_limits = lambda loaded, lease: limits
    handler._saved_tutor_backend = lambda loaded: None
    real_auxiliary = handler._auxiliary_completion

    def auxiliary_at_the_call_site(lease, emit, limits, conversation_model=None):
        # The run's call site must hand the conversation's pin to the auxiliary completion.
        assert conversation_model == pin, "the call site must pass the conversation's pin"
        return real_auxiliary(lease, emit, limits, conversation_model)

    handler._auxiliary_completion = auxiliary_at_the_call_site
    stored = []
    handler._store_event = lambda task_id, event_type, payload, scope: stored.append(
        (event_type, payload)
    )
    loaded = SimpleNamespace(
        task_id="task-pinned",
        task_type="learner_chat",
        scope=None,
        user_id=MEMBER,
        tenant_id=TENANT,
        inputs={"message": "hello", "conversation_model": pin},
        context={},
        prompt=None,
    )

    with pytest.raises(PlatformError) as refused:
        handler._run_tool_task(loaded, SimpleNamespace(actor=_actor()), envelope={"started": False})

    assert refused.value.details["reason"] == "not_configured"
    assert ("error", {"code": "provider_unavailable", "reason": "not_configured"}) in stored
    assert reached == []
    assert built == []
    assert made == []


def _gateway(monkeypatch):
    """A gateway with no platform key and no saved CLI choice, so the provider path answers."""
    monkeypatch.setattr(gateway.SDKGateway, "_saved_cli_choice", lambda self, session, actor: None)
    return gateway.SDKGateway(
        AgentPolicy(enabled=True),
        turn_host_factory=lambda *args: None,
        probe=None,
        model="deployment-model",
    )


def _pinned_profile_in(state, monkeypatch):
    """A profile the conversation pins, in one state: switched off, keyless, unreadable or payable."""
    profile = _profile(key=None if state == "keyless" else SECRET)
    profile.enabled = state != "off"
    if state == "unreadable":

        def unreadable(*args, **kwargs):  # noqa: ARG001
            raise keyvault.KeyVaultError("the sealed value does not open")

        monkeypatch.setattr(keyvault, "open_sealed", unreadable)
    return profile


_CANNOT_PAY = pytest.mark.parametrize(
    ("state", "reason"),
    [("off", "not_configured"), ("keyless", "not_configured"), ("unreadable", "key_unreadable")],
)


@_CANNOT_PAY
def test_the_start_gate_refuses_a_conversation_pinned_to_a_profile_that_cannot_pay(
    monkeypatch, state, reason
):
    profile = _pinned_profile_in(state, monkeypatch)
    pin = _pinned_to(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)

    with pytest.raises(PlatformError) as refused:
        _gateway(monkeypatch).require_startable(_actor(), _Session(profile), pin)

    assert refused.value.details["reason"] == reason
    assert reached == []


def test_the_start_gate_admits_a_conversation_pinned_to_a_payable_profile(monkeypatch):
    profile = _pinned_profile_in("payable", monkeypatch)
    pin = _pinned_to(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=False, platform_allowed=False)

    assert _gateway(monkeypatch).require_startable(_actor(), _Session(profile), pin) is None
    assert reached == []


def test_the_start_gate_leaves_a_profile_that_does_not_list_the_model_to_the_saved_layers(
    monkeypatch,
):
    profile = _profile()
    monkeypatch.setattr(provider_profiles, "profile_model_ids", _listed(["model-a"]))
    monkeypatch.setattr(
        turn_credentials.settings_service, "saved_profile_choice", lambda s, a: None
    )
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=False)
    pin = {"profile_id": str(profile.id), "model_id": "model-z"}

    assert _gateway(monkeypatch).require_startable(_actor(), _Session(profile), pin) is None
    assert "resolve_metadata" in reached


@_CANNOT_PAY
def test_the_status_shows_no_usable_key_for_a_conversation_pinned_to_a_profile_that_cannot_pay(
    monkeypatch, state, reason
):
    profile = _pinned_profile_in(state, monkeypatch)
    pin = _pinned_to(monkeypatch, profile)
    reached = _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)

    body = _gateway(monkeypatch).status_for(_Session(profile), _actor(), pin)

    assert body["available"] is False
    assert body["reason"] == reason
    assert reached == []


def test_the_status_for_a_member_with_no_paying_layer_is_not_the_deployment_status(monkeypatch):
    monkeypatch.setattr(
        gateway.SDKGateway,
        "status",
        lambda self: {"available": True, "reason": None, "model": self.model},
    )
    monkeypatch.setattr(
        turn_credentials.settings_service, "saved_profile_choice", lambda s, a: None
    )
    monkeypatch.setattr(turn_credentials.settings_service, "allow_platform_key", lambda s: False)
    monkeypatch.setattr(
        turn_credentials.model_settings,
        "load_layers",
        lambda session, **kwargs: (model_settings.Layer(), model_settings.Layer()),
    )

    body = _gateway(monkeypatch).status_for(_Session(None), _actor(), None)

    assert body == {"available": False, "reason": "not_configured", "model": "deployment-model"}


def test_the_status_route_answers_for_the_conversation_it_names(monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from mytutoros.platform.agent.router import router
    from mytutoros.platform.dependencies import get_session, require_actor
    from mytutoros.platform.identity.verification import require_verified_actor

    profile = _pinned_profile_in("off", monkeypatch)
    _pinned_to(monkeypatch, profile)
    _fallback_layers(monkeypatch, workspace_key=True, platform_allowed=True)
    actor = _actor()
    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.state.agent_gateway = _gateway(monkeypatch)
    app.dependency_overrides[get_session] = lambda: _Session(profile)
    app.dependency_overrides[require_actor] = lambda: actor
    app.dependency_overrides[require_verified_actor] = lambda: actor

    body = (
        TestClient(app)
        .get("/api/v1/agent/status", params={"profile_id": str(profile.id), "model_id": "model-a"})
        .json()
    )

    assert body["available"] is False
    assert body["reason"] == "not_configured"


@pytest.mark.parametrize(
    ("pinned", "expected"),
    [(True, [True]), (False, [False])],
    ids=["pinned_profile_pays", "no_pin_platform_key"],
)
def test_run_limits_follow_the_layer_the_pin_or_the_saved_default_pays(
    monkeypatch, pinned, expected
):
    """A pinned enabled keyed profile pays, so the member's own limits apply; without a pin the
    saved layer (here the platform key) pays, so the workspace limits apply, as before."""
    from mytutoros.platform.agent import run_limits

    profile = _profile()
    pin = _pinned_to(monkeypatch, profile)
    _fallback_layers(monkeypatch, workspace_key=False, platform_allowed=True)
    byok_seen = []

    def resolve(session, *, tenant_id, user_id, task_type, byok):  # noqa: ARG001
        byok_seen.append(byok)
        return "limits"

    monkeypatch.setattr(run_limits, "resolve", resolve)
    handler = _task_handler(profile)
    inputs = {"conversation_model": pin} if pinned else {}
    loaded = SimpleNamespace(
        tenant_id=TENANT, user_id=MEMBER, task_type="learner_chat", inputs=inputs
    )

    assert handler._run_limits(loaded, SimpleNamespace(actor=_actor())) == "limits"
    assert byok_seen == expected
