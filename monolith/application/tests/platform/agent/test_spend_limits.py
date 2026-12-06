"""Layered spend caps: resolution, save rules, permissions and turn enforcement.

Resolution is pure and runs without a database. Saves and enforcement run against the real
PostgreSQL schema (``planner_db``) the way the routes and ``start_task`` use them, so the
unique member-default index and the check constraints are exercised, not just the Python.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import select, update

from mytutoros.platform.agent import (
    run_limits,
    settings_service,
    spend_limits,
    tasks,
)
from mytutoros.platform.agent.gateway import SDKGateway
from mytutoros.platform.agent.models import AgentPolicySettings, AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.router import register
from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, User
from mytutoros.platform.identity.service import OPERATOR_PERMISSIONS

PRICES = {"PLATFORM_LLM_PRICE_IN_PER_MTOK": "2.0", "PLATFORM_LLM_PRICE_OUT_PER_MTOK": "8.0"}
READY_SELECTION = {"profile_id": "offline-test", "model_id": "offline-test"}


async def _healthy_probe():
    return True


def _gateway():
    return SDKGateway(
        AgentPolicy(enabled=True),
        complete=lambda: None,
        model_selection=READY_SELECTION,
        turn_host_factory=lambda registry, store: pytest.fail("No turn host in spend tests"),
        probe=_healthy_probe,
        spawn=lambda refresh: refresh(),
    )


def _setup_tutor(db):
    session, actor, _, enrollment, lesson, *_ = db
    AgentTask.__table__.create(session.connection())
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


def _row(scope, tenant_id, user_id=None, **caps):
    return AgentPolicySettings(scope=scope, tenant_id=tenant_id, user_id=user_id, **caps)


def _caps(*, daily_usd=None, monthly_usd=None, daily_tokens=None, monthly_tokens=None):
    return SimpleNamespace(
        daily_usd=daily_usd,
        monthly_usd=monthly_usd,
        daily_tokens=daily_tokens,
        monthly_tokens=monthly_tokens,
    )


# --- resolution matrix -----------------------------------------------------------------------


def test_only_the_ceiling_applies_when_no_rows_are_saved():
    effective = spend_limits.resolve(
        {
            scope: None
            for scope in (spend_limits.SELF, spend_limits.WORKSPACE, spend_limits.MEMBER_DEFAULT)
        },
        environ={"PLATFORM_AGENT_DAILY_USD": "1.00", "PLATFORM_AGENT_DAILY_TOKENS": "400000"},
    )
    assert effective.values["daily_usd"] == 1.0
    assert effective.layers["daily_usd"] == "ceiling"
    assert effective.values["daily_tokens"] == 400000
    assert effective.layers["daily_tokens"] == "ceiling"
    assert effective.values["monthly_usd"] is None and effective.layers["monthly_usd"] is None
    assert effective.values["monthly_tokens"] is None


def test_the_minimum_of_the_set_layers_wins():
    rows = {
        spend_limits.SELF: _caps(daily_usd=10.0),
        spend_limits.WORKSPACE: _caps(daily_usd=5.0),
        spend_limits.MEMBER_DEFAULT: _caps(daily_usd=8.0),
    }
    effective = spend_limits.resolve(rows, environ={"PLATFORM_AGENT_DAILY_USD": "1.00"})
    assert effective.values["daily_usd"] == 1.0  # the ceiling is one of the layers
    assert effective.layers["daily_usd"] == "ceiling"


def test_a_layer_below_the_ceiling_wins_and_names_itself():
    rows = {
        spend_limits.SELF: _caps(daily_usd=10.0),
        spend_limits.WORKSPACE: _caps(daily_usd=50.0),
        spend_limits.MEMBER_DEFAULT: None,
    }
    effective = spend_limits.resolve(rows, environ={"PLATFORM_AGENT_DAILY_USD": "100.00"})
    assert effective.values["daily_usd"] == 10.0
    assert effective.layers["daily_usd"] == "self"


def test_null_inherits_the_layer_above():
    rows = {
        spend_limits.SELF: _caps(daily_usd=None),
        spend_limits.WORKSPACE: None,
        spend_limits.MEMBER_DEFAULT: _caps(daily_usd=3.0),
    }
    effective = spend_limits.resolve(rows, environ={"PLATFORM_AGENT_DAILY_USD": "100.00"})
    assert effective.values["daily_usd"] == 3.0
    assert effective.layers["daily_usd"] == "member_default"


def test_a_stored_zero_is_dropped_not_capped_at_zero():
    rows = {
        spend_limits.SELF: _caps(daily_usd=0, monthly_tokens=0),
        spend_limits.WORKSPACE: None,
        spend_limits.MEMBER_DEFAULT: None,
    }
    effective = spend_limits.resolve(rows, environ={})
    assert effective.values["daily_usd"] is None
    assert effective.values["monthly_tokens"] is None


def test_the_ceiling_wins_a_tie():
    rows = {
        spend_limits.SELF: _caps(daily_usd=1.0),
        spend_limits.WORKSPACE: None,
        spend_limits.MEMBER_DEFAULT: None,
    }
    effective = spend_limits.resolve(rows, environ={"PLATFORM_AGENT_DAILY_USD": "1.00"})
    assert effective.values["daily_usd"] == 1.0
    assert effective.layers["daily_usd"] == "ceiling"


def test_monthly_token_layers_resolve_like_the_rest():
    rows = {
        spend_limits.SELF: None,
        spend_limits.WORKSPACE: _caps(monthly_tokens=1_000_000),
        spend_limits.MEMBER_DEFAULT: _caps(monthly_tokens=500_000),
    }
    effective = spend_limits.resolve(rows, environ={})
    assert effective.values["monthly_tokens"] == 500000
    assert effective.layers["monthly_tokens"] == "member_default"


# --- saves: validation, bounds, permissions --------------------------------------------------


def _admin(actor, role="admin", permissions=frozenset()):
    return ActorContext(actor.user_id, actor.tenant_id, uuid4(), frozenset({role}), permissions)


def _add_member(session, tenant_id, name):
    user = User(email=f"{uuid4()}@test.invalid", display_name=name, password_hash="not-a-real-hash")
    session.add(user)
    session.flush()
    session.add(Membership(user_id=user.id, tenant_id=tenant_id, role="learner"))
    session.flush()
    return user


def test_a_member_cannot_save_the_workspace_or_member_default_layer(planner_db):
    session, actor, *_ = planner_db
    for body in (
        {"scope": spend_limits.WORKSPACE, "daily_usd": 5.0},
        {"scope": spend_limits.MEMBER_DEFAULT, "daily_usd": 5.0},
        {"scope": spend_limits.MEMBER, "daily_usd": 5.0},
    ):
        with pytest.raises(PlatformError) as refused:
            settings_service.save_spend_limits(session, actor, body)
        assert refused.value.code == "forbidden"


def test_a_member_cannot_set_another_members_caps(planner_db):
    session, actor, outsider, *_ = planner_db
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, actor, {"scope": spend_limits.MEMBER, "user_id": str(outsider.user_id)}
        )
    assert refused.value.code == "forbidden"


def test_a_member_saves_their_own_caps(planner_db):
    session, actor, *_ = planner_db
    session.add(_row("tenant", actor.tenant_id, daily_usd=20.0))  # the bound above them
    body = {"scope": spend_limits.SELF, "daily_usd": 0.25, "monthly_tokens": 900000}
    view = settings_service.save_spend_limits(session, actor, body)
    assert view["limits"]["spend"]["self"]["daily_usd"] == 0.25
    assert view["limits"]["spend"]["effective"]["daily_usd"] == 0.25
    assert view["limits"]["spend"]["effective"]["layers"]["daily_usd"] == "self"


def test_self_cannot_name_another_user(planner_db):
    session, actor, outsider, *_ = planner_db
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, actor, {"scope": spend_limits.SELF, "user_id": str(outsider.user_id)}
        )
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"] == {"user_id": "not_self"}


def test_the_workspace_admin_sets_the_workspace_and_member_default_layers(planner_db, monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "10.00")
    session, actor, *_ = planner_db
    admin = _admin(actor)
    settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.WORKSPACE, "daily_usd": 5.0}
    )
    # ``member`` without a user_id is the workspace's member default: the caps members inherit.
    view = settings_service.save_spend_limits(
        session,
        admin,
        {"scope": spend_limits.MEMBER, "daily_usd": 2.0, "daily_tokens": 300000},
    )
    assert view["limits"]["spend"]["workspace"]["daily_usd"] == 5.0
    assert view["limits"]["spend"]["member_default"]["daily_usd"] == 2.0
    # The member inherits the member default: the minimum of the layers above them.
    assert view["limits"]["spend"]["effective"]["daily_usd"] == 2.0
    assert view["limits"]["spend"]["effective"]["layers"]["daily_usd"] == "member_default"


def test_member_default_is_an_explicit_alias_for_member_without_a_user_id(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.MEMBER, "monthly_usd": 3.0}
    )
    view = settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.MEMBER_DEFAULT, "monthly_tokens": 800000}
    )
    assert view["limits"]["spend"]["member_default"]["monthly_usd"] == 3.0
    assert view["limits"]["spend"]["member_default"]["monthly_tokens"] == 800000


def test_the_workspace_admin_sets_one_members_caps(planner_db):
    session, actor, *_ = planner_db
    member = _add_member(session, actor.tenant_id, "Teammate")
    admin = _admin(actor)
    view = settings_service.save_spend_limits(
        session,
        admin,
        {"scope": spend_limits.MEMBER, "user_id": str(member.id), "daily_usd": 0.10},
    )
    named = next(m for m in view["limits"]["spend"]["members"] if m["user_id"] == str(member.id))
    assert named["daily_usd"] == 0.10
    assert named["name"] == "Teammate"


def test_a_cross_tenant_member_save_answers_not_found(planner_db):
    session, actor, outsider, *_ = planner_db
    admin = _admin(actor)
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session,
            admin,
            {"scope": spend_limits.MEMBER, "user_id": str(outsider.user_id), "daily_usd": 1.0},
        )
    assert refused.value.code == "not_found"


def test_the_platform_admin_is_a_workspace_admin_everywhere(planner_db):
    session, actor, *_ = planner_db
    operator = ActorContext(
        actor.user_id, actor.tenant_id, uuid4(), frozenset(), OPERATOR_PERMISSIONS
    )
    view = settings_service.save_spend_limits(
        session, operator, {"scope": spend_limits.WORKSPACE, "daily_usd": 5.0}
    )
    assert view["limits"]["spend"]["workspace"]["daily_usd"] == 5.0


def test_the_local_owner_can_edit_every_cap_layer(planner_db, monkeypatch):
    """The desktop's local owner (membership role owner) owns the workspace setup."""
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_DAILY_USD", "50.00")
    session, actor, *_ = planner_db
    owner = ActorContext(actor.user_id, actor.tenant_id, uuid4(), frozenset({"owner"}))
    permissions = settings_service.permissions_for(owner)
    assert permissions["can_edit_settings"] is True
    assert permissions["can_edit_workspace_caps"] is True
    assert permissions["can_edit_member_caps"] is True
    assert permissions["can_edit_own_caps"] is True
    settings_service.save_spend_limits(
        session, owner, {"scope": spend_limits.WORKSPACE, "daily_usd": 25.0}
    )
    member = _add_member(session, actor.tenant_id, "Teammate")
    settings_service.save_spend_limits(
        session,
        owner,
        {"scope": spend_limits.MEMBER, "user_id": str(member.id), "daily_usd": 1.0},
    )


