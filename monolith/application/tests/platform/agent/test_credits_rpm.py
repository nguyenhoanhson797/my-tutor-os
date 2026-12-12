"""PR B (item 29 remainder): credit cost, monthly credit total, and RPM for platform keys.

The machinery is the shipped one — values ride the ``limits`` JSONB of
``platform_agent_policy_settings`` beside ``daily_tasks`` (no new migration), resolution
follows the spend layers, and enforcement sits beside the spend caps at task start.
BYOK turns are exempt in the item-32 shape: their tokens are not charged credits and
their starts neither count toward nor are refused by the RPM cap.
"""

from datetime import timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import update

from mytutoros.platform.agent import run_limits, settings_service, spend_limits, tasks
from mytutoros.platform.agent.gateway import SDKGateway
from mytutoros.platform.agent.models import AgentPolicySettings, AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.router import register
from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import utcnow

PRICES = {"PLATFORM_LLM_PRICE_IN_PER_MTOK": "2.0", "PLATFORM_LLM_PRICE_OUT_PER_MTOK": "8.0"}
READY_SELECTION = {"profile_id": "offline-test", "model_id": "offline-test"}


async def _healthy_probe():
    return True


def _gateway():
    return SDKGateway(
        AgentPolicy(enabled=True),
        complete=lambda: None,
        model_selection=READY_SELECTION,
        turn_host_factory=lambda registry, store: pytest.fail("No turn host in credit tests"),
        probe=_healthy_probe,
        spawn=lambda refresh: refresh(),
    )


def _setup(db):
    session, actor, _, enrollment, lesson, *_ = db
    AgentTask.__table__.create(session.connection(), checkfirst=True)
    register(session.info["platform_registry"])
    return session, actor, enrollment, lesson


def _start(session, actor, enrollment, lesson, key):
    return tasks.start_task(
        session,
        actor,
        "tutor",
        {"prompt": "Help", "enrollment_id": str(enrollment), "lesson_id": str(lesson)},
        key,
        _gateway(),
    )


def _limits_row(scope, tenant_id, user_id=None, **limits):
    return AgentPolicySettings(
        scope=scope, tenant_id=tenant_id, user_id=user_id, limits=limits or None
    )


def _plain_row(**limits):
    return SimpleNamespace(limits=limits or None)


def _admin(actor):
    return ActorContext(actor.user_id, actor.tenant_id, uuid4(), frozenset({"admin"}), frozenset())


def _rows(workspace=None, member_default=None, self_row=None):
    return {
        spend_limits.WORKSPACE: workspace,
        spend_limits.MEMBER_DEFAULT: member_default,
        spend_limits.SELF: self_row,
    }


# --- pure resolution ---------------------------------------------------------------------------


def test_credit_cost_defaults_and_the_workspace_row_sets_the_price():
    resolved = spend_limits.resolve_credits(_rows(), environ={})
    assert resolved["cost_per_1k_tokens"] == run_limits.CREDIT_COST_DEFAULT
    assert resolved["cost_source"] == "default"

    resolved = spend_limits.resolve_credits(
        _rows(workspace=_plain_row(credits_per_1k_tokens=2.5)), environ={}
    )
    assert resolved["cost_per_1k_tokens"] == 2.5
    assert resolved["cost_source"] == "workspace"

    # A member's own row cannot set the price the platform charges: only the workspace
    # row (or the operator env) does.
    resolved = spend_limits.resolve_credits(
        _rows(self_row=_plain_row(credits_per_1k_tokens=9.0)),
        environ={"PLATFORM_AGENT_CREDITS_PER_1K_TOKENS": "3"},
    )
    assert resolved["cost_per_1k_tokens"] == 3.0
    assert resolved["cost_source"] == "ceiling"


