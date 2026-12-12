"""Every limit one agent run works under: defaults, rails, layers, and the resolved object.

One table (``SPECS``) holds each default and the conservative ceiling a platform-key run keeps, so
a cap is changed in one place. The ceiling a settings screen shows and the rail a save is checked
against are resolved from the selected model (``model_rails``) and the deployment, not from a
literal: a 1M-context model gets room for a 1M-token run on the member's own key, while a
platform-key run stays inside the conservative table and spend caps. A number is either
*billable* - it can raise what a provider charges, so a member's own value applies only while
their own key pays - or a local limit (an input size, a count), which is theirs to set either way.

The layers are the ones the model settings use: the member's row, then the workspace (tenant) row
of ``platform_agent_policy_settings``, then the default for the task's kind. A stored value above
its rail is clamped on read instead of stopping a run; the settings service refuses to save one.

``Limits`` is dict-backed because the table is long: ``limits.max_output_tokens`` reads the field,
``limits.values`` is everything, and ``limits.budget()`` is what the tool loop spends.
"""

from dataclasses import dataclass, field
import os
from typing import Any

from sqlalchemy import select

from .models import AgentPolicySettings

BUILD = "build"
CHAT = "chat"
KINDS = (BUILD, CHAT)

TENANT = "tenant"
USER = "user"
#: A workspace's policy for members who set nothing of their own. ``daily_task_limit`` reads
#: it between the workspace row and a member's own override; the run limits proper do not use it.
MEMBER_DEFAULT = "member_default"
DEFAULT = "default"


@dataclass(frozen=True)
class Spec:
    """One configurable number: its default, its conservative rail, and whether a provider bills."""

    default: int | float
    #: The platform-key ceiling and the fallback for a model the catalog does not know.
    ceiling: int | float
    #: The default for a build task when it differs from a chat task.
    build: int | float | None = None
    #: A provider charges for this number, so a member's own value applies only on a BYOK run.
    billable: bool = False
    #: A whole number (tokens, calls, seconds, counts) or a fraction (USD, call timeouts).
    integer: bool = True


#: The one table of defaults and the conservative ceiling a platform-key run keeps. The rail a
#: save is checked against is ``model_rails``: the selected model's real limits (or the
#: deployment's large-context default) for own-key runs, capped by ``Spec.ceiling`` for
#: spend-billable fields on the platform key.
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
    # Measured on the owner's 15-lesson build (1.54M tokens): every lesson reached the 100k cap
    # before its critic ran, because the writer's run kept going and the review was a second
    # invoke that re-sent the orchestrator's history. Now the critic is its own run on a reserved
    # slice (a quarter of the cap, at least 12k) and one model call returns at most 16k: a single
    # Next.js lesson measured 42k tokens, reviewed. Keep 100k as headroom for a lesson with code
    # and a revision. The total is per-lesson times the planned lessons plus a reserve (computed
    # in course_build.build_token_total), bounded by this setting and by admission's caps.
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
DAILY_TASKS_CEILING = 2000

#: PR B (item 29 remainder): the credit price and the two platform-key caps that ride the
#: same JSONB family and the same layers as ``daily_tasks`` — no new migration, no second
#: limits system. ``credits_per_1k_tokens`` is a price (credits charged per 1,000 tokens of
#: platform-funded usage), set only by the workspace row or the operator env;
#: ``monthly_credits`` is the total credit budget per calendar month and ``rpm`` the task
#: starts per rolling minute. Both caps resolve as the minimum of the set layers (operator
#: ceiling, workspace, member default, self), so a member can only lower their own cap,
#: never raise the platform's. BYOK usage is charged nothing and counted nowhere; the
#: enforcement lives in ``spend_limits.enforce_credits_rpm``. The ceilings here are the
#: hard safety rails a save is checked against (deployment env may lower them); only they
#: stay hardcoded.
CREDIT_COST_PER_1K = "credits_per_1k_tokens"
CREDIT_COST_DEFAULT = 1.0
CREDIT_COST_CEILING = 10000.0
MONTHLY_CREDITS = "monthly_credits"
MONTHLY_CREDITS_CEILING = 1_000_000.0
RPM_LIMIT = "rpm"
RPM_DEFAULT = 60
RPM_CEILING = 6000