@pytest.mark.parametrize("field", ["daily_usd", "monthly_usd", "daily_tokens", "monthly_tokens"])
def test_zero_is_refused_on_every_field(planner_db, field):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, admin, {"scope": spend_limits.WORKSPACE, field: 0}
        )
    assert refused.value.code == "validation_error"
    assert refused.value.details["fields"] == {f"workspace.{field}": "must_be_positive"}


def test_negative_values_are_refused(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, admin, {"scope": spend_limits.SELF, "daily_tokens": -5}
        )
    assert refused.value.details["fields"] == {"self.daily_tokens": "must_be_positive"}


def test_a_workspace_cap_above_the_operator_ceiling_is_refused(planner_db, monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_DAILY_USD", "2.00")
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_MONTHLY_USD", "10.00")
    session, actor, *_ = planner_db
    admin = _admin(actor)
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, admin, {"scope": spend_limits.WORKSPACE, "daily_usd": 3.0}
        )
    assert refused.value.details["fields"] == {"workspace.daily_usd": "above_ceiling"}
    assert refused.value.details["ceiling"] == 2.0
    # At the ceiling is allowed.
    view = settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.WORKSPACE, "daily_usd": 2.0}
    )
    assert view["limits"]["spend"]["workspace"]["daily_usd"] == 2.0


