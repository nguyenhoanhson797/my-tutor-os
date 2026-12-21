"""The flag-on start seeds one default AgentBinding from the saved tutor profile (item 574).

The desktop never writes an AgentBinding, so a saved provider-profile choice used to fail the
flag-on start closed. ``_seed_default_binding`` seeds ``default`` lazily and once, never
overwrites an explicit binding, writes nothing for a choice that cannot be bound, and rides the
request transaction so a refused start leaves no row behind. Flag off keeps the old path.
"""

import asyncio
import base64
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import provider_profiles, run_models, tasks
from mytutoros.platform.agent.models import (
    AgentBinding,
    AgentModelSettings,
    AgentTask,
    ProviderModel,
    ProviderProfile,
)
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.errors import PlatformError

KEK = bytes([7]) * 32
SECRET = "sk-live-0123456789abcdef"


@pytest.fixture(autouse=True)
def kek(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())


@pytest.fixture
def db(planner_db):
    from mytutoros.platform.agent.router import register

    session, actor, outsider, *_ = planner_db
    AgentTask.__table__.create(session.connection(), checkfirst=True)
    register(session.info["platform_registry"])
    return session, actor, outsider


def _profile(session, actor, *, models=("model-a", "model-b"), enabled=True):
    profile = ProviderProfile(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        name=f"Provider {uuid4().hex[:8]}",
        enabled=enabled,
    )
    session.add(profile)
    session.flush()
    for model_id in models:
        session.add(ProviderModel(profile_id=profile.id, model_id=model_id))
    session.flush()
    provider_profiles.save_profile_key(session, actor, profile.id, {"api_key": SECRET})
    session.flush()
    return profile


def _settings_row(session, actor, *, scope="user", profile=None, model=None):
    row = AgentModelSettings(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id if scope == "user" else None,
        scope=scope,
        tutor_backend_kind="profile" if profile is not None else None,
        tutor_backend_profile_id=profile.id if profile is not None else None,
        tutor_backend_model=model,
    )
    session.add(row)
    session.flush()
    return row


def _gateway(*, resolved_turn=True):
    return SimpleNamespace(
        supports_resolved_turn=resolved_turn,
        policy=AgentPolicy(enabled=True),
        require_available=lambda: None,
    )


def _start(session, actor, key, *, resolved_turn=True):
    return tasks.start_task(
        session,
        actor,
        "recommend",
        {"message": "Hello"},
        key,
        _gateway(resolved_turn=resolved_turn),
    )


def _bindings(session, actor):
    return session.scalars(
        select(AgentBinding).where(
            AgentBinding.tenant_id == actor.tenant_id,
            AgentBinding.user_id == actor.user_id,
        )
    ).all()


def _enable(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_AGENT_SETTINGS_ENABLED", "true")


def test_a_saved_profile_choice_seeds_the_default_binding_and_the_start_resolves(db, monkeypatch):
    session, actor, _ = db
    _enable(monkeypatch)
    profile = _profile(session, actor)
    _settings_row(session, actor, profile=profile, model="model-b")

    _start(session, actor, "seed-a")

    (row,) = _bindings(session, actor)
    assert row.agent_key == "default"
    assert row.provider_id == profile.id
    assert row.model == "model-b"
    # The start mode now resolves through the seeded default.
    resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed("chat"))
    assert resolved.start_mode == "chat"
    assert resolved.modes[0].binding.model == "model-b"


def test_the_seed_is_idempotent_and_never_overwrites_an_explicit_binding(db, monkeypatch):
    session, actor, _ = db
    _enable(monkeypatch)
    saved = _profile(session, actor)
    explicit = _profile(session, actor)
    _settings_row(session, actor, profile=saved, model="model-a")
    _start(session, actor, "seed-b-first")
    (row,) = _bindings(session, actor)
    assert row.provider_id == saved.id

    # An explicit choice written after the seed wins: the next start does not reseed it.
    row.provider_id = explicit.id
    row.model = "model-b"
    session.flush()

    _start(session, actor, "seed-b-second")
    (again,) = _bindings(session, actor)
    assert again.id == row.id
    assert again.provider_id == explicit.id
    assert again.model == "model-b"


def test_no_saved_choice_and_no_binding_still_fails_closed(db, monkeypatch):
    session, actor, _ = db
    _enable(monkeypatch)

    with pytest.raises(PlatformError) as refused:
        _start(session, actor, "seed-c")

    assert refused.value.code == "provider_unavailable"
    assert refused.value.details == {
        "reason": "mode_model_unconfigured",
        "key": "main:chat",
        "mode": "chat",
    }
    assert _bindings(session, actor) == []


