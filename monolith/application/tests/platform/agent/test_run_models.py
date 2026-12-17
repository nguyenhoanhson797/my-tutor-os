"""Per-mode/per-agent model resolution (item 77 slice A, memo §4.1).

Runs against the planner's real PostgreSQL schema. Proves the exact fallback matrix
(main mode -> default, sub -> start mode -> default, default unset fails closed), that a
broken start mode refuses before anything is returned while broken non-start modes and
broken explicit sub bindings are recorded instead, that another user's binding, provider
or model never resolves here, and that resolution is bulk reads (three queries, one
decrypt per distinct provider). The pure grammar/config cases need no database.
"""

import base64
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import event, select

from mytutoros.platform.agent import agent_files, keyvault, provider_profiles, run_models
from mytutoros.platform.agent.models import (
    AgentBinding,
    AgentModeSetting,
    AgentSubagent,
    ProviderModel,
    ProviderProfile,
)
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError

KEK = bytes([7]) * 32
SECRET = "sk-live-0123456789abcdef"
SAFE = frozenset({"outline.read", "lesson.read", "lesson.search"})


@pytest.fixture(autouse=True)
def kek(monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_KEY_ENCRYPTION_KEY", base64.urlsafe_b64encode(KEK).decode())


# -- Pure grammar and config (no database) --------------------------------------


@pytest.mark.parametrize(
    "key",
    [
        "default",
        "main:chat",
        "main:build",
        "main:teach",
        "sub:ab",
        "sub:a1",
        "sub:fact-check",
        "sub:" + "a" * 40,
        "sub:a-" + "b" * 38,
    ],
)
def test_key_grammar_accepts_the_documented_shapes(key):
    assert run_models.valid_agent_key(key) is True
    assert run_models.clean_agent_key(key) == key


@pytest.mark.parametrize(
    "key",
    [
        "",
        " ",
        "chat",
        "main",
        "main:",
        "main:grade",
        "main:CHAT",
        "main:chat:extra",
        "DEFAULT",
        "default ",
        " default",
        "sub:",
        "sub:a",
        "sub:A1",
        "sub:-ab",
        "sub:a_b",
        "sub:a b",
        "sub:a.b",
        "sub:" + "a" * 41,
        "xdefault",
        None,
        42,
    ],
)
def test_key_grammar_rejects_everything_else(key):
    assert run_models.valid_agent_key(key) is False


def test_clean_agent_key_refuses_with_a_field_error():
    with pytest.raises(PlatformError) as refused:
        run_models.clean_agent_key("main:grade")
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"] == {"key": "invalid"}


def test_mode_config_defaults_and_typed_values():
    assert run_models.clean_mode_config(None) == {"allow_subagents": True, "max_delegations": 4}
    assert run_models.clean_mode_config({}) == {"allow_subagents": True, "max_delegations": 4}
    assert run_models.clean_mode_config({"allow_subagents": False}) == {
        "allow_subagents": False,
        "max_delegations": 4,
    }
    assert run_models.clean_mode_config({"max_delegations": 0})["max_delegations"] == 0
    assert run_models.clean_mode_config({"max_delegations": 10})["max_delegations"] == 10


@pytest.mark.parametrize(
    "raw,fields",
    [
        ({"surprise": True}, {"config": "unknown_keys"}),
        ({"allow_subagents": "yes"}, {"config.allow_subagents": "must_be_boolean"}),
        ({"allow_subagents": 1}, {"config.allow_subagents": "must_be_boolean"}),
        ({"max_delegations": True}, {"config.max_delegations": "must_be_integer"}),
        ({"max_delegations": 1.5}, {"config.max_delegations": "must_be_integer"}),
        ({"max_delegations": -1}, {"config.max_delegations": "out_of_range"}),
        ({"max_delegations": 11}, {"config.max_delegations": "out_of_range"}),
        ("not-an-object", {"config": "must_be_object"}),
    ],
)
def test_mode_config_strict_refusals_name_the_field(raw, fields):
    with pytest.raises(PlatformError) as refused:
        run_models.clean_mode_config(raw)
    assert refused.value.details["fields"] == fields


def test_mode_config_lenient_read_degrades_to_defaults():
    assert run_models.clean_mode_config({"max_delegations": 99, "x": 1}, strict=False) == {
        "allow_subagents": True,
        "max_delegations": 4,
    }
    assert run_models.clean_mode_config("junk", strict=False)["max_delegations"] == 4


def test_params_merge_precedence_and_registry_overrides():
    dropped: set[str] = set()
    merged = run_models.merge_params(
        provider_params={"temperature": 0.1, "top_p": 0.2},
        model_params={"temperature": 0.2, "max_output_tokens": 500},
        document_params={"temperature": 0.3},
        binding_params={"temperature": 0.4, "reasoning_effort": "high"},
        dropped=dropped,
    )
    assert merged == {
        "temperature": 0.4,
        "top_p": 0.2,
        "max_output_tokens": 500,
        "reasoning_effort": "high",
    }
    assert dropped == set()

    removed: set[str] = set()
    assert (
        run_models.merge_params(
            binding_params={"temperature": 0.4}, model_name="kimi-k3", dropped=removed
        )
        == {}
    )
    assert removed == {"temperature"}

    bad: set[str] = set()
    assert (
        run_models.merge_params(
            provider_params={"api_key": "sneak", "temperature": True},
            model_params={"top_p": 2, "reasoning_effort": "ultra"},
            dropped=bad,
        )
        == {}
    )
    assert bad == {"api_key", "temperature", "top_p", "reasoning_effort"}


def test_guideline_cap_and_mode_names():
    assert run_models.clean_guideline("x" * 1400) == "x" * 1400
    with pytest.raises(PlatformError) as refused:
        run_models.clean_guideline("x" * 1401)
    assert refused.value.details["fields"] == {"guideline": "too_long"}
    assert run_models.clean_mode("teach") == "teach"
    with pytest.raises(PlatformError):
        run_models.clean_mode("grade")


def test_the_settings_flag_defaults_off(monkeypatch):
    monkeypatch.delenv("PLATFORM_AGENT_AGENT_SETTINGS_ENABLED", raising=False)
    assert PlatformSettings().agent_agent_settings_enabled is False
    monkeypatch.setenv("PLATFORM_AGENT_AGENT_SETTINGS_ENABLED", "true")
    assert PlatformSettings().agent_agent_settings_enabled is True


def test_every_failure_reason_is_named_once():
    assert run_models.FAILURE_REASONS == (
        "mode_model_unconfigured",
        "default_model_unconfigured",
        "provider_disabled",
        "model_disabled",
        "key_missing",
        "key_unreadable",
        "unknown_price",
    )


# -- Database-backed resolution ----------------------------------------------------


def _profile(session, actor, *, models=("model-a", "model-b"), key=SECRET, name=None, enabled=True):
    profile = ProviderProfile(
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        name=name or f"Provider {uuid4().hex[:8]}",
        enabled=enabled,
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


def _bind(session, actor, key, profile, model="model-a", params=None):
    session.add(
        AgentBinding(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            agent_key=key,
            provider_id=profile.id,
            model=model,
            params=params or {},
        )
    )
    session.flush()


def _definition(name="fact-check"):
    text = (
        f"---\nname: {name}\ndescription: Checks claims.\ntools: [lesson.read]\n---\n\nCheck it.\n"
    )
    return agent_files.parse_agent_text(text, safe_tools=SAFE)


def _refusal(session, actor, needed, **kwargs):
    with pytest.raises(PlatformError) as refused:
        run_models.resolve_run_models(session, actor, needed, **kwargs)
    assert refused.value.code == "provider_unavailable"
    return refused.value.details


def test_default_binding_resolves_every_mode_by_fallback(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "default", profile, "model-b")

    resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed("teach"))

    assert resolved.default is not None and resolved.default.model == "model-b"
    assert [item.mode for item in resolved.modes] == ["chat", "build", "teach"]
    assert all(item.source == "default" for item in resolved.modes)
    assert all(item.binding.api_key == SECRET for item in resolved.modes)
    assert all(item.guideline == "" for item in resolved.modes)
    assert all(
        item.config == {"allow_subagents": True, "max_delegations": 4} for item in resolved.modes
    )
    assert SECRET not in repr(resolved)


def test_mode_binding_wins_and_carries_guideline_and_config(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    other = _profile(session, actor)
    _bind(session, actor, "default", profile, "model-a")
    _bind(session, actor, "main:teach", other, "model-b", params={"temperature": 0.1})
    run_models.save_mode_settings(
        session,
        actor,
        "teach",
        guideline="Prefer worked examples.",
        config={"allow_subagents": False, "max_delegations": 2},
    )

    resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed("teach"))

    teach = resolved.mode("teach")
    assert teach is not None and teach.source == "mode"
    assert teach.binding.provider_id == other.id and teach.binding.model == "model-b"
    assert teach.binding.params == {"temperature": 0.1}
    assert teach.guideline == "Prefer worked examples."
    assert teach.guideline_chars == len("Prefer worked examples.")
    assert teach.config == {"allow_subagents": False, "max_delegations": 2}
    assert resolved.mode("chat").source == "default"


def test_nothing_configured_refuses_the_start_mode(planner_db):
    session, actor, *_ = planner_db
    details = _refusal(session, actor, run_models.RunNeed("build"))
    assert details == {"reason": "mode_model_unconfigured", "key": "main:build", "mode": "build"}


def test_non_start_mode_without_any_fallback_is_unavailable_only(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "main:chat", profile)

    resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed("chat"))

    assert [item.mode for item in resolved.modes] == ["chat"]
    assert [(item.mode, item.reason) for item in resolved.unavailable_modes] == [
        ("build", "default_model_unconfigured"),
        ("teach", "default_model_unconfigured"),
    ]
    assert resolved.mode("teach") is None
    assert resolved.default is None


