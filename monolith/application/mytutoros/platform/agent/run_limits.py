"""Every limit one agent run works under: defaults, rails, layers, and the resolved object.

One table (``SPECS``) holds the default and the danger rail for each number, so a cap is changed
in one place. A number is either *billable* - it can raise what a provider charges, so a member's
own value applies only while their own key pays - or a local limit (an input size, a count), which
is theirs to set either way.

The layers are the ones the model settings use: the member's row, then the workspace (tenant) row
of ``platform_agent_policy_settings``, then the default for the task's kind. A stored value above
its rail is clamped on read instead of stopping a run; the settings service refuses to save one.

``Limits`` is dict-backed because the table is long: ``limits.max_output_tokens`` reads the field,
``limits.values`` is everything, and ``limits.budget()`` is what the tool loop spends.
"""

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select

from .models import AgentPolicySettings

BUILD = "build"
CHAT = "chat"
KINDS = (BUILD, CHAT)

TENANT = "tenant"
USER = "user"
DEFAULT = "default"


@dataclass(frozen=True)
class Spec:
    """One configurable number: its default, its rail, and whether a provider bills for it."""

    default: int | float
    ceiling: int | float
    #: The default for a build task when it differs from a chat task.
    build: int | float | None = None
    #: A provider charges for this number, so a member's own value applies only on a BYOK run.
    billable: bool = False
    #: A whole number (tokens, calls, seconds, counts) or a fraction (USD, call timeouts).
    integer: bool = True


#: The one table. Raises are safety rails, not defaults: nobody may save above one.
SPECS: dict[str, Spec] = {
    # --- one run's budget, read by the tool loop ---
    "max_output_tokens": Spec(5000, 32000, build=16000, billable=True),
    "max_tool_calls": Spec(40, 100, billable=True),
    "seconds": Spec(180, 600, build=300, billable=True),
    "max_total_tokens": Spec(60000, 200000, build=120000, billable=True),
    # A build turn can return 16000 output tokens, which costs more than a chat cap allows.
    "max_cost_usd": Spec(0.10, 10.0, build=1.00, billable=True, integer=False),
    # --- the legacy, tool-free turn host ---
    "task_timeout_seconds": Spec(40, 600, billable=True),
    "max_input_chars": Spec(24000, 400000),
    # --- what a caller may paste, and how much context is sent ---
    "prompt_max_chars": Spec(4000, 32000, build=16000),
    "message_max_chars": Spec(8000, 32000, build=16000),
    "context_max_chars": Spec(12000, 200000),
    "context_max_total_chars": Spec(24000, 400000),
    "home_context_max_chars": Spec(11000, 200000),
    # --- the LangGraph history renderer ---
    "history_max_messages": Spec(8, 50),
    "history_max_message_chars": Spec(4000, 32000),
    # --- a completion built outside the tool loop (quiz, LangGraph, titles) ---
    "completion_max_tokens": Spec(8192, 32000, billable=True),
    "completion_timeout_seconds": Spec(120, 600, billable=True, integer=False),
    # --- counts a tool may produce in one turn ---
    "max_quiz_blocks": Spec(10, 50),
    "max_remembered": Spec(3, 20),
    # --- one course build (course_build): every lesson is its own run, and the build as a whole
    # has a total. Concurrency is local (it spends no more than the per-lesson and total caps).
    # Measured on the owner's 15-lesson build (515k tokens): the old 30k per-lesson cap was reached
    # by every lesson after 4-14 tool calls and 42-151 s, before its critic had run. Most of each
    # call was fixed overhead (the planning tool's schema, about 1,100 tokens, on every call), which
    # the build no longer sends. Estimated per lesson after that: about 70k without a critic
    # revision, more with one; 100k leaves headroom there. Confirm on the next real build: the
    # revision path is the one to watch. The total stays at 1.5M: it reserves against the daily and
    # global caps at admission (tasks._admit), so raising it is a separate decision.
    "build_lesson_concurrency": Spec(3, 8),
    "build_lesson_max_tokens": Spec(100000, 200000, billable=True),
    "build_lesson_max_tool_calls": Spec(60, 120, billable=True),
    "build_lesson_seconds": Spec(600, 900, billable=True),
    "build_total_tokens": Spec(1500000, 5000000, billable=True),
}

#: Safety rails that are not settings at all, kept here so a reader can see them in one place
#: with the rest. They bound work inside one call or one stream, not what a member may configure:
#: at most 15 tool calls in parallel, a stream that lives at most 10 minutes, at most 200 pending
#: events, a 1 MB model body, a 4000-character key, the API field lengths (pydantic), and the
#: 32000-character JSON guard on a non-write answer.
#: ``MAX_PARALLEL_TOOL_CALLS=15``, ``STREAM_MAX_SECONDS=600``, ``MAX_PENDING_EVENTS=200``.