def test_a_saved_global_row_tightens_the_workspace_bound(planner_db, monkeypatch):
    monkeypatch.setenv("PLATFORM_AGENT_GLOBAL_DAILY_USD", "50.00")
    session, actor, *_ = planner_db
    session.add(_row("global", None, daily_usd=1.0))
    admin = _admin(actor)
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, admin, {"scope": spend_limits.WORKSPACE, "daily_usd": 2.0}
        )
    assert refused.value.details["ceiling"] == 1.0


def test_a_member_save_above_the_workspace_layer_is_refused(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.WORKSPACE, "daily_usd": 5.0}
    )
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, admin, {"scope": spend_limits.SELF, "daily_usd": 6.0}
        )
    assert refused.value.details["fields"] == {"self.daily_usd": "above_ceiling"}
    # At the bound is allowed.
    settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.SELF, "daily_usd": 5.0}
    )


def test_the_member_default_layer_covers_the_daily_task_allowance(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.MEMBER, "daily_tasks": 50}
    )
    # The allowance is enforced from the member-default row (run_limits.load_rows feeds the start
    # gate). The settings read does not yet show this layer: a product bug, named in the PR.
    enforced, source = run_limits.daily_task_limit(
        run_limits.load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id),
        byok=False,
    )
    assert enforced == 50
    assert source == "member_default"
    # A member's own daily_tasks rides their own row.
    own = settings_service.save_spend_limits(
        session, actor, {"scope": spend_limits.SELF, "daily_tasks": 5}
    )
    assert own["limits"]["run"]["daily_tasks"]["user"] == 5
    # The workspace row carries the workspace's allowance.
    workspace = settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.WORKSPACE, "daily_tasks": 120}
    )
    assert workspace["limits"]["run"]["daily_tasks"]["tenant"] == 120