def test_switched_off_provider_refuses_the_start_and_records_other_modes(planner_db):
    session, actor, *_ = planner_db
    off = _profile(session, actor, enabled=False)
    good = _profile(session, actor)
    _bind(session, actor, "default", good)
    _bind(session, actor, "main:chat", off)

    details = _refusal(session, actor, run_models.RunNeed("chat"))
    assert details["reason"] == "provider_disabled"

    resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed("teach"))
    assert [(item.mode, item.reason) for item in resolved.unavailable_modes] == [
        ("chat", "provider_disabled")
    ]


def test_unlisted_or_blank_model_is_model_disabled(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "main:chat", profile, "not-listed")
    details = _refusal(session, actor, run_models.RunNeed("chat"))
    assert details["reason"] == "model_disabled"

    row = session.scalar(select(AgentBinding).where(AgentBinding.agent_key == "main:chat"))
    row.model = ""
    session.flush()
    details = _refusal(session, actor, run_models.RunNeed("chat"))
    assert details["reason"] == "model_disabled"


def test_a_hidden_model_still_resolves(planner_db):
    # Profiles carry picker flags, not an enabled column: hidden removes a model from new
    # picks only, exactly as a pinned chat resolves it today.
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    row = session.scalar(
        select(ProviderModel).where(
            ProviderModel.profile_id == profile.id, ProviderModel.model_id == "model-a"
        )
    )
    row.hidden = True
    session.flush()
    _bind(session, actor, "default", profile, "model-a")

    resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed("chat"))
    assert resolved.mode("chat").binding.model == "model-a"