#: The non-SPECS fields and whether they are whole numbers. ``daily_tasks`` is whole.
_FIELD_INTEGER = {
    DAILY_TASKS: True,
    CREDIT_COST_PER_1K: False,
    MONTHLY_CREDITS: False,
    RPM_LIMIT: True,
}

# --- rails: what a model and the deployment allow --------------------------------------------

#: Tokens are bounded by the model's own context/output limits (and one deployment backstop).
#: ``context`` fields scale from the context window; ``output`` fields from the max output.
_TOKEN_RAILS = {
    "max_output_tokens": "output",
    "max_total_tokens": "context",
    "completion_max_tokens": "output",
    "build_lesson_max_tokens": "context",
}

#: Characters scale from the token window at roughly four characters per token.
_CHAR_RAILS = frozenset(
    {
        "max_input_chars",
        "prompt_max_chars",
        "message_max_chars",
        "context_max_chars",
        "context_max_total_chars",
        "home_context_max_chars",
        "history_max_message_chars",
    }
)

#: One absolute backstop per token-sized field. A model may advertise a huge window; a
#: deployment still says the largest number it will run with. ``None`` means "use the model".
_BACKSTOPS = {
    "max_output_tokens": ("PLATFORM_AGENT_MAX_OUTPUT_TOKENS_CEILING", 128_000),
    "max_total_tokens": ("PLATFORM_AGENT_MAX_TOTAL_TOKENS_CEILING", 2_000_000),
    "completion_max_tokens": ("PLATFORM_AGENT_COMPLETION_MAX_TOKENS_CEILING", 128_000),
    "build_lesson_max_tokens": ("PLATFORM_AGENT_BUILD_LESSON_TOKENS_CEILING", 2_000_000),
}

#: Non-token rails are deployment configuration, not literals. The default is the modern
#: large-context assumption the owner asked for; an operator can lower it in one env value.
_DEPLOYMENT_CEILINGS: dict[str, tuple[str, int | float]] = {
    "max_tool_calls": ("PLATFORM_AGENT_TOOL_CALLS_CEILING", 500),
    "seconds": ("PLATFORM_AGENT_SECONDS_CEILING", 3600),
    "max_cost_usd": ("PLATFORM_AGENT_MAX_COST_USD_CEILING", 10.0),
    "task_timeout_seconds": ("PLATFORM_AGENT_TASK_TIMEOUT_CEILING", 3600),
    "completion_timeout_seconds": ("PLATFORM_AGENT_COMPLETION_TIMEOUT_CEILING", 1800),
    "history_max_messages": ("PLATFORM_AGENT_HISTORY_MESSAGES_CEILING", 200),
    "max_quiz_blocks": ("PLATFORM_AGENT_QUIZ_BLOCKS_CEILING", 100),
    "max_remembered": ("PLATFORM_AGENT_REMEMBERED_CEILING", 50),
    "build_lesson_concurrency": ("PLATFORM_AGENT_BUILD_CONCURRENCY_CEILING", 16),
    "build_lesson_max_tool_calls": ("PLATFORM_AGENT_BUILD_TOOL_CALLS_CEILING", 500),
    "build_lesson_seconds": ("PLATFORM_AGENT_BUILD_SECONDS_CEILING", 3600),
    "build_total_tokens": ("PLATFORM_AGENT_BUILD_TOTAL_TOKENS_CEILING", 5_000_000),
}

#: One character backstop, shared by every character field (a 1M-token window is ~4M chars).
_CHAR_BACKSTOP = ("PLATFORM_AGENT_CONTEXT_CHARS_CEILING", 4_000_000)
_CHARS_PER_TOKEN = 4


