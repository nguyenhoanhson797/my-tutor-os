"""Spend and token usage for the settings screen (contract 04, ``GET /agent/usage``).

Usage is read from the tasks the caller already owns: every finished agent turn stores its token
count and USD cost on ``platform_agent_tasks.usage``. The day and month windows are UTC, matching
the caps the enforcement path uses; ``tz`` only changes the label the screen prints.

A BYOK turn is metered like any other (``billing = "byok"``) but is reported separately because it
is exempt from the platform USD ceilings.
"""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select

from mytutoros.platform.errors import PlatformError

from . import settings_service
from .models import AgentTask

PLATFORM = "platform"
BYOK = "byok"


def _start_of_day(now):
    return now.astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)


def _start_of_month(now):
    day = _start_of_day(now)
    return day.replace(day=1)


def window_starts(now=None):
    now = now or datetime.now(UTC)
    return _start_of_day(now), _start_of_month(now)


def validate_timezone(name):
    """Return the name the caller asked for, or refuse with a field error. Never guesses."""
    cleaned = str(name or "UTC").strip() or "UTC"
    try:
        ZoneInfo(cleaned)
    except (ZoneInfoNotFoundError, ValueError):
        raise PlatformError(
            "validation_error",
            "Unknown timezone",
            details={"fields": {"tz": "unknown"}},
        ) from None
    return cleaned


def usage_rows(session, actor, since, *, limit=20000):
    return session.scalars(
        select(AgentTask)
        .where(
            AgentTask.tenant_id == actor.tenant_id,
            AgentTask.user_id == actor.user_id,
            AgentTask.created_at >= since,
            AgentTask.usage.is_not(None),
        )
        .order_by(AgentTask.created_at)
        .limit(limit)
    ).all()


def summarise(rows):
    totals = {"usd": 0.0, "tokens": 0, "turns": 0}
    by_billing = {PLATFORM: 0.0, BYOK: 0.0}
    for row in rows:
        usage = row.usage or {}
        cost = float(usage.get("total_cost_usd") or 0.0)
        tokens = int(usage.get("total_tokens") or 0)
        billing = BYOK if str(usage.get("billing") or PLATFORM).lower() == BYOK else PLATFORM
        totals["usd"] += cost
        totals["tokens"] += tokens
        totals["turns"] += 1
        by_billing[billing] += cost
    totals["usd"] = round(totals["usd"], 6)
    by_billing = {name: round(value, 6) for name, value in by_billing.items()}
    return totals, by_billing


def usage_view(session, actor, *, tz=None, now=None, settings=None, environ=None):
    label = validate_timezone(tz)
    now = now or datetime.now(UTC)
    day_start, month_start = window_starts(now)
    month_rows = usage_rows(session, actor, month_start)
    day_rows = [row for row in month_rows if row.created_at.astimezone(UTC) >= day_start]
    today, _ = summarise(day_rows)
    month, by_billing = summarise(month_rows)
    limits = settings_service.limits_view(
        session,
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        settings=settings,
        environ=environ,
    )
    return {
        "timezone": label,
        "today": today,
        "month": month,
        "caps": {
            "user_daily_usd": limits["user"]["daily_usd"],
            "tenant_daily_usd": limits["tenant"]["daily_usd"],
            "global_daily_usd": limits["global"]["daily_usd"],
            "global_monthly_usd": limits["global"]["monthly_usd"],
        },
        "by_billing": by_billing,
    }