def test_missing_and_unreadable_keys_fail_closed_without_fallback(planner_db):
    session, actor, *_ = planner_db
    keyless = _profile(session, actor, key=None)
    _bind(session, actor, "main:chat", keyless)
    details = _refusal(session, actor, run_models.RunNeed("chat"))
    assert details["reason"] == "key_missing"

    good = _profile(session, actor)
    _bind(session, actor, "default", good)
    keyless.key_ciphertext = "v1.AAAA"
    session.flush()
    # The winning binding's provider has no usable key: the good default never pays.
    details = _refusal(session, actor, run_models.RunNeed("chat"))
    assert details["reason"] == "key_unreadable"


def test_another_owners_provider_binding_or_key_never_resolves(planner_db):
    session, actor, outsider, *_ = planner_db
    foreign = _profile(session, outsider)
    _bind(session, outsider, "default", foreign)
    # A hand-written row naming the actor but pointing at someone else's profile.
    _bind(session, actor, "main:chat", foreign)

    details = _refusal(session, actor, run_models.RunNeed("chat"))
    assert details["reason"] == "provider_disabled"
    # And the outsider's own default binding does not leak into the actor's resolution.
    details = _refusal(session, actor, run_models.RunNeed("teach"))
    assert details["reason"] == "mode_model_unconfigured"