def _env_number(environ, name: str, fallback: int | float, *, integer: bool = True):
    raw = (environ or os.environ).get(name)
    try:
        value = float(str(raw).strip())
    except (TypeError, ValueError):
        return fallback
    if value <= 0:
        return fallback
    return int(value) if integer else value


def model_rails(provider=None, model=None, *, byok: bool = False, environ=None):
    """The ceilings for one selected model, and which source set each one.

    A BYOK run may use the model's real context and output limits. A platform-key run keeps the
    conservative platform numbers (the old SPECS ceilings) for billable fields, so a saved
    override cannot raise what the platform pays for. Input sizes are not billable and follow the
    model either way. Non-token fields follow the deployment configuration in both cases.
    """

    from .provider_catalog import model_limits

    limits = model_limits(model, environ)
    source = limits.source
    context_tokens = int(limits.context_tokens)
    output_tokens = int(limits.output_tokens)
    rails: dict[str, tuple[int | float, str]] = {}
    for name, spec in SPECS.items():
        if name in _TOKEN_RAILS:
            wanted = output_tokens if _TOKEN_RAILS[name] == "output" else context_tokens
            backstop_env, backstop_default = _BACKSTOPS[name]
            backstop = _env_number(environ, backstop_env, backstop_default)
            value = min(wanted, int(backstop))
            why = source if wanted <= backstop else "deployment"
            if spec.billable and not byok:
                value, why = min(value, spec.ceiling), "platform"
        elif name in _CHAR_RAILS:
            backstop_env, backstop_default = _CHAR_BACKSTOP
            backstop = _env_number(environ, backstop_env, backstop_default)
            wanted = context_tokens * _CHARS_PER_TOKEN
            value = min(wanted, int(backstop))
            why = source if wanted <= backstop else "deployment"
        else:
            env_name, fallback = _DEPLOYMENT_CEILINGS.get(name, ("", spec.ceiling))
            value = (
                _env_number(environ, env_name, fallback, integer=spec.integer)
                if env_name
                else spec.ceiling
            )
            why = "deployment"
            if spec.billable and not byok:
                value, why = min(value, spec.ceiling), "platform"
        rails[name] = (value, why)
    daily_env, daily_default = (
        "PLATFORM_AGENT_DAILY_TASKS_CEILING",
        DAILY_TASKS_CEILING,
    )
    rails[DAILY_TASKS] = (_env_number(environ, daily_env, daily_default), "deployment")
    rails[CREDIT_COST_PER_1K] = (
        _env_number(
            environ, "PLATFORM_AGENT_CREDIT_COST_CEILING", CREDIT_COST_CEILING, integer=False
        ),
        "deployment",
    )
    rails[MONTHLY_CREDITS] = (
        _env_number(
            environ,
            "PLATFORM_AGENT_MONTHLY_CREDITS_CEILING",
            MONTHLY_CREDITS_CEILING,
            integer=False,
        ),
        "deployment",
    )
    rails[RPM_LIMIT] = (
        _env_number(environ, "PLATFORM_AGENT_RPM_CEILING", RPM_CEILING),
        "deployment",
    )
    return rails


def default_rails(*, byok: bool = False, environ=None) -> dict[str, tuple[int | float, str]]:
    """The rails for a deployment with no model selected.

    An unknown model is the deployment's large-context assumption, so this is the same table a
    model the catalog does not know gets (``model_rails`` with no model). Platform-key fields
    stay conservative because ``byok`` is false by default.
    """

    return model_rails(None, None, byok=byok, environ=environ)


