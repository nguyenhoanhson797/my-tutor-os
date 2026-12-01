"""Layered spend caps: self, member default, workspace, operator ceiling (contract 04).

Five layers, each carrying daily and monthly values for USD and tokens:

- ``self`` — the member's own row (the same row a workspace admin edits as a per-member
  override), so a member and their admin write one place.
- ``member_default`` — the workspace policy members inherit when they set nothing of their own.
- ``workspace`` — the whole workspace's caps (the tenant row). It binds the team's aggregate
  spend and, as part of the minimum below, each member too.
- ``ceiling`` — the operator's deployment caps (``PLATFORM_AGENT_DAILY_USD``,
  ``PLATFORM_AGENT_DAILY_TOKENS``). Read-only: no save may set a value above the bound the
  ceiling leaves for its layer, and every turn is held to it.

Resolution per field: the effective cap is the minimum of every layer that is set; a null or
missing value inherits (drops out of the minimum); zero is invalid and refused at save time.
On a tie the outermost layer wins, so the ceiling always wins.

A turn on the member's own or the workspace's key (BYOK) still counts tokens against these caps
but never platform USD, so the USD caps are not checked for a BYOK turn.
"""

from dataclasses import dataclass
from datetime import timedelta
import os
from uuid import UUID

from sqlalchemy import and_, select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, User, utcnow
from mytutoros.platform.jobs.models import Job

from .models import AgentPolicySettings, AgentTask

SELF = "self"
MEMBER = "member"
MEMBER_DEFAULT = "member_default"
WORKSPACE = "workspace"
CEILING = "ceiling"
#: The scope values a PATCH body may name. ``member`` without a ``user_id`` names the
#: workspace's member default (the layer members inherit); with a ``user_id`` it names that
#: one member's own row. ``member_default`` is accepted as the explicit alias for the default.
SCOPES = frozenset({SELF, WORKSPACE, MEMBER_DEFAULT, MEMBER})
#: The storage value for the per-member-override rows (the ``self`` layer).
DB_USER_SCOPE = "user"
DB_TENANT_SCOPE = "tenant"
DB_MEMBER_DEFAULT_SCOPE = "member_default"
DB_GLOBAL_SCOPE = "global"
FIELDS = ("daily_usd", "monthly_usd", "daily_tokens", "monthly_tokens")
TOKEN_FIELDS = ("daily_tokens", "monthly_tokens")
#: The daily task allowance. It rides the same layers but is stored with the run limits and
#: resolved by ``run_limits.daily_task_limit``, so the PATCH carries it beside the four caps.
DAILY_TASKS = "daily_tasks"
DAY_SECONDS = 86400
IN_FLIGHT_STATES = ("queued", "running")
LOAD_SCOPES = (DB_USER_SCOPE, DB_TENANT_SCOPE, DB_MEMBER_DEFAULT_SCOPE)


@dataclass(frozen=True)
class Effective:
    """The resolved caps for one member's turn, and the layer that supplied each."""

    values: dict
    layers: dict


def _env_number(environ, name):
    source = os.environ if environ is None else environ
    try:
        return float((source.get(name) or "").strip())
    except (ValueError, AttributeError, TypeError):
        return 0.0


def ceiling_view(environ=None) -> dict:
    """The operator ceiling as the read shows it. Zero or unset means "no ceiling there"."""
    daily_usd = _env_number(environ, "PLATFORM_AGENT_DAILY_USD")
    daily_tokens = _env_number(environ, "PLATFORM_AGENT_DAILY_TOKENS")
    return {
        "daily_usd": daily_usd if daily_usd > 0 else None,
        "monthly_usd": None,
        "daily_tokens": int(daily_tokens) if daily_tokens > 0 else None,
        "monthly_tokens": None,
        "source": "env",
    }


def row_values(row) -> dict:
    """One row's cap values, with a stored zero or less treated as unset.

    Zero never meant "no cap" in a saved row: the save path refuses it. A zero that got here
    anyway (a hand edit) is dropped, the same way ``run_limits.applied`` drops nonsense.
    """
    values = {}
    for field in FIELDS:
        raw = getattr(row, field, None) if row is not None else None
        if raw is None:
            values[field] = None
            continue
        number = int(raw) if field in TOKEN_FIELDS else float(raw)
        values[field] = number if number > 0 else None
    return values