def test_sub_without_binding_inherits_the_start_mode(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "default", profile, "model-b")
    definition = _definition()

    resolved = run_models.resolve_run_models(
        session, actor, run_models.RunNeed("teach", (definition,))
    )

    assert len(resolved.subs) == 1
    sub = resolved.subs[0]
    assert sub.key == "sub:fact-check" and sub.name == "fact-check"
    assert sub.source == "main:teach"
    assert sub.binding.model == "model-b"
    assert sub.definition == definition


def test_sub_explicit_binding_wins_and_broken_one_is_omitted(planner_db):
    session, actor, *_ = planner_db
    main_profile = _profile(session, actor)
    sub_profile = _profile(session, actor, models=("sub-model",))
    off = _profile(session, actor, enabled=False)
    _bind(session, actor, "main:chat", main_profile)
    _bind(session, actor, "sub:fact-check", sub_profile, "sub-model")
    _bind(session, actor, "sub:broken-one", off)

    resolved = run_models.resolve_run_models(
        session,
        actor,
        run_models.RunNeed("chat", (_definition("fact-check"), _definition("broken-one"))),
    )

    assert [item.key for item in resolved.subs] == ["sub:fact-check"]
    assert resolved.subs[0].source == "agent"
    assert resolved.subs[0].binding.model == "sub-model"
    assert [(item.key, item.reason) for item in resolved.unavailable_subs] == [
        ("sub:broken-one", "provider_disabled")
    ]
    assert resolved.mode("chat") is not None  # the chat was never blocked


def test_sub_document_model_and_params_resolve_through_a_provider_only_binding(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor, models=("model-a", "gpt-4.1"))
    row = session.scalar(
        select(ProviderModel).where(
            ProviderModel.profile_id == profile.id, ProviderModel.model_id == "gpt-4.1"
        )
    )
    row.extra_params = {"temperature": 0.2, "top_p": 0.4}
    session.flush()
    _bind(session, actor, "default", profile, "model-a")
    _bind(session, actor, "sub:fact-check", profile, "", params={"temperature": 0.7})
    text = (
        "---\nname: fact-check\ndescription: Checks claims.\ntools: [lesson.read]\n"
        "model: gpt-4.1\nparams: {temperature: 0.5, top_p: 0.9}\n---\n\nCheck it.\n"
    )
    definition = agent_files.parse_agent_text(text, safe_tools=SAFE)

    resolved = run_models.resolve_run_models(
        session, actor, run_models.RunNeed("chat", (definition,))
    )

    sub = resolved.subs[0]
    assert sub.source == "document"
    assert sub.binding.model == "gpt-4.1"
    assert sub.binding.params == {"temperature": 0.7, "top_p": 0.9}
    assert sub.binding.dropped_params == ()


def test_unserved_document_model_omits_the_sub_and_does_not_block_chat(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor, models=("model-a",))
    _bind(session, actor, "default", profile, "model-a")
    _bind(session, actor, "sub:fact-check", profile, "")
    text = (
        "---\nname: fact-check\ndescription: Checks claims.\ntools: [lesson.read]\n"
        "model: not-served\n---\n\nCheck it.\n"
    )
    definition = agent_files.parse_agent_text(text, safe_tools=SAFE)

    resolved = run_models.resolve_run_models(
        session, actor, run_models.RunNeed("chat", (definition,))
    )

    assert resolved.subs == ()
    assert [(item.key, item.reason, item.source) for item in resolved.unavailable_subs] == [
        ("sub:fact-check", "model_disabled", "document")
    ]
    assert resolved.mode("chat") is not None