#: Which kind a task type belongs to. A type no row names is a chat turn: the conservative read.
KIND_BY_TASK_TYPE: dict[str, str] = {
    "builder_chat": BUILD,
    "assist_block": BUILD,
    "assist_quiz": BUILD,
    "assist_explain": CHAT,
    "learner_chat": CHAT,
    "recommend": CHAT,
    "home_chat": CHAT,
    "course_build": BUILD,
}

#: The daily task cap. It is not per run, so it is not in ``SPECS``; it is resolved by the same
#: layers and has its own rail.
DAILY_TASKS = "daily_tasks"
DAILY_TASKS_DEFAULT = 20
DAILY_TASKS_CEILING = 200


@dataclass(frozen=True)
class Limits:
    """One run's resolved numbers, the layer that set each one, and the kind they came from."""

    values: dict[str, int | float] = field(default_factory=dict)
    sources: dict[str, str] = field(default_factory=dict)
    kind: str = CHAT
    source: str = DEFAULT

    def __getattr__(self, name: str):
        try:
            return self.values[name]
        except KeyError:
            raise AttributeError(name) from None

    def as_budget(self):
        """The tool loop's ``Budget``. Imported here so the loop can import this module."""
        from mytutoros.platform.agent.loop import Budget

        return Budget(
            tool_calls=int(self.max_tool_calls),
            seconds=float(self.seconds),
            tokens=int(self.max_total_tokens),
        )

    def as_policy(self):
        """The legacy host's ``AgentPolicy``, carrying this run's numbers."""
        from mytutoros.platform.agent.policy import AgentPolicy

        return AgentPolicy(
            enabled=True,
            timeout_seconds=float(self.task_timeout_seconds),
            max_output_tokens=int(self.max_output_tokens),
            max_input_chars=int(self.max_input_chars),
            max_total_tokens=int(self.max_total_tokens),
            max_cost_usd=float(self.max_cost_usd),
            max_remembered=int(self.max_remembered),
        )

    def as_view(self) -> dict[str, Any]:
        return {
            "values": dict(self.values),
            "sources": {name: self.sources.get(name, DEFAULT) for name in self.values},
        }


def kind_for(task_type: str) -> str:
    return KIND_BY_TASK_TYPE.get(str(task_type or ""), CHAT)


def _default(field_name: str, kind: str) -> int | float:
    spec = SPECS[field_name]
    if kind == BUILD and spec.build is not None:
        return spec.build
    return spec.default


#: The defaults per kind, for callers that want the table rather than one task type.
DEFAULTS: dict[str, Limits] = {
    kind: Limits(
        {name: _default(name, kind) for name in SPECS},
        {name: DEFAULT for name in SPECS},
        kind=kind,
    )
    for kind in KINDS
}


def defaults_for(task_type: str) -> Limits:
    """The built-in limits for one task type, with no saved row involved."""
    return DEFAULTS[kind_for(task_type)]


def parse(name: str, value: Any) -> int | float | None:
    """A value a caller sent, checked against its rail. ``None`` clears the override.

    Raises ``ValueError`` with a stable reason (``invalid``, ``must_be_positive``,
    ``above_ceiling``); the settings service turns that into a field error.
    """
    if value is None:
        return None
    if name not in SPECS and name != DAILY_TASKS:
        raise ValueError("unknown_field")
    spec = SPECS.get(name)
    integer = spec.integer if spec is not None else True
    ceiling = spec.ceiling if spec is not None else DAILY_TASKS_CEILING
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("invalid")
    if integer:
        try:
            number: int | float = int(value)
        except (TypeError, ValueError):
            raise ValueError("invalid") from None
        if number != value:
            # 12.5 tokens is not a limit, and truncating it would silently change the number.
            raise ValueError("invalid")
    else:
        number = float(value)
    if number <= 0:
        raise ValueError("must_be_positive")
    if number > ceiling:
        raise ValueError("above_ceiling")
    return number


def applied(name: str, stored: Any) -> int | float | None:
    """A stored value as it will apply, or ``None`` when it does not.

    A row written before a rail existed, or edited by hand, is clamped instead of refused: the
    run still happens, inside the rail. A nonsensical stored value falls back to the layer below.
    """
    if stored is None or isinstance(stored, bool):
        return None
    spec = SPECS.get(name)
    integer = spec.integer if spec is not None else True
    ceiling = spec.ceiling if spec is not None else DAILY_TASKS_CEILING
    try:
        number = int(stored) if integer else float(stored)
    except (TypeError, ValueError):
        return None
    if number <= 0:
        return None
    return min(number, ceiling)