def rails_for(session, *, tenant_id, user_id, byok: bool | None = None, environ=None):
    """Resolve the selected model for this person and return its rails (read-only).

    ``byok=None`` means "decide from the stored key", the same rule the settings view uses.
    """

    from . import model_settings
    from .models import AgentModelSettings

    rows = session.scalars(
        select(AgentModelSettings).where(
            AgentModelSettings.tenant_id == tenant_id,
            AgentModelSettings.scope.in_(("user", "workspace")),
        )
    ).all()
    user_row = next(
        (row for row in rows if row.scope == "user" and str(row.user_id) == str(user_id)), None
    )
    workspace_row = next((row for row in rows if row.scope == "workspace"), None)
    metadata = model_settings.resolve_metadata(
        model_settings.Layer.from_row(user_row),
        model_settings.Layer.from_row(workspace_row),
        allow_platform_key=True,
        environ=environ,
    )
    if byok is None:
        byok = metadata.key_source in (model_settings.USER, model_settings.WORKSPACE)
    return model_rails(metadata.provider, metadata.model, byok=byok, environ=environ)


def _rail(rails, name: str) -> int | float:
    if rails is None:
        rails = default_rails()
    entry = rails.get(name)
    if isinstance(entry, tuple):
        return entry[0]
    if entry is not None:
        return entry
    spec = SPECS.get(name)
    if spec is not None:
        return spec.ceiling
    return {
        DAILY_TASKS: DAILY_TASKS_CEILING,
        CREDIT_COST_PER_1K: CREDIT_COST_CEILING,
        MONTHLY_CREDITS: MONTHLY_CREDITS_CEILING,
        RPM_LIMIT: RPM_CEILING,
    }.get(name, DAILY_TASKS_CEILING)


def _rail_source(rails, name: str) -> str:
    entry = rails.get(name) if isinstance(rails, dict) else None
    return entry[1] if isinstance(entry, tuple) else "deployment"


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


def parse(name: str, value: Any, *, rails=None) -> int | float | None:
    """A value a caller sent, checked against its rail. ``None`` clears the override.

    Raises ``ValueError`` with a stable reason (``invalid``, ``must_be_positive``,
    ``above_ceiling``); the settings service turns that into a field error.
    """
    if value is None:
        return None
    if name not in SPECS and name not in _FIELD_INTEGER:
        raise ValueError("unknown_field")
    spec = SPECS.get(name)
    integer = spec.integer if spec is not None else _FIELD_INTEGER[name]
    ceiling = _rail(rails, name)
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


def applied(name: str, stored: Any, *, rails=None) -> int | float | None:
    """A stored value as it will apply, or ``None`` when it does not.

    A row written before a rail existed, or edited by hand, is clamped instead of refused: the
    run still happens, inside the rail. A nonsensical stored value falls back to the layer below.
    """
    if stored is None or isinstance(stored, bool):
        return None
    spec = SPECS.get(name)
    integer = spec.integer if spec is not None else _FIELD_INTEGER.get(name, True)
    ceiling = _rail(rails, name)
    try:
        number = int(stored) if integer else float(stored)
    except (TypeError, ValueError):
        return None
    if number <= 0:
        return None
    return min(number, ceiling)


def load_rows(session, *, tenant_id, user_id) -> dict[str, Any]:
    """The tenant row, the member-default row and this member's row, in the shape ``view`` and
    ``resolve`` read."""
    rows = session.scalars(
        select(AgentPolicySettings).where(
            AgentPolicySettings.tenant_id == tenant_id,
            AgentPolicySettings.scope.in_((TENANT, USER, MEMBER_DEFAULT)),
        )
    ).all()
    return {
        TENANT: next((row for row in rows if row.scope == TENANT), None),
        MEMBER_DEFAULT: next((row for row in rows if row.scope == MEMBER_DEFAULT), None),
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


def saved_value(row: Any, name: str) -> Any:
    """One non-SPECS override a row carries (``daily_tasks``, the credit fields), or None."""
    values = getattr(row, "limits", None) if row is not None else None
    return values.get(name) if isinstance(values, dict) else None


def _merge(kind: str, rows: dict[str, Any], byok: bool, *, rails=None) -> Limits:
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
            value = applied(name, stored, rails=rails)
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
    rails=None,
    environ=None,
) -> Limits:
    """This run's limits. ``byok`` is whether the member's own key pays for the run."""
    rows = load_rows(session, tenant_id=tenant_id, user_id=user_id) if rows is None else rows
    if rails is None:
        if session is None:
            rails = default_rails(byok=byok, environ=environ)
        else:
            rails = rails_for(
                session, tenant_id=tenant_id, user_id=user_id, byok=byok, environ=environ
            )
    return _merge(kind_for(task_type), rows, byok, rails=rails)