def test_unbound_sub_with_a_wire_model_is_unavailable_until_bound(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "default", profile, "model-a")
    text = (
        "---\nname: fact-check\ndescription: Checks claims.\ntools: [lesson.read]\n"
        "model: model-b\n---\n\nCheck it.\n"
    )
    definition = agent_files.parse_agent_text(text, safe_tools=SAFE)
    resolved = run_models.resolve_run_models(
        session, actor, run_models.RunNeed("chat", (definition,))
    )
    assert resolved.subs == ()
    assert [(item.key, item.reason) for item in resolved.unavailable_subs] == [
        ("sub:fact-check", "model_disabled")
    ]


def test_provider_only_binding_with_inherited_document_uses_start_model(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "main:chat", profile, "model-b")
    _bind(session, actor, "sub:fact-check", profile, "")

    resolved = run_models.resolve_run_models(
        session, actor, run_models.RunNeed("chat", (_definition(),))
    )
    sub = resolved.subs[0]
    assert sub.binding.model == "model-b"
    assert sub.source == "main:chat"


def test_explicit_sub_binding_model_wins_over_the_document_model(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor, models=("model-a", "gpt-4.1"))
    _bind(session, actor, "default", profile, "model-a")
    _bind(session, actor, "sub:fact-check", profile, "model-a")
    text = (
        "---\nname: fact-check\ndescription: Checks claims.\ntools: [lesson.read]\n"
        "model: gpt-4.1\n---\n\nCheck it.\n"
    )
    definition = agent_files.parse_agent_text(text, safe_tools=SAFE)
    resolved = run_models.resolve_run_models(
        session, actor, run_models.RunNeed("chat", (definition,))
    )
    assert resolved.subs[0].source == "agent"
    assert resolved.subs[0].binding.model == "model-a"


def test_orphan_sub_binding_is_ignored_and_kept(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "default", profile)
    _bind(session, actor, "sub:ghost-agent", profile, "model-a")

    resolved = run_models.resolve_run_models(session, actor, run_models.RunNeed("chat"))

    assert resolved.subs == () and resolved.unavailable_subs == ()
    row = session.scalar(select(AgentBinding).where(AgentBinding.agent_key == "sub:ghost-agent"))
    assert row is not None  # ignored, not deleted


def test_unknown_price_gates_only_when_priced_and_capped(planner_db):
    session, actor, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "default", profile)
    capped = SimpleNamespace(
        agent_daily_usd=1.0, agent_global_daily_usd=0.0, agent_global_monthly_usd=0.0
    )

    # No price table supplied: opt-in gate stays open (profiles carry no provider kind).
    resolved = run_models.resolve_run_models(
        session, actor, run_models.RunNeed("chat"), settings=capped
    )
    assert resolved.default.price_in is None

    details = _refusal(session, actor, run_models.RunNeed("chat"), prices=[], settings=capped)
    assert details["reason"] == "unknown_price"

    priced = [
        SimpleNamespace(
            provider=f"profile:{profile.id}", model="model-a", in_per_mtok=1.5, out_per_mtok=3.0
        )
    ]
    resolved = run_models.resolve_run_models(
        session, actor, run_models.RunNeed("chat"), prices=priced, settings=capped
    )
    assert (resolved.default.price_in, resolved.default.price_out) == (1.5, 3.0)