def test_daily_tasks_refuse_zero_and_values_above_the_rail(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, admin, {"scope": spend_limits.MEMBER, "daily_tasks": 0}
        )
    assert refused.value.details["fields"] == {"member_default.daily_tasks": "must_be_positive"}
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(
            session, admin, {"scope": spend_limits.WORKSPACE, "daily_tasks": 5000}
        )
    assert refused.value.details["fields"] == {"workspace.daily_tasks": "above_ceiling"}


def test_null_clears_a_saved_cap(planner_db):
    session, actor, *_ = planner_db
    admin = _admin(actor)
    settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.WORKSPACE, "daily_usd": 5.0}
    )
    view = settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.WORKSPACE, "daily_usd": None}
    )
    assert view["limits"]["spend"]["workspace"]["daily_usd"] is None
    assert view["limits"]["spend"]["workspace"]["source"] == "unset"


def test_an_unknown_scope_is_a_field_error(planner_db):
    session, actor, *_ = planner_db
    with pytest.raises(PlatformError) as refused:
        settings_service.save_spend_limits(session, actor, {"scope": "workspace_of_one"})
    assert refused.value.details["fields"] == {"scope": "invalid"}


def test_a_member_save_without_a_user_id_is_the_member_default(planner_db):
    """The admin shape Pixel's editor uses: ``member`` with no user_id edits the default."""
    session, actor, *_ = planner_db
    admin = _admin(actor)
    view = settings_service.save_spend_limits(
        session, admin, {"scope": spend_limits.MEMBER, "daily_usd": 1.5}
    )
    assert view["limits"]["spend"]["member_default"]["daily_usd"] == 1.5


def test_the_members_roster_is_admin_only_and_tenant_only(planner_db):
    session, actor, outsider, *_ = planner_db
    member = _add_member(session, actor.tenant_id, "Teammate")
    as_member = settings_service.settings_view(session, actor)
    assert as_member["limits"]["spend"]["members"] == []
    admin = _admin(actor)
    as_admin = settings_service.settings_view(session, admin)
    names = [m["user_id"] for m in as_admin["limits"]["spend"]["members"]]
    assert str(member.id) in names
    assert str(outsider.user_id) not in names