def daily_task_limit(
    rows: dict[str, Any],
    *,
    byok: bool = False,
    platform_default: int = DAILY_TASKS_DEFAULT,
    rails=None,
) -> tuple[int, str]:
    """The daily task allowance and the layer that set it.

    The value is configuration only. Which tasks count against it (a failed provider turn, a run
    on the member's own key) is a separate decision made where the window is counted.

    A member's own value applies only while their own key pays, exactly like the billable run
    limits: on a platform-key run the workspace value (or the default) is the allowance, so a
    member cannot raise the platform's quota by writing their own row. A member default (the
    workspace's policy for members who set nothing) sits between the two.
    """
    value = int(applied(DAILY_TASKS, platform_default, rails=rails) or DAILY_TASKS_DEFAULT)
    source = DEFAULT
    layers = (TENANT, MEMBER_DEFAULT) + ((USER,) if byok else ())
    for layer in layers:
        row = rows.get(layer)
        if row is None:
            continue
        stored = applied(DAILY_TASKS, _daily_saved(row), rails=rails)
        if stored is not None:
            value, source = int(stored), layer
    return value, source


def view(*, rows: dict[str, Any], byok: bool = False, rails=None) -> dict[str, Any]:
    """The read shape: what applies per kind, the rails, and the saved overrides."""
    rails = rails or default_rails(byok=byok)
    daily_limit, daily_source = daily_task_limit(rows, byok=byok, rails=rails)
    tenant_row, user_row = rows.get(TENANT), rows.get(USER)
    return {
        "resolved": {kind: _merge(kind, rows, byok, rails=rails).as_view() for kind in KINDS},
        "kinds": {
            kind: sorted(task for task, name in KIND_BY_TASK_TYPE.items() if name == kind)
            for kind in KINDS
        },
        "ceilings": {name: _rail(rails, name) for name in SPECS},
        # A settings screen can say "Max 1,000,000 (model)" without guessing.
        "ceiling_sources": {name: _rail_source(rails, name) for name in SPECS},
        "tenant": _saved(tenant_row),
        "user": _saved(user_row),
        # The user layer's billable numbers only apply while the member's own key pays.
        "user_applies": bool(byok),
        "daily_tasks": {
            "value": daily_limit,
            "source": daily_source,
            "ceiling": _rail(rails, DAILY_TASKS),
            "ceiling_source": _rail_source(rails, DAILY_TASKS),
            "tenant": _daily_saved(tenant_row),
            "member_default": _daily_saved(rows.get(MEMBER_DEFAULT)),
            "user": _daily_saved(user_row),
            # The saved user value is shown, but it is the allowance only on a BYOK run.
            "user_applies": bool(byok),
        },
    }


__all__ = [
    "BUILD",
    "CHAT",
    "CREDIT_COST_CEILING",
    "CREDIT_COST_DEFAULT",
    "CREDIT_COST_PER_1K",
    "DAILY_TASKS",
    "DAILY_TASKS_CEILING",
    "DAILY_TASKS_DEFAULT",
    "MONTHLY_CREDITS",
    "MONTHLY_CREDITS_CEILING",
    "RPM_CEILING",
    "RPM_DEFAULT",
    "RPM_LIMIT",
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
    "saved_value",
    "view",
]