def test_resolution_is_bulk_reads_with_one_decrypt_per_provider(planner_db, monkeypatch):
    session, actor, *_ = planner_db
    first = _profile(session, actor)
    second = _profile(session, actor, models=("model-c",))
    _bind(session, actor, "default", first, "model-a")
    _bind(session, actor, "main:chat", first, "model-b")
    _bind(session, actor, "main:build", second, "model-c")
    _bind(session, actor, "main:teach", first, "model-a")
    _bind(session, actor, "sub:fact-check", second, "model-c")
    session.flush()

    statements: list[str] = []

    def record(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    opens: list[str] = []
    real_open = keyvault.open_sealed

    def counting_open(kek, sealed, *, aad):
        opens.append(sealed)
        return real_open(kek, sealed, aad=aad)

    monkeypatch.setattr(keyvault, "open_sealed", counting_open)
    engine = session.get_bind()
    event.listen(engine, "before_cursor_execute", record)
    try:
        resolved = run_models.resolve_run_models(
            session, actor, run_models.RunNeed("chat", (_definition(),))
        )
    finally:
        event.remove(engine, "before_cursor_execute", record)

    assert len(resolved.modes) == 3 and len(resolved.subs) == 1
    # settings, bindings, providers/models join, skills: one bulk read each, plus nothing per
    # agent. The skills read arrived with the runtime slice (a sub's scoped reader needs them).
    assert len(statements) == 4, statements
    assert len(opens) == 2  # distinct providers, not bindings: 4 bindings, 2 decrypts


def test_save_binding_write_checks_and_upsert(planner_db):
    session, actor, outsider, *_ = planner_db
    profile = _profile(session, actor)
    foreign = _profile(session, outsider)

    with pytest.raises(PlatformError) as refused:
        run_models.save_binding(
            session, actor, "main:grade", provider_id=profile.id, model="model-a"
        )
    assert refused.value.details["fields"] == {"key": "invalid"}

    with pytest.raises(PlatformError) as refused:
        run_models.save_binding(
            session,
            actor,
            "sub:fact-check",
            provider_id=profile.id,
            model="model-a",
            builtin_names={"lesson-critic"},
        )
    assert refused.value.code == "not_found"

    with pytest.raises(PlatformError) as refused:
        run_models.save_binding(
            session, actor, "main:chat", provider_id=foreign.id, model="model-a"
        )
    assert refused.value.code == "not_found"

    with pytest.raises(PlatformError) as refused:
        run_models.save_binding(session, actor, "main:chat", provider_id=profile.id, model="nope")
    assert refused.value.details["fields"] == {"model": "not_listed"}

    row = run_models.save_binding(
        session,
        actor,
        "sub:lesson-critic",
        provider_id=profile.id,
        model="model-a",
        builtin_names={"lesson-critic"},
    )
    assert row.agent_key == "sub:lesson-critic"
    again = run_models.save_binding(
        session,
        actor,
        "sub:lesson-critic",
        provider_id=profile.id,
        model="model-b",
        builtin_names={"lesson-critic"},
    )
    assert again.id == row.id and again.model == "model-b"

    # A user sub-agent row makes its own key writable.
    session.add(
        AgentSubagent(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            source_text="doc",
            source_sha="0" * 64,
            name="fact-check",
            description="Checks claims.",
        )
    )
    session.flush()
    saved = run_models.save_binding(
        session,
        actor,
        "sub:fact-check",
        provider_id=profile.id,
        model="model-a",
        builtin_names=set(),
    )
    assert saved.agent_key == "sub:fact-check"


def test_save_mode_settings_validates_upserts_and_preserves(planner_db):
    session, actor, *_ = planner_db
    with pytest.raises(PlatformError) as refused:
        run_models.save_mode_settings(session, actor, "teach", guideline="x" * 1401)
    assert refused.value.details["fields"] == {"guideline": "too_long"}
    with pytest.raises(PlatformError) as refused:
        run_models.save_mode_settings(session, actor, "teach", config={"nope": 1})
    assert refused.value.details["fields"] == {"config": "unknown_keys"}
    with pytest.raises(PlatformError):
        run_models.save_mode_settings(session, actor, "grade", guideline="hi")

    row = run_models.save_mode_settings(
        session, actor, "teach", guideline="Be brief.", config={"max_delegations": 7}
    )
    assert row.guideline == "Be brief."
    assert row.config == {"allow_subagents": True, "max_delegations": 7}
    again = run_models.save_mode_settings(
        session, actor, "teach", config={"allow_subagents": False}
    )
    assert again.id == row.id and again.guideline == "Be brief."
    assert again.config == {"allow_subagents": False, "max_delegations": 4}

    stored = session.scalar(select(AgentModeSetting).where(AgentModeSetting.mode == "teach"))
    assert stored is not None


def test_delete_binding_removes_only_the_actors_row(planner_db):
    session, actor, outsider, *_ = planner_db
    profile = _profile(session, actor)
    _bind(session, actor, "default", profile)
    _bind(session, outsider, "default", _profile(session, outsider))

    run_models.delete_binding(session, actor, "default")

    remaining = session.scalars(select(AgentBinding)).all()
    assert [(row.user_id, row.agent_key) for row in remaining] == [(outsider.user_id, "default")]
    with pytest.raises(PlatformError) as refused:
        run_models.delete_binding(session, actor, "default")
    assert refused.value.code == "not_found"