def test_monthly_credits_and_rpm_resolve_as_the_minimum_of_the_layers():
    resolved = spend_limits.resolve_credits(
        _rows(
            workspace=_plain_row(monthly_credits=100.0, rpm=120),
            member_default=_plain_row(monthly_credits=50.0, rpm=30),
            self_row=_plain_row(monthly_credits=200.0, rpm=90),
        ),
        environ={},
    )
    assert resolved["monthly_credits"] == 50.0
    assert resolved["monthly_layer"] == "member_default"
    assert resolved["rpm"] == 30
    assert resolved["rpm_layer"] == "member_default"

    # The operator env cap is a layer too, and wins ties from the outside.
    resolved = spend_limits.resolve_credits(
        _rows(workspace=_plain_row(monthly_credits=100.0, rpm=120)),
        environ={"PLATFORM_AGENT_MONTHLY_CREDITS": "40", "PLATFORM_AGENT_RPM": "10"},
    )
    assert resolved["monthly_credits"] == 40.0
    assert resolved["monthly_layer"] == "ceiling"
    assert resolved["rpm"] == 10
    assert resolved["rpm_layer"] == "ceiling"


def test_unset_caps_read_as_uncapped_credits_and_the_default_rpm():
    resolved = spend_limits.resolve_credits(_rows(), environ={})
    assert resolved["monthly_credits"] is None
    assert resolved["monthly_layer"] is None
    assert resolved["rpm"] == run_limits.RPM_DEFAULT
    assert resolved["rpm_layer"] == "default"


def test_the_new_fields_parse_and_clamp_like_daily_tasks(monkeypatch):
    for name in (
        "PLATFORM_AGENT_CREDIT_COST_CEILING",
        "PLATFORM_AGENT_MONTHLY_CREDITS_CEILING",
        "PLATFORM_AGENT_RPM_CEILING",
    ):
        monkeypatch.delenv(name, raising=False)
    assert run_limits.parse("rpm", 10) == 10
    assert run_limits.parse("monthly_credits", 12.5) == 12.5
    assert run_limits.parse("credits_per_1k_tokens", 0.5) == 0.5
    with pytest.raises(ValueError, match="must_be_positive"):
        run_limits.parse("monthly_credits", 0)
    with pytest.raises(ValueError, match="above_ceiling"):
        run_limits.parse("rpm", run_limits.RPM_CEILING + 1)
    with pytest.raises(ValueError, match="invalid"):
        run_limits.parse("rpm", 2.5)
    # A stored value above the rail (a hand edit) clamps on read instead of refusing.
    assert run_limits.applied("rpm", 999999) == run_limits.RPM_CEILING
    assert run_limits.applied("monthly_credits", -1) is None


# --- enforcement at task start -------------------------------------------------------------------