@pytest.mark.parametrize("case", ["disabled_profile", "unlisted_model"])
def test_a_choice_that_cannot_be_bound_writes_nothing_and_keeps_the_refusal(db, monkeypatch, case):
    session, actor, _ = db
    _enable(monkeypatch)
    profile = _profile(session, actor, enabled=case != "disabled_profile")
    _settings_row(
        session,
        actor,
        profile=profile,
        model="not-listed" if case == "unlisted_model" else "model-a",
    )

    with pytest.raises(PlatformError) as refused:
        _start(session, actor, f"seed-d-{case}")

    assert refused.value.code == "provider_unavailable"
    assert refused.value.details["reason"] == "mode_model_unconfigured"
    assert _bindings(session, actor) == []


def test_flag_off_creates_no_binding_and_keeps_the_old_path(db, monkeypatch):
    session, actor, _ = db
    monkeypatch.delenv("PLATFORM_AGENT_AGENT_SETTINGS_ENABLED", raising=False)
    profile = _profile(session, actor)
    _settings_row(session, actor, profile=profile, model="model-a")

    started = _start(session, actor, "seed-e", resolved_turn=False)

    assert started["id"]
    assert _bindings(session, actor) == []


def test_a_workspace_row_does_not_seed_for_a_member_and_the_seeded_row_is_owner_scoped(
    db, monkeypatch
):
    session, actor, _ = db
    _enable(monkeypatch)
    workspace_profile = _profile(session, actor)
    own_profile = _profile(session, actor)
    _settings_row(session, actor, scope="workspace", profile=workspace_profile, model="model-a")
    own_row = _settings_row(session, actor)

    # The member's own row is the target row, so the workspace choice seeds nothing.
    with pytest.raises(PlatformError):
        _start(session, actor, "seed-f-first")
    assert _bindings(session, actor) == []

    own_row.tutor_backend_kind = "profile"
    own_row.tutor_backend_profile_id = own_profile.id
    own_row.tutor_backend_model = "model-b"
    session.flush()

    _start(session, actor, "seed-f-second")
    (row,) = _bindings(session, actor)
    assert row.provider_id == own_profile.id
    assert row.model == "model-b"
    assert (row.tenant_id, row.user_id) == (actor.tenant_id, actor.user_id)


@pytest.mark.requires_package("deepagents")
def test_regression_arm_flag_on_saved_choice_without_binding_seeds_and_the_turn_starts(
    db, monkeypatch
):
    """The desktop shape end to end: flag on, a saved tutor profile choice, no AgentBinding.

    The start seeds the default binding, and the worker's own catalog read (the runner, not
    ``start_task``) resolves it, so the turn really runs. On pre-seed code the start refuses
    with ``mode_model_unconfigured`` and the turn never starts.
    """
    from mytutoros.platform.agent import deepagents_runner
    from mytutoros.platform.agent.loop import Budget
    from mytutoros.runtime.agentic.usage import UsageTracker
    from tests.platform.agent.test_deepagents_runner import ScriptedClient, reply

    session, actor, _ = db
    _enable(monkeypatch)
    profile = _profile(session, actor)
    _settings_row(session, actor, profile=profile, model="model-b")

    started = _start(session, actor, "regression-arm")
    assert started["id"]
    (binding,) = _bindings(session, actor)
    assert binding.agent_key == "default"
    assert binding.model == "model-b"

    # The worker re-resolves the catalog for the run itself; the seeded row must carry it.
    built = []

    def build(binding, *, limits=None):
        client = ScriptedClient([reply("Started on the seeded binding.")])
        built.append((binding, client))
        return client, binding.model, "custom", {"max_tokens": 100}

    monkeypatch.setattr(deepagents_runner, "build_binding_llm", build)
    monkeypatch.setattr(deepagents_runner, "time", SimpleNamespace(monotonic=lambda: 0.0))
    outcome = asyncio.run(
        deepagents_runner.run_deepagents_agent(
            {
                "task_type": "home_chat",
                "user_id": str(actor.user_id),
                "tenant_id": str(actor.tenant_id),
                "inputs": {"message": "Hello"},
            },
            [],
            Budget(tool_calls=8, seconds=120, tokens=100000),
            session=session,
            context={"message": "Hello"},
            usage=UsageTracker(model="test-model"),
        )
    )
    assert outcome.status == "ok", outcome
    assert built, "the run built no model from the seeded binding"
    assert built[0][0].model == "model-b"