def load_rows(session, *, tenant_id, user_id):
    """The member's row, the workspace's row and the member-default row, without resolving."""
    rows = session.scalars(
        select(AgentPolicySettings).where(
            AgentPolicySettings.tenant_id == tenant_id,
            AgentPolicySettings.scope.in_(LOAD_SCOPES),
        )
    ).all()
    return {
        SELF: next(
            (
                row
                for row in rows
                if row.scope == DB_USER_SCOPE and str(row.user_id) == str(user_id)
            ),
            None,
        ),
        WORKSPACE: next((row for row in rows if row.scope == DB_TENANT_SCOPE), None),
        MEMBER_DEFAULT: next((row for row in rows if row.scope == DB_MEMBER_DEFAULT_SCOPE), None),
    }


def resolve(rows, *, environ=None) -> Effective:
    """The minimum of every layer that is set, outermost layer winning ties."""
    ceiling = ceiling_view(environ)
    workspace = row_values(rows.get(WORKSPACE))
    default = row_values(rows.get(MEMBER_DEFAULT))
    own = row_values(rows.get(SELF))
    values, layers = {}, {}
    for field in FIELDS:
        # Outermost first, so the strict ``<`` below keeps the outermost layer on a tie.
        candidates = []
        for layer, layer_values in (
            (CEILING, ceiling),
            (WORKSPACE, workspace),
            (MEMBER_DEFAULT, default),
            (SELF, own),
        ):
            if layer_values[field] is not None:
                candidates.append((layer, float(layer_values[field])))
        if not candidates:
            values[field] = None
            layers[field] = None
            continue
        layer, best = candidates[0]
        for name, value in candidates[1:]:
            if value < best:
                layer, best = name, value
        values[field] = int(best) if field in TOKEN_FIELDS else best
        layers[field] = layer
    return Effective(values=values, layers=layers)


def spend_in(rows, *, reserve_tokens):
    """``(cost, tokens)`` over ``(usage, state)`` pairs.

    Tokens count every settled row, BYOK included; cost counts only rows the platform paid for.
    An in-flight row has no usage yet and reserves ``reserve_tokens`` against every token cap.
    """
    cost = 0.0
    tokens = 0
    for usage, state in rows:
        if usage is None and state in IN_FLIGHT_STATES:
            tokens += reserve_tokens
            continue
        tokens += int((usage or {}).get("total_tokens") or 0)
        if str((usage or {}).get("billing") or "").lower() != "byok":
            cost += float((usage or {}).get("total_cost_usd") or 0)
    return cost, tokens


def _month_start(now):
    return now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def _next_month_start(now):
    start = _month_start(now)
    if start.month == 12:
        return start.replace(year=start.year + 1, month=1)
    return start.replace(month=start.month + 1)