def test_the_monthly_credit_total_stops_a_platform_turn(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup(planner_db)
    session.add(_limits_row("tenant", actor.tenant_id, monthly_credits=2.0))
    session.flush()
    _start(session, actor, enrollment, lesson, "credits-first")
    # 3,000 platform tokens at the default 1 credit/1k = 3 credits, past the total of 2.
    session.execute(update(AgentTask).values(usage={"total_tokens": 3000, "total_cost_usd": 0.01}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "credits-second")
    assert refused.value.code == "rate_limited"
    assert refused.value.details["scope"] == "credits"
    assert refused.value.details["layer"] == "workspace"
    assert refused.value.details["field"] == "monthly_credits"
    assert refused.value.details["limit"] == 2.0


def test_just_under_the_credit_total_still_starts(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup(planner_db)
    session.add(_limits_row("tenant", actor.tenant_id, monthly_credits=2.0))
    session.flush()
    _start(session, actor, enrollment, lesson, "credits-under-first")
    session.execute(update(AgentTask).values(usage={"total_tokens": 1999, "total_cost_usd": 0.01}))
    view = _start(session, actor, enrollment, lesson, "credits-under-second")
    assert view["id"]


def test_byok_usage_is_neither_charged_nor_counted(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup(planner_db)
    session.add(_limits_row("tenant", actor.tenant_id, monthly_credits=1.0))
    session.flush()
    _start(session, actor, enrollment, lesson, "credits-byok-first")
    session.execute(
        update(AgentTask).values(
            usage={"billing": "byok", "total_tokens": 100000, "total_cost_usd": 50.0}
        )
    )
    limits = run_limits.defaults_for("tutor")
    rows = spend_limits.load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    # The BYOK turn itself is exempt: a huge own-key month does not refuse it.
    tasks._enforce_spend_caps(session, actor, rows, limits, byok=True)
    # Re-billed as platform usage, the same tokens blow the credit total.
    session.execute(update(AgentTask).values(usage={"total_tokens": 100000, "total_cost_usd": 1.0}))
    rows = spend_limits.load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    with pytest.raises(PlatformError) as refused:
        spend_limits.enforce_credits_rpm(
            session, actor, rows, max_total_tokens=int(limits.max_total_tokens)
        )
    assert refused.value.details["scope"] == "credits"


def test_rpm_counts_platform_starts_in_the_last_minute(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup(planner_db)
    session.add(_limits_row("tenant", actor.tenant_id, rpm=2))
    session.flush()
    _start(session, actor, enrollment, lesson, "rpm-first")
    _start(session, actor, enrollment, lesson, "rpm-second")
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "rpm-third")
    assert refused.value.code == "rate_limited"
    assert refused.value.details["scope"] == "rpm"
    assert refused.value.details["layer"] == "workspace"
    assert refused.value.details["limit"] == 2
    assert 0 < refused.value.details["retry_after_seconds"] <= 60

    # Starts older than the rolling minute leave the window.
    session.execute(update(AgentTask).values(created_at=utcnow() - timedelta(seconds=61)))
    view = _start(session, actor, enrollment, lesson, "rpm-after-window")
    assert view["id"]


def test_byok_starts_do_not_count_toward_rpm(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup(planner_db)
    session.add(_limits_row("tenant", actor.tenant_id, rpm=1))
    session.flush()
    _start(session, actor, enrollment, lesson, "rpm-byok-first")
    session.execute(
        update(AgentTask).values(
            usage={"billing": "byok", "total_tokens": 10, "total_cost_usd": 0.0}
        )
    )
    view = _start(session, actor, enrollment, lesson, "rpm-byok-second")
    assert view["id"], "the settled BYOK start left the platform RPM window"


# --- saves: scopes, bounds, permissions ----------------------------------------------------------


def test_saved_credit_fields_round_trip_through_the_view(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    view = settings_service.save_spend_limits(
        session,
        admin,
        {
            "scope": spend_limits.WORKSPACE,
            "credits_per_1k_tokens": 2.0,
            "monthly_credits": 500.0,
            "rpm": 30,
        },
    )
    credits = view["limits"]["spend"]["credits"]
    assert credits["cost_per_1k_tokens"] == 2.0
    assert credits["cost_source"] == "workspace"
    assert credits["monthly_credits"] == 500.0
    assert credits["monthly_layer"] == "workspace"
    assert credits["rpm"] == 30
    assert credits["spent_credits_month"] == 0.0


def test_only_the_workspace_layer_may_set_the_credit_price(planner_db):
    session, actor, *_ = planner_db
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, actor, {"scope": spend_limits.SELF, "credits_per_1k_tokens": 0.5}
        )
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"] == {"self.credits_per_1k_tokens": "workspace_only"}


def test_a_member_cannot_raise_the_rpm_or_credit_total_above_the_workspace(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.WORKSPACE, "monthly_credits": 100.0, "rpm": 20}
    )
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(session, actor, {"scope": spend_limits.SELF, "rpm": 21})
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"] == {"self.rpm": "above_ceiling"}
    view = settings_service.save_spend_limits(
        session, actor, {"scope": spend_limits.SELF, "rpm": 5, "monthly_credits": 10.0}
    )
    credits = view["limits"]["spend"]["credits"]
    assert credits["rpm"] == 5
    assert credits["monthly_credits"] == 10.0
    assert credits["monthly_layer"] == "self"


def test_zero_and_negative_credit_values_are_refused(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    for field, value in (("monthly_credits", 0), ("rpm", -1), ("credits_per_1k_tokens", 0)):
        with pytest.raises(PlatformError) as refused:
            settings_service.save_spend_limits(
                session, admin, {"scope": spend_limits.WORKSPACE, field: value}
            )
        assert refused.value.details["fields"] == {f"workspace.{field}": "must_be_positive"}


def test_a_member_cannot_set_the_workspace_credit_price(planner_db):
    session, actor, *_ = planner_db
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session,
            actor,
            {"scope": spend_limits.WORKSPACE, "credits_per_1k_tokens": 2.0},
        )
    assert refused.value.code == "forbidden"