# --- enforcement: the caps stop a turn and name the layer ------------------------------------


def test_the_workspace_cap_stops_a_turn_and_names_the_layer(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    session.add(_row("tenant", actor.tenant_id, daily_usd=0.50))
    session.flush()
    _start(session, actor, enrollment, lesson, "first")
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.60, "total_tokens": 1000}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.code == "rate_limited"
    assert refused.value.details["scope"] == "spend"
    assert refused.value.details["layer"] == "workspace"
    assert refused.value.details["window"] == "daily"
    assert refused.value.details["field"] == "daily_usd"
    assert 0 < refused.value.details["retry_after_seconds"] <= 86400


def test_the_member_default_cap_stops_a_turn_and_names_the_layer(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    session.add(_row("member_default", actor.tenant_id, daily_tokens=2000))
    session.flush()
    _start(session, actor, enrollment, lesson, "first")
    session.execute(
        update(AgentTask).values(usage={"total_cost_usd": 0.01, "total_tokens": 100000})
    )
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.details["layer"] == "member_default"
    assert refused.value.details["field"] == "daily_tokens"


def test_the_members_own_cap_wins_and_names_self(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    session.add(_row("user", actor.tenant_id, actor.user_id, daily_usd=0.10))
    session.flush()
    _start(session, actor, enrollment, lesson, "first")
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.15, "total_tokens": 100}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.details["layer"] == "self"
    assert refused.value.details["field"] == "daily_usd"


def test_the_ceiling_stops_a_turn_when_nothing_is_saved(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.50")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start(session, actor, enrollment, lesson, "first")
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.60, "total_tokens": 1000}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.details["layer"] == "ceiling"


def test_a_monthly_usd_cap_stops_a_turn(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "1.00")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    session.add(_row("tenant", actor.tenant_id, monthly_usd=0.50))
    session.flush()
    _start(session, actor, enrollment, lesson, "first")
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.60, "total_tokens": 100}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.details["layer"] == "workspace"
    assert refused.value.details["window"] == "monthly"
    assert refused.value.details["field"] == "monthly_usd"


def test_a_byok_turn_counts_tokens_but_never_platform_usd(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_USD", "0.50")
    monkeypatch.setenv("PLATFORM_AGENT_DAILY_TOKENS", "300000")
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    _start(session, actor, enrollment, lesson, "first")
    limits = run_limits.defaults_for("tutor")

    session.execute(
        update(AgentTask).values(
            usage={"billing": "byok", "total_cost_usd": 999.0, "total_tokens": 100}
        )
    )
    # A BYOK turn blew far past the USD ceiling: no refusal, because it is not platform money.
    spend_rows = spend_limits.load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    tasks._enforce_spend_caps(session, actor, spend_rows, limits, byok=True)

    # The same turn's tokens count against the token ceiling.
    session.execute(
        update(AgentTask).values(
            usage={"billing": "byok", "total_cost_usd": 999.0, "total_tokens": 400000}
        )
    )
    spend_rows = spend_limits.load_rows(session, tenant_id=actor.tenant_id, user_id=actor.user_id)
    with pytest.raises(PlatformError) as refused:
        tasks._enforce_spend_caps(session, actor, spend_rows, limits, byok=True)
    assert refused.value.details["layer"] == "ceiling"
    assert refused.value.details["field"] == "daily_tokens"


def test_a_saved_global_row_is_applied_to_turns(planner_db, monkeypatch):
    for name, value in PRICES.items():
        monkeypatch.setenv(name, value)
    session, actor, enrollment, lesson = _setup_tutor(planner_db)
    session.add(_row("global", None, daily_usd=0.10))
    session.flush()
    _start(session, actor, enrollment, lesson, "first")
    session.execute(update(AgentTask).values(usage={"total_cost_usd": 0.12, "total_tokens": 10}))
    with pytest.raises(PlatformError) as refused:
        _start(session, actor, enrollment, lesson, "second")
    assert refused.value.details["scope"] == "global_daily"
    assert refused.value.details["layer"] == "ceiling"