def enforce_turn_caps(session, actor, rows, effective, *, max_total_tokens, byok):
    """Refuse a start when the member's or the workspace's spend reaches a resolved cap.

    One query covers both scopes and both windows: the month window is a superset of the
    rolling 24-hour one, so the daily figures are a filter over the same rows. Cost counts
    platform-paid rows only; tokens count BYOK rows too. The refusal names the layer whose cap
    was reached (``self``, ``member_default``, ``workspace`` or ``ceiling``) and when a retry
    can succeed. Callers hold the per-user advisory lock taken at the top of ``start_task``.

    ``rows`` is the ``load_rows`` mapping this member's ``effective`` was resolved from: the
    workspace aggregate is held to the workspace row's own values, which the per-member
    minimum already folds into ``effective`` but does not carry.
    """
    now = utcnow()
    daily_cutoff = now - timedelta(seconds=DAY_SECONDS)
    usage_rows = session.execute(
        select(AgentTask.user_id, AgentTask.usage, AgentTask.created_at, Job.state)
        .outerjoin(Job, Job.id == AgentTask.job_id)
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.created_at >= _month_start(now),
        )
    ).all()
    member_rows = [row for row in usage_rows if str(row.user_id) == str(actor.user_id)]

    def window(rows_in, cutoff):
        return [
            (usage, state)
            for _, usage, created_at, state in rows_in
            if cutoff is None or created_at >= cutoff
        ]

    member_day_cost, member_day_tokens = spend_in(
        window(member_rows, daily_cutoff), reserve_tokens=max_total_tokens
    )
    member_month_cost, member_month_tokens = spend_in(
        window(member_rows, None), reserve_tokens=max_total_tokens
    )
    workspace_day_cost, workspace_day_tokens = spend_in(
        window(usage_rows, daily_cutoff), reserve_tokens=max_total_tokens
    )
    workspace_month_cost, workspace_month_tokens = spend_in(
        window(usage_rows, None), reserve_tokens=max_total_tokens
    )

    def daily_retry(rows_in):
        oldest = min((created_at for _, _, created_at, _ in rows_in), default=None)
        if oldest is None:
            return DAY_SECONDS
        return max(int((oldest + timedelta(seconds=DAY_SECONDS) - now).total_seconds()), 1)

    def monthly_retry():
        return max(int((_next_month_start(now) - now).total_seconds()), 1)

    workspace_values = row_values(rows.get(WORKSPACE))
    # (cap, layer, window, field, spent, retry): USD only when the platform pays for the turn.
    checks = []
    if not byok:
        checks += [
            (
                effective.values["daily_usd"],
                effective.layers["daily_usd"],
                "daily",
                "daily_usd",
                member_day_cost,
                daily_retry(member_rows),
            ),
            (
                effective.values["monthly_usd"],
                effective.layers["monthly_usd"],
                "monthly",
                "monthly_usd",
                member_month_cost,
                monthly_retry(),
            ),
            (
                workspace_values["daily_usd"],
                WORKSPACE,
                "daily",
                "daily_usd",
                workspace_day_cost,
                daily_retry(usage_rows),
            ),
            (
                workspace_values["monthly_usd"],
                WORKSPACE,
                "monthly",
                "monthly_usd",
                workspace_month_cost,
                monthly_retry(),
            ),
        ]
    checks += [
        (
            effective.values["daily_tokens"],
            effective.layers["daily_tokens"],
            "daily",
            "daily_tokens",
            member_day_tokens,
            daily_retry(member_rows),
        ),
        (
            effective.values["monthly_tokens"],
            effective.layers["monthly_tokens"],
            "monthly",
            "monthly_tokens",
            member_month_tokens,
            monthly_retry(),
        ),
        (
            workspace_values["daily_tokens"],
            WORKSPACE,
            "daily",
            "daily_tokens",
            workspace_day_tokens,
            daily_retry(usage_rows),
        ),
        (
            workspace_values["monthly_tokens"],
            WORKSPACE,
            "monthly",
            "monthly_tokens",
            workspace_month_tokens,
            monthly_retry(),
        ),
    ]
    for cap, layer, window_name, field, spent, retry in checks:
        if cap is not None and spent >= cap:
            raise PlatformError(
                "rate_limited",
                f"{'Daily' if window_name == 'daily' else 'Monthly'} assistance limit reached",
                details={
                    "scope": "spend",
                    "layer": layer,
                    "window": window_name,
                    "field": field,
                    "limit": cap,
                    "retry_after_seconds": retry,
                },
            )


def _layer_view(row, source, unset):
    values = row_values(row)
    return {
        **values,
        "source": source if any(values[field] is not None for field in FIELDS) else unset,
    }


def members_view(session, *, tenant_id, limit=500):
    """The workspace's members with their own saved caps, for the admin's member-limits editor.

    A member without their own row shows nulls, which is exactly what "inherit" means. The
    roster is bounded so a very large workspace cannot balloon the settings read; a UI that
    needs beyond the bound paginates members itself and edits one at a time.
    """
    policy = and_(
        AgentPolicySettings.tenant_id == Membership.tenant_id,
        AgentPolicySettings.user_id == User.id,
        AgentPolicySettings.scope == DB_USER_SCOPE,
    )
    rows = session.execute(
        select(User.id, User.display_name, AgentPolicySettings)
        .join(Membership, Membership.user_id == User.id)
        .outerjoin(AgentPolicySettings, policy)
        .where(Membership.tenant_id == tenant_id)
        .order_by(User.display_name)
        .limit(limit)
    ).all()
    return [
        {
            "user_id": str(user_id),
            "name": display_name,
            **(
                {field: row_values(policy_row)[field] for field in FIELDS}
                if policy_row is not None
                else {field: None for field in FIELDS}
            ),
        }
        for user_id, display_name, policy_row in rows
    ]


def view(session, *, tenant_id, user_id, environ=None, include_members=False) -> dict:
    """The ``limits.spend`` block of ``GET /agent/settings``."""
    rows = load_rows(session, tenant_id=tenant_id, user_id=user_id)
    effective = resolve(rows, environ=environ)
    return {
        "self": _layer_view(rows.get(SELF), SELF, "inherit"),
        "workspace": _layer_view(rows.get(WORKSPACE), WORKSPACE, "unset"),
        "member_default": _layer_view(rows.get(MEMBER_DEFAULT), MEMBER_DEFAULT, "unset"),
        "ceiling": ceiling_view(environ),
        "members": members_view(session, tenant_id=tenant_id) if include_members else [],
        "effective": {**effective.values, "layers": effective.layers},
    }