def load_rows(session, *, tenant_id, user_id) -> dict[str, Any]:
    """The tenant row and this member's row, in the shape ``view`` and ``resolve`` read."""
    rows = session.scalars(
        select(AgentPolicySettings).where(
            AgentPolicySettings.tenant_id == tenant_id,
            AgentPolicySettings.scope.in_((TENANT, USER)),
        )
    ).all()
    return {
        TENANT: next((row for row in rows if row.scope == TENANT), None),
        USER: next(
            (row for row in rows if row.scope == USER and str(row.user_id) == str(user_id)),
            None,
        ),
    }


def _saved(row: Any) -> dict[str, Any]:
    """The overrides one row carries, without the fields it leaves to a lower layer."""
    values = getattr(row, "limits", None) if row is not None else None
    if not isinstance(values, dict):
        return {}
    return {name: values[name] for name in SPECS if name in values}


def _daily_saved(row: Any) -> Any:
    values = getattr(row, "limits", None) if row is not None else None
    return values.get(DAILY_TASKS) if isinstance(values, dict) else None


def _merge(kind: str, rows: dict[str, Any], byok: bool) -> Limits:
    values = {name: _default(name, kind) for name in SPECS}
    sources = {name: DEFAULT for name in SPECS}
    source = DEFAULT
    for layer in (TENANT, USER):
        if layer == USER and not byok:
            # Only the billable numbers are gated: a member's own input sizes and counts are
            # theirs either way, but a bigger budget on the platform's key is not.
            overrides = {
                name: value
                for name, value in _saved(rows.get(USER)).items()
                if not SPECS[name].billable
            }
        else:
            overrides = _saved(rows.get(layer))
        used = False
        for name, stored in overrides.items():
            value = applied(name, stored)
            if value is not None:
                values[name] = value
                sources[name] = layer
                used = True
        if used:
            source = layer
    return Limits(values, sources=sources, kind=kind, source=source)


def resolve(
    session,
    *,
    tenant_id,
    user_id,
    task_type: str,
    byok: bool = False,
    rows: dict[str, Any] | None = None,
) -> Limits:
    """This run's limits. ``byok`` is whether the member's own key pays for the run."""
    rows = load_rows(session, tenant_id=tenant_id, user_id=user_id) if rows is None else rows
    return _merge(kind_for(task_type), rows, byok)


def daily_task_limit(
    rows: dict[str, Any],
    *,
    byok: bool = False,
    platform_default: int = DAILY_TASKS_DEFAULT,
) -> tuple[int, str]:
    """The daily task allowance and the layer that set it.

    The value is configuration only. Which tasks count against it (a failed provider turn, a run
    on the member's own key) is a separate decision made where the window is counted.

    A member's own value applies only while their own key pays, exactly like the billable run
    limits: on a platform-key run the workspace value (or the default) is the allowance, so a
    member cannot raise the platform's quota by writing their own row.
    """
    value = int(applied(DAILY_TASKS, platform_default) or DAILY_TASKS_DEFAULT)
    source = DEFAULT
    for layer in (TENANT, USER) if byok else (TENANT,):
        row = rows.get(layer)
        if row is None:
            continue
        stored = applied(DAILY_TASKS, _daily_saved(row))
        if stored is not None:
            value, source = int(stored), layer
    return value, source


def view(*, rows: dict[str, Any], byok: bool = False) -> dict[str, Any]:
    """The read shape: what applies per kind, the rails, and the saved overrides."""
    daily_limit, daily_source = daily_task_limit(rows, byok=byok)
    tenant_row, user_row = rows.get(TENANT), rows.get(USER)
    return {
        "resolved": {kind: _merge(kind, rows, byok).as_view() for kind in KINDS},
        "kinds": {
            kind: sorted(task for task, name in KIND_BY_TASK_TYPE.items() if name == kind)
            for kind in KINDS
        },
        "ceilings": {name: spec.ceiling for name, spec in SPECS.items()},
        "tenant": _saved(tenant_row),
        "user": _saved(user_row),
        # The user layer's billable numbers only apply while the member's own key pays.
        "user_applies": bool(byok),
        "daily_tasks": {
            "value": daily_limit,
            "source": daily_source,
            "ceiling": DAILY_TASKS_CEILING,
            "tenant": _daily_saved(tenant_row),
            "user": _daily_saved(user_row),
            # The saved user value is shown, but it is the allowance only on a BYOK run.
            "user_applies": bool(byok),
        },
    }


__all__ = [
    "BUILD",
    "CHAT",
    "DAILY_TASKS",
    "DAILY_TASKS_CEILING",
    "DAILY_TASKS_DEFAULT",
    "DEFAULTS",
    "DEFAULT",
    "KINDS",
    "KIND_BY_TASK_TYPE",
    "Limits",
    "SPECS",
    "Spec",
    "applied",
    "daily_task_limit",
    "defaults_for",
    "kind_for",
    "load_rows",
    "parse",
    "resolve",
    "view",
]
