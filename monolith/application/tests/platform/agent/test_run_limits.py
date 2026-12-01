"""Configurable agent limits: the defaults, the layers, the rail and the wire.

The numbers live in ``run_limits``, are stored on the policy rows the daily caps already use, and
reach their consumers (the tool loop, the legacy host, the context adapter, the quiz tool, the
memory recorder). These tests pin each step without a database; the HTTP and migration coverage
lives with the settings tests.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import run_limits, settings_service
from mytutoros.platform.agent.models import AgentPolicySettings
from mytutoros.platform.agent.settings_service import Actor
from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from tests.platform.agent._scripted import FINAL_TURN, ScriptedClient

TENANT = uuid4()
MEMBER = uuid4()
ACTOR = ActorContext(user_id=MEMBER, tenant_id=TENANT, session_id=uuid4())
TASK = {
    "task_type": "home_chat",
    "prompt": "which lesson next",
    "user_id": MEMBER,
    "tenant_id": TENANT,
}
_SESSION = object()


class FakeScalars:
    def __init__(self, rows):
        self._rows = list(rows)

    def all(self):
        return list(self._rows)


class FakeSession:
    """Only the calls the settings service and the resolver make; nothing is persisted."""

    def __init__(self, *, policy_rows=None, model_rows=None):
        self.policy_rows = list(policy_rows or [])
        self.model_rows = list(model_rows or [])
        self.added = []
        self.flushed = 0

    def scalars(self, statement):
        sql = str(statement)
        if "platform_agent_policy_settings" in sql:
            return FakeScalars(self.policy_rows)
        return FakeScalars(self.model_rows)

    def scalar(self, statement):
        # No stored global flag, no price row: the view falls back to its documented defaults.
        return None

    def add(self, obj):
        self.added.append(obj)

    def flush(self):
        self.flushed += 1

    def execute(self, statement):
        # The members roster is the one read that goes through ``execute``; unit tests do not
        # seed it, so the roster is empty.
        return FakeScalars([])


def _row(scope="tenant", **limits):
    return SimpleNamespace(
        id=uuid4(),
        scope=scope,
        tenant_id=TENANT,
        user_id=MEMBER if scope == run_limits.USER else None,
        daily_usd=None,
        monthly_usd=None,
        daily_tokens=None,
        allow_platform_key=None,
        limits=dict(limits) or None,
        updated_by=None,
        created_at=None,
        updated_at=None,
    )


def _admin():
    return Actor(MEMBER, TENANT, frozenset({"admin"}), frozenset())


def _member():
    return Actor(MEMBER, TENANT, frozenset({"learner"}), frozenset())


def _stub(monkeypatch):
    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", lambda *args: ACTOR)
    monkeypatch.setattr(agent_loop, "authorize_course", lambda *args, **kwargs: None)
    monkeypatch.setattr(agent_loop, "authorize_learning", lambda *args, **kwargs: None)


# --- the table of defaults and the rails ---------------------------------------------------


def test_every_default_sits_under_its_rail_and_the_kinds_differ():
    for name, spec in run_limits.SPECS.items():
        assert spec.default <= spec.ceiling, name
        if spec.build is not None:
            assert spec.build <= spec.ceiling, name
    build = run_limits.defaults_for("builder_chat")
    chat = run_limits.defaults_for("home_chat")
    assert (build.kind, chat.kind) == (run_limits.BUILD, run_limits.CHAT)
    assert build.max_output_tokens > chat.max_output_tokens
    assert build.seconds > chat.seconds
    assert build.prompt_max_chars > chat.prompt_max_chars
    assert run_limits.defaults_for("not_a_task").kind == run_limits.CHAT
    # Every task type the loop runs has a kind, so no run silently takes a different table.
    for task_type in run_limits.KIND_BY_TASK_TYPE:
        assert run_limits.defaults_for(task_type).kind in run_limits.KINDS


def test_a_saved_value_above_its_rail_is_refused_with_a_reason():
    ceiling = run_limits.SPECS["max_output_tokens"].ceiling
    with pytest.raises(ValueError, match="above_ceiling"):
        run_limits.parse("max_output_tokens", ceiling + 1)
    for value, reason in (
        (0, "must_be_positive"),
        (12.5, "invalid"),
        (True, "invalid"),
        ("5000", "invalid"),
    ):
        with pytest.raises(ValueError, match=reason):
            run_limits.parse("seconds", value)
    assert run_limits.parse("max_tool_calls", None) is None
    assert run_limits.parse("max_tool_calls", 25) == 25
    # USD and a call timeout are fractions; the rest are whole numbers.
    assert run_limits.parse("max_cost_usd", 1.5) == 1.5
    with pytest.raises(ValueError, match="unknown_field"):
        run_limits.parse("not_a_limit", 1)


def test_a_stored_value_above_its_rail_is_clamped_instead_of_stopping_the_run():
    assert run_limits.applied("seconds", 10**6) == run_limits.SPECS["seconds"].ceiling
    assert run_limits.applied("seconds", 0) is None
    assert run_limits.applied("seconds", "soon") is None
    assert run_limits.applied("seconds", None) is None


# --- the ceiling follows the model and the deployment ---------------------------------------


def test_a_known_large_context_model_raises_the_token_and_size_rails():
    rails = run_limits.model_rails("google", "gemini-2.5-pro", byok=True, environ={})
    assert rails["max_total_tokens"] == (1_048_576, "model")
    assert rails["max_output_tokens"] == (65_536, "model")
    # Roughly four characters per token, with the deployment's size backstop on top.
    assert rails["prompt_max_chars"] == (4_000_000, "deployment")
    # Counts and wall clock are deployment configuration, not model properties.
    assert rails["max_tool_calls"] == (500, "deployment")
    assert rails["seconds"] == (3600, "deployment")
    assert rails["max_quiz_blocks"] == (100, "deployment")
    assert rails["build_lesson_seconds"] == (3600, "deployment")


def test_an_unknown_model_uses_the_configurable_large_context_default():
    rails = run_limits.model_rails("openai", "gpt-future-1m", byok=True, environ={})
    assert rails["max_total_tokens"] == (1_000_000, "deployment")
    assert rails["max_output_tokens"] == (64_000, "deployment")

    tuned = run_limits.model_rails(
        "openai",
        "gpt-future-1m",
        byok=True,
        environ={
            "PLATFORM_AGENT_MODEL_CONTEXT_DEFAULT": "500000",
            "PLATFORM_AGENT_MODEL_OUTPUT_DEFAULT": "32000",
        },
    )
    assert tuned["max_total_tokens"] == (500_000, "deployment")
    assert tuned["max_output_tokens"] == (32_000, "deployment")


def test_a_platform_key_run_keeps_the_conservative_rails_while_byok_can_reach_the_model():
    platform = run_limits.model_rails("google", "gemini-2.5-pro", byok=False, environ={})
    assert platform["max_total_tokens"] == (200_000, "platform")
    assert platform["max_output_tokens"] == (32_000, "platform")
    assert platform["max_tool_calls"] == (100, "platform")
    assert platform["seconds"] == (600, "platform")

    byok = run_limits.model_rails("google", "gemini-2.5-pro", byok=True, environ={})
    assert byok["max_total_tokens"] == (1_048_576, "model")
    assert byok["max_output_tokens"] == (65_536, "model")
    assert byok["max_tool_calls"] == (500, "deployment")


def test_a_saved_override_above_the_old_cap_is_accepted_up_to_the_model_limit():
    byok = run_limits.model_rails("openai", "gpt-4.1", byok=True, environ={})
    assert run_limits.parse("max_total_tokens", 400_000, rails=byok) == 400_000
    # The same value is still refused on the platform key, which keeps its spend rail.
    platform = run_limits.model_rails("openai", "gpt-4.1", byok=False, environ={})
    with pytest.raises(ValueError, match="above_ceiling"):
        run_limits.parse("max_total_tokens", 400_000, rails=platform)


def test_the_deployment_backstop_still_bounds_a_models_full_window():
    rails = run_limits.model_rails(
        "google",
        "gemini-2.5-pro",
        byok=True,
        environ={"PLATFORM_AGENT_MAX_TOTAL_TOKENS_CEILING": "300000"},
    )
    assert rails["max_total_tokens"] == (300_000, "deployment")
    with pytest.raises(ValueError, match="above_ceiling"):
        run_limits.parse("max_total_tokens", 300_001, rails=rails)


def test_a_saved_high_value_applies_on_byok_and_is_clamped_on_the_platform_key():
    rows = {run_limits.TENANT: _row(max_total_tokens=400_000)}
    platform = run_limits.resolve(
        None,
        tenant_id=TENANT,
        user_id=MEMBER,
        task_type="home_chat",
        rows=rows,
        byok=False,
        rails=run_limits.model_rails("openai", "gpt-4.1", byok=False, environ={}),
    )
    assert platform.max_total_tokens == 200_000

    byok = run_limits.resolve(
        None,
        tenant_id=TENANT,
        user_id=MEMBER,
        task_type="home_chat",
        rows=rows,
        byok=True,
        rails=run_limits.model_rails("openai", "gpt-4.1", byok=True, environ={}),
    )
    assert byok.max_total_tokens == 400_000


# --- resolution ---------------------------------------------------------------------------


def test_without_a_row_the_run_gets_its_kind_defaults():
    limits = run_limits.resolve(
        None, tenant_id=TENANT, user_id=MEMBER, task_type="assist_quiz", rows={}
    )
    assert limits == run_limits.defaults_for("assist_quiz")
    assert limits.source == run_limits.DEFAULT


def test_workspace_wins_over_the_default_and_the_users_billable_row_only_when_it_pays():
    rows = {
        run_limits.TENANT: _row(max_output_tokens=12000),
        run_limits.USER: _row(run_limits.USER, max_output_tokens=20000, prompt_max_chars=30000),
    }

    platform_run = run_limits.resolve(
        None, tenant_id=TENANT, user_id=MEMBER, task_type="home_chat", rows=rows
    )
    assert platform_run.max_output_tokens == 12000
    assert platform_run.sources["max_output_tokens"] == run_limits.TENANT
    # The coarse source is the last layer that set any field; the per-field map is the precise
    # answer, and it is what the settings view reports.
    assert platform_run.source == run_limits.USER
    # An input size the member chooses is not provider spend, so it applies either way.
    assert platform_run.prompt_max_chars == 30000
    assert platform_run.sources["prompt_max_chars"] == run_limits.USER

    byok_run = run_limits.resolve(
        None, tenant_id=TENANT, user_id=MEMBER, task_type="home_chat", rows=rows, byok=True
    )
    assert byok_run.max_output_tokens == 20000
    assert byok_run.source == run_limits.USER


def test_a_resolved_limit_becomes_the_loop_budget_and_the_legacy_policy():
    limits = run_limits.defaults_for("builder_chat")
    budget = limits.as_budget()
    assert (budget.tool_calls, budget.seconds, budget.tokens) == (
        limits.max_tool_calls,
        limits.seconds,
        limits.max_total_tokens,
    )
    policy = limits.as_policy()
    assert policy.max_input_chars == limits.max_input_chars
    assert policy.timeout_seconds == limits.task_timeout_seconds
    assert policy.max_cost_usd == limits.max_cost_usd
    assert policy.max_total_tokens == limits.max_total_tokens


def test_the_daily_allowance_has_a_default_a_workspace_value_and_a_user_value():
    assert run_limits.daily_task_limit({}) == (20, run_limits.DEFAULT)
    assert run_limits.daily_task_limit({run_limits.TENANT: _row(daily_tasks=30)}) == (
        30,
        run_limits.TENANT,
    )
    both = {
        run_limits.TENANT: _row(daily_tasks=30),
        run_limits.USER: _row(run_limits.USER, daily_tasks=5),
    }
    assert run_limits.daily_task_limit(both, byok=True) == (5, run_limits.USER)
    # A row edited outside the service is clamped to the rail, not obeyed.
    assert run_limits.daily_task_limit({run_limits.TENANT: _row(daily_tasks=9999)}) == (
        run_limits.DAILY_TASKS_CEILING,
        run_limits.TENANT,
    )


def test_a_members_own_daily_value_does_not_raise_the_platform_allowance():
    """The rail tutor-qa-security found: the user layer is BYOK-only, like the billable numbers."""
    rows = {
        run_limits.TENANT: _row(daily_tasks=30),
        run_limits.USER: _row(run_limits.USER, daily_tasks=200),
    }
    # A platform-key run keeps the workspace number...
    assert run_limits.daily_task_limit(rows, byok=False) == (30, run_limits.TENANT)
    # ...and without a workspace value it keeps the default, not the member's 200.
    only_user = {run_limits.USER: _row(run_limits.USER, daily_tasks=200)}
    assert run_limits.daily_task_limit(only_user, byok=False) == (
        run_limits.DAILY_TASKS_DEFAULT,
        run_limits.DEFAULT,
    )
    # On the member's own key their value is the allowance.
    assert run_limits.daily_task_limit(only_user, byok=True) == (200, run_limits.USER)
    # The view says which value applies, so a settings screen can explain it.
    daily = run_limits.view(rows=rows, byok=False)["daily_tasks"]
    assert daily["value"] == 30
    assert daily["user"] == 200
    assert daily["user_applies"] is False


# --- saving through the settings service --------------------------------------------------


def test_a_saved_limit_is_stored_on_the_scope_the_caller_named():
    session = FakeSession()
    body = {"limits": {"run": {"tenant": {"max_output_tokens": 12000, "seconds": 240}}}}
    settings_service.save_settings(session, _admin(), body, environ={})
    row = next(item for item in session.added if isinstance(item, AgentPolicySettings))
    assert row.scope == run_limits.TENANT
    assert row.limits == {"max_output_tokens": 12000, "seconds": 240}


def test_a_saved_limit_above_its_rail_is_a_field_error():
    session = FakeSession()
    body = {
        "limits": {
            "run": {
                "tenant": {"max_output_tokens": run_limits.SPECS["max_output_tokens"].ceiling + 1}
            }
        }
    }
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(session, _admin(), body, environ={})
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"] == {
        "limits.run.tenant.max_output_tokens": "above_ceiling"
    }


def test_a_daily_allowance_above_its_rail_is_a_field_error():
    body = {"limits": {"daily_tasks": {"tenant": run_limits.DAILY_TASKS_CEILING + 1}}}
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(FakeSession(), _admin(), body, environ={})
    assert refused.value.details["fields"] == {"limits.daily_tasks.tenant": "above_ceiling"}


def test_a_member_may_set_their_own_limits_but_not_the_workspaces():
    session = FakeSession()
    body = {"limits": {"run": {"user": {"max_tool_calls": 60}}}}
    settings_service.save_settings(session, _member(), body, environ={})
    row = next(item for item in session.added if isinstance(item, AgentPolicySettings))
    assert row.scope == run_limits.USER
    assert row.limits == {"max_tool_calls": 60}

    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            FakeSession(),
            _member(),
            {"limits": {"run": {"tenant": {"max_tool_calls": 60}}}},
            environ={},
        )
    assert refused.value.code == "forbidden"

    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(
            FakeSession(), _member(), {"provider": "openai", "model": "gpt-4o"}, environ={}
        )
    assert refused.value.code == "forbidden"


def _model_row(**overrides):
    values = {
        "id": uuid4(),
        "scope": "workspace",
        "tenant_id": TENANT,
        "user_id": None,
        "provider": "openai",
        "model": "gpt-4.1",
        "base_url": None,
        "key_ciphertext": "v1.sealed",
        "key_last4": "1234",
        "key_updated_at": None,
        "updated_by": None,
        "created_at": None,
        "updated_at": None,
        "tutor_backend_kind": None,
        "tutor_backend_id": None,
        "tutor_backend_model": None,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_a_member_can_save_a_limit_above_the_old_cap_when_their_model_and_key_allow_it():
    session = FakeSession(model_rows=[_model_row()])
    body = {"limits": {"run": {"user": {"max_total_tokens": 400_000}}}}
    settings_service.save_settings(session, _member(), body, environ={})
    row = next(item for item in session.added if isinstance(item, AgentPolicySettings))
    assert row.scope == run_limits.USER
    assert row.limits == {"max_total_tokens": 400_000}


def test_the_same_limit_is_refused_on_the_platform_key():
    session = FakeSession(model_rows=[_model_row(key_ciphertext=None)])
    body = {"limits": {"run": {"user": {"max_total_tokens": 400_000}}}}
    with pytest.raises(PlatformError) as refused:
        settings_service.save_settings(session, _member(), body, environ={})
    assert refused.value.details["fields"] == {"limits.run.user.max_total_tokens": "above_ceiling"}


def test_the_read_uses_the_selected_model_when_it_is_known():
    limits = settings_service.limits_view(
        FakeSession(),
        tenant_id=TENANT,
        user_id=MEMBER,
        settings=SimpleNamespace(agent_daily_usd=1.0, agent_daily_tokens=400000),
        environ={},
        byok=True,
        provider="google",
        model="gemini-2.5-pro",
    )
    run = limits["run"]
    assert run["ceilings"]["max_total_tokens"] == 1_048_576
    assert run["ceilings"]["max_output_tokens"] == 65_536
    assert run["ceiling_sources"]["max_total_tokens"] == "model"
    assert run["ceilings"]["max_tool_calls"] == 500


def test_the_read_reports_every_resolved_number_its_rail_and_the_daily_allowance():
    session = FakeSession(
        policy_rows=[_row(max_output_tokens=12000, daily_tasks=30, max_quiz_blocks=20)]
    )
    limits = settings_service.limits_view(
        session,
        tenant_id=TENANT,
        user_id=MEMBER,
        settings=SimpleNamespace(agent_daily_usd=1.0, agent_daily_tokens=400000),
        environ={},
    )
    run = limits["run"]
    build = run["resolved"]["build"]
    assert build["values"]["max_output_tokens"] == 12000
    assert build["values"]["max_quiz_blocks"] == 20
    assert build["sources"]["max_output_tokens"] == run_limits.TENANT
    assert build["sources"]["seconds"] == run_limits.DEFAULT
    assert run["resolved"]["chat"]["values"]["max_output_tokens"] == 12000
    # With no model selected the ceiling is the deployment's large-context assumption; the
    # platform-key fields stay at the conservative spend rails.
    assert run["ceilings"]["max_total_tokens"] == 200_000
    assert run["ceilings"]["max_output_tokens"] == 32_000
    assert run["ceilings"]["prompt_max_chars"] == 4_000_000
    assert run["ceilings"]["build_lesson_concurrency"] == 16
    assert run["ceiling_sources"]["max_total_tokens"] == "platform"
    assert run["ceiling_sources"]["prompt_max_chars"] == "deployment"
    assert run["tenant"] == {"max_output_tokens": 12000, "max_quiz_blocks": 20}
    assert run["user"] == {}
    assert run["user_applies"] is False
    assert run["daily_tasks"] == {
        "value": 30,
        "source": run_limits.TENANT,
        "ceiling": run_limits.DAILY_TASKS_CEILING,
        "ceiling_source": "deployment",
        "tenant": 30,
        "member_default": None,
        "user": None,
        "user_applies": False,
    }


# --- each consumer reads the resolved number ------------------------------------------------


def test_the_context_budgets_come_from_the_run_limits():
    limits = run_limits.Limits(
        {
            **run_limits.defaults_for("home_chat").values,
            "context_max_chars": 50,
            "context_max_total_chars": 400,
        },
        kind=run_limits.CHAT,
    )
    # A context that does not fit is cut to the budget, and the note says so.
    message = agent_loop._user_message(
        "home_chat", {"message": "hi"}, {"lesson": "x" * 500}, limits
    )
    assert "[course data truncated]" in message
    assert len(message) <= 400


def test_the_home_context_adapter_fits_to_the_supplied_budget():
    from mytutoros.platform.agent.adapters import _fit_home_context

    context = {
        "profile": {},
        "goals": [],
        "enrollments": [],
        "lessons": [{"id": str(uuid4()), "title": "A lesson" * 20}] * 5,
        "history": [],
        "memory": [],
        "personalization": True,
        "message": "hi",
    }
    fitted = _fit_home_context(context, 400)
    assert len(fitted["lessons"]) < len(context["lessons"])
    # Without a budget the module default still applies, and the input is untouched.
    assert len(context["lessons"]) == 5


def test_the_quiz_tool_offers_and_keeps_only_the_configured_count():
    from mytutoros.platform.agent.tools.builder import QuizGenerateTool

    tool = QuizGenerateTool({}, complete=lambda prompt, system: "{}", max_quiz_blocks=20)
    maximum = tool.get_definition().to_openai_schema()["function"]["parameters"]["properties"][
        "count"
    ]["maximum"]
    assert maximum == 20

    async def complete(prompt, system):
        return '{"blocks": []}'

    tool = QuizGenerateTool({}, complete=complete, max_quiz_blocks=20)
    result = asyncio.run(tool.execute(lesson_id="l1", count=11))
    # The configured rail is 20, so 11 is accepted instead of the old fixed 10.
    assert "between 1 and 10" not in result.content


def test_the_memory_recorder_stages_only_the_configured_number():
    from mytutoros.platform.agent.memory_recorder import MemoryRecorder

    recorder = MemoryRecorder("I like short lessons and early mornings", True, max_remembered=1)
    recorder.stage("preferences", "Prefers short lessons", "like short lessons")
    with pytest.raises(ValueError, match="Only 1 facts"):
        recorder.stage("preferences", "Likes mornings", "early mornings")


def test_the_langgraph_history_render_keeps_the_configured_window():
    from mytutoros.platform.agent.langgraph_runner import _render_prompt

    messages = [{"role": "user", "content": f"m{index}"} for index in range(10)]
    prompt = _render_prompt("now", messages, [], history_max=2, message_max=100)
    assert "m8" in prompt and "m9" in prompt
    assert "m7" not in prompt


def test_the_loop_sends_the_resolved_output_cap_to_the_provider(monkeypatch):
    _stub(monkeypatch)
    limits = run_limits.defaults_for("builder_chat")
    limits = run_limits.Limits({**limits.values, "max_output_tokens": 12000}, kind=limits.kind)
    client = ScriptedClient([FINAL_TURN])

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            TASK,
            [],
            agent_loop.Budget(),
            session=_SESSION,
            client=client,
            limits=limits,
        )
    )

    assert outcome.status == "ok"
    assert client.requests[0]["max_tokens"] == 12000