def _bound_for_member(rows, field, *, environ):
    """The largest value a member (or their admin) may save: the layers above them."""
    ceiling = ceiling_view(environ)[field]
    workspace = row_values(rows.get(WORKSPACE))[field]
    default = row_values(rows.get(MEMBER_DEFAULT))[field]
    candidates = [float(value) for value in (workspace, default, ceiling) if value is not None]
    return min(candidates) if candidates else None


def _bound_for_member_default(rows, field, *, environ):
    """The largest member default this workspace may set: the workspace row and the ceiling."""
    ceiling = ceiling_view(environ)[field]
    workspace = row_values(rows.get(WORKSPACE))[field]
    candidates = [float(value) for value in (workspace, ceiling) if value is not None]
    return min(candidates) if candidates else None


def _bound_for_workspace(session, field, *, environ):
    """The largest workspace cap the operator's aggregate ceilings leave room for.

    The deployment's product-wide ceilings (``PLATFORM_AGENT_GLOBAL_*_USD``, minuted with a
    saved global row) are what a workspace cap may never exceed. No aggregate token ceiling
    exists in the environment, so token fields are unbounded.
    """
    if field in TOKEN_FIELDS:
        return None
    env_name = {
        "daily_usd": "PLATFORM_AGENT_GLOBAL_DAILY_USD",
        "monthly_usd": "PLATFORM_AGENT_GLOBAL_MONTHLY_USD",
    }[field]
    bound = _env_number(environ, env_name)
    if bound <= 0:
        return None
    row = session.scalar(
        select(AgentPolicySettings).where(AgentPolicySettings.scope == DB_GLOBAL_SCOPE)
    )
    saved = getattr(row, field, None) if row is not None else None
    candidates = [bound]
    if saved is not None and float(saved) > 0:
        candidates.append(float(saved))
    return min(candidates)


def _clean_value(scope, field, raw, bound):
    """One sent value as it will be stored: ``None`` to inherit, positive and within bound."""
    if raw is None:
        return None
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise PlatformError(
            "validation_error",
            details={"fields": {f"{scope}.{field}": "invalid"}},
        )
    number = int(raw) if field in TOKEN_FIELDS else float(raw)
    if number != raw:
        raise PlatformError(
            "validation_error",
            details={"fields": {f"{scope}.{field}": "invalid"}},
        )
    if number <= 0:
        # Zero reads as "cap everything at zero" and no layer documents it: null inherits.
        raise PlatformError(
            "validation_error",
            details={"fields": {f"{scope}.{field}": "must_be_positive"}},
        )
    if bound is not None and number > bound:
        raise PlatformError(
            "validation_error",
            "This cap is above the ceiling the operator set for this layer",
            details={
                "fields": {f"{scope}.{field}": "above_ceiling"},
                "ceiling": bound,
            },
        )
    return number


def save_spend_limits(session, actor, body, *, environ=None) -> dict:
    """Save one spend-cap layer, partially. Returns the full settings view.

    ``body``: ``scope`` plus ``user_id`` for a per-member save, and any of the four cap fields
    or ``daily_tasks``. A field that is absent is left unchanged; ``null`` inherits (clears the
    stored value). Zero and negative values are refused, and a value above the bound its layer
    leaves is refused with ``above_ceiling`` so the UI can show the ceiling.

    Scopes: ``self`` is the caller's own caps; ``workspace`` is the whole workspace's caps;
    ``member_default`` — or ``member`` without a ``user_id`` — is the policy members inherit;
    ``member`` with a ``user_id`` is that one member's own row. ``daily_tasks`` follows the
    same layers and is stored with the run limits, where ``run_limits.daily_task_limit`` reads
    it.

    Permissions: the workspace and member-default layers, and any member's row, need a
    workspace admin (a platform admin is one everywhere). A member edits only their own row.
    """
    from . import run_limits
    from .settings_service import _actor, _audit, is_workspace_admin

    actor = _actor(actor)
    scope = str(body.get("scope") or "").strip()
    if scope not in SCOPES:
        raise PlatformError(
            "validation_error",
            details={"fields": {"scope": "invalid"}},
        )
    sent = [field for field in FIELDS if field in body]
    has_daily_tasks = DAILY_TASKS in body
    admin = is_workspace_admin(actor)

    # Which layer the write lands on: the workspace row, the member-default row, or one
    # member's own row (``layer`` doubles as the audit scope name).
    if scope in (WORKSPACE, MEMBER_DEFAULT):
        if not admin:
            raise PlatformError(
                "forbidden",
                "Only a workspace admin can change the workspace spend caps",
            )
        layer, target_user_id = scope, None
    elif scope == MEMBER:
        if not admin:
            raise PlatformError(
                "forbidden",
                "Only a workspace admin can change a member's spend caps",
            )
        sent_user_id = body.get("user_id")
        if not sent_user_id:
            # ``member`` without a user_id is the workspace's member default: the caps a
            # member inherits when they set nothing of their own. The explicit
            # ``member_default`` scope is the same layer.
            layer, target_user_id = MEMBER_DEFAULT, None
        else:
            try:
                target_user_id = UUID(str(sent_user_id))
            except ValueError:
                raise PlatformError(
                    "validation_error",
                    details={"fields": {"user_id": "invalid"}},
                ) from None
            membership = session.scalar(
                select(Membership).where(
                    Membership.tenant_id == actor.tenant_id,
                    Membership.user_id == target_user_id,
                )
            )
            if membership is None:
                # Not "not a member": the id may belong to another workspace entirely, so the
                # answer must not confirm whether that user exists (cross-tenant rule).
                raise PlatformError("not_found", "No such member in this workspace")
            layer, target_user_id = SELF, target_user_id
    else:  # SELF
        sent_user_id = body.get("user_id")
        if sent_user_id and str(sent_user_id) != str(actor.user_id):
            raise PlatformError(
                "validation_error",
                details={"fields": {"user_id": "not_self"}},
            )
        layer, target_user_id = SELF, actor.user_id

    if not sent and not has_daily_tasks:
        raise PlatformError(
            "validation_error",
            details={"fields": {"fields": "required"}},
        )

    rows = load_rows(session, tenant_id=actor.tenant_id, user_id=target_user_id)
    if layer == WORKSPACE:
        bound_for = lambda field: _bound_for_workspace(  # noqa: E731
            session, field, environ=environ
        )
        row = _workspace_row(session, actor)
    elif layer == MEMBER_DEFAULT:
        bound_for = lambda field: _bound_for_member_default(  # noqa: E731
            rows, field, environ=environ
        )
        row = _member_default_row(session, actor.tenant_id)
    else:
        bound_for = lambda field: _bound_for_member(rows, field, environ=environ)  # noqa: E731
        row = _user_row(session, actor.tenant_id, target_user_id)

    changed = []
    for field in sent:
        bound = bound_for(field)
        value = _clean_value(scope, field, body[field], bound)
        if getattr(row, field) != value:
            setattr(row, field, value)
            changed.append(f"limits.spend.{layer}.{field}")
    if has_daily_tasks:
        # The daily task allowance rides the same layer and is stored with the run limits,
        # where ``run_limits.daily_task_limit`` resolves it (member default between the
        # workspace row and a member's own override).
        try:
            value = run_limits.parse(
                DAILY_TASKS, body[DAILY_TASKS], rails=run_limits.default_rails(environ=environ)
            )
        except ValueError as error:
            raise PlatformError(
                "validation_error",
                details={"fields": {f"{layer}.{DAILY_TASKS}": str(error)}},
            ) from None
        merged = dict(row.limits or {})
        if value is None:
            if DAILY_TASKS in merged:
                merged.pop(DAILY_TASKS)
                changed.append(f"limits.spend.{layer}.{DAILY_TASKS}")
        elif merged.get(DAILY_TASKS) != value:
            merged[DAILY_TASKS] = value
            changed.append(f"limits.spend.{layer}.{DAILY_TASKS}")
        if changed:
            row.limits = merged
    if changed:
        row.updated_by = actor.user_id
        row.updated_at = utcnow()
        _audit(
            session,
            actor,
            action="limits_saved",
            scope=DB_USER_SCOPE if layer == SELF else DB_TENANT_SCOPE,
            changed=changed,
        )
    session.flush()

    from .settings_service import settings_view

    return settings_view(session, actor, environ=environ)


def _workspace_row(session, actor):
    from .settings_service import _policy_row

    return _policy_row(session, scope=DB_TENANT_SCOPE, tenant_id=actor.tenant_id, user_id=None)


def _member_default_row(session, tenant_id):
    row = session.scalar(
        select(AgentPolicySettings).where(
            AgentPolicySettings.tenant_id == tenant_id,
            AgentPolicySettings.scope == DB_MEMBER_DEFAULT_SCOPE,
        )
    )
    if row is None:
        row = AgentPolicySettings(
            scope=DB_MEMBER_DEFAULT_SCOPE,
            tenant_id=tenant_id,
            user_id=None,
        )
        session.add(row)
        session.flush()
    return row


def _user_row(session, tenant_id, user_id):
    from .settings_service import _policy_row

    return _policy_row(session, scope=DB_USER_SCOPE, tenant_id=tenant_id, user_id=user_id)
