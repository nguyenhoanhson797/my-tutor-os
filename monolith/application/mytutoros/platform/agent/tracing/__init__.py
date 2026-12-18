"""Tracing facade: one trace per agent run, an ``agent`` root, then ``generation`` and ``tool`` children.

Langfuse is optional. ``LANGFUSE_ENABLED`` stays false by default, and production refuses to be
enabled without ``PLATFORM_TRACE_ALLOW_PRODUCTION=true``: the privacy and provider-terms review has
to be recorded as a deliberate act, not inherited from a stale env file. The default tracer is a
no-op and nothing leaves the process. The SDK import is lazy: tests and production start-up never
need the package installed.

Every payload is redacted before it reaches the tracer, whatever the backend: the facade, not the
SDK, is the boundary that enforces it. A failing SDK never reaches the agent turn - each call is
guarded, the failure is counted, and only the exception type is logged.

Content tracing is forced off in production; ``PLATFORM_TRACE_CONTENT`` controls development only.
A development deployment with it on sends redacted text (keys, tokens and emails still masked);
every other deployment sends hashed learner text.

The client is the OpenTelemetry-based SDK (``langfuse>=5``): observations are context managers, so
a generation opened inside the run's ``with`` block nests under the run's ``agent`` observation
and a tool call nests beside it. That is the shape Langfuse's guidance asks for - one trace per
turn, one ``generation`` per model call with model and usage, tool calls typed ``tool`` rather than
left as generic spans.
"""

from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import wait as futures_wait
from contextlib import AbstractContextManager, contextmanager, nullcontext
from dataclasses import dataclass, field, replace
import logging
import os
import sys
import threading
from typing import Any, Protocol
import uuid

from .redaction import is_clean, redact_mapping, redact_text, user_text

logger = logging.getLogger(__name__)

PRODUCTION_ENVIRONMENTS = frozenset({"production", "prod"})
#: Logged once per process, so a worker says why it is or is not tracing without a line per task.
_ANNOUNCED: set[str] = set()

#: Our span names, mapped to the observation type Langfuse expects. A retrieval is not a tool and a
#: refusal is a guardrail, so the agent graph and the type filters stay meaningful.
SPAN_TYPES = {
    "loop_step": "span",
    "mode_changed": "span",
    "approval": "span",
    "tool_call": "tool",
    "retrieval": "retriever",
    "guard_denial": "guardrail",
    "subagent": "agent",
}


#: The usage counters a run's root carries in its metadata: the summary's names, not the provider's.
_RUN_TOTAL_KEYS = frozenset(
    {
        "total_tokens",
        "prompt_tokens",
        "completion_tokens",
        "cache_read_tokens",
        "cache_creation_tokens",
        "total_calls",
    }
)


@dataclass(frozen=True)
class TraceConfig:
    enabled: bool = False
    public_key: str | None = field(default=None, repr=False)
    secret_key: str | None = field(default=None, repr=False)
    host: str | None = None
    trace_content: bool = False
    tenant_opt_out: bool = False
    #: The deployment environment, from ``PLATFORM_ENVIRONMENT``. Production is refused below.
    environment: str = "development"
    #: Set only after the privacy and provider-terms review is recorded for this deployment.
    allow_production: bool = False
    #: Set when ``PLATFORM_TRACE_CONTENT=true`` was asked for in production and refused, so a
    #: deployment can be checked without reading the worker's log.
    trace_content_downgraded: bool = False
    #: Tenant ids that opted out. ``for_tenant`` turns this into ``tenant_opt_out`` per trace.
    opted_out_tenants: frozenset[str] = frozenset()

    @classmethod
    def from_environment(cls, environ=None):
        source = os.environ if environ is None else environ
        enabled = (source.get("LANGFUSE_ENABLED") or "").strip().lower() == "true"
        environment = (source.get("PLATFORM_ENVIRONMENT") or "development").strip().lower()
        allow_production = (
            source.get("PLATFORM_TRACE_ALLOW_PRODUCTION") or ""
        ).strip().lower() == "true"
        opted_out = frozenset(
            item.strip()
            for item in (source.get("PLATFORM_TRACE_OPTED_OUT_TENANTS") or "").split(",")
            if item.strip()
        )
        if environment in PRODUCTION_ENVIRONMENTS and not allow_production:
            # The contract says tracing stays off until the review is done; an env file that
            # flips it on is not the review. The switch has to be named explicitly.
            enabled = False
        # Content tracing is a development switch only. A production trace carries hashed learner
        # text whatever ``PLATFORM_TRACE_CONTENT`` says: the privacy review covers what leaves a
        # worker, and the one thing it never sends is a learner's words. The request is recorded,
        # not honoured, so an env file copied from dev cannot widen what production exports.
        asked_for_content = (source.get("PLATFORM_TRACE_CONTENT") or "").strip().lower() == "true"
        downgraded = asked_for_content and environment in PRODUCTION_ENVIRONMENTS
        return cls(
            enabled=enabled,
            public_key=(source.get("LANGFUSE_PUBLIC_KEY") or "").strip() or None,
            secret_key=(source.get("LANGFUSE_SECRET_KEY") or "").strip() or None,
            host=(source.get("LANGFUSE_HOST") or "").strip() or None,
            trace_content=asked_for_content and not downgraded,
            environment=environment,
            allow_production=allow_production,
            trace_content_downgraded=downgraded,
            opted_out_tenants=opted_out,
        )

    @property
    def ready(self) -> bool:
        return bool(
            self.enabled
            and self.public_key
            and self.secret_key
            and not self.tenant_opt_out
            and not (self.environment in PRODUCTION_ENVIRONMENTS and not self.allow_production)
        )

    def for_tenant(self, tenant_id) -> "TraceConfig":
        """This config, opted out when the tenant is on the list. One trace never crosses tenants."""
        return replace(self, tenant_opt_out=str(tenant_id) in self.opted_out_tenants)


class Observation:
    """A child observation. ``update`` adds output, metadata or usage once the call has returned."""

    def __init__(self, span, config: TraceConfig, guard=None):
        self._span = span
        self._config = config
        #: The tracer's guard: a failing SDK call is counted and logged, never raised into a turn.
        self._guard = guard

    @property
    def observation_id(self) -> str | None:
        """The SDK's id for this observation, for a score attached to it rather than the trace.

        The SDK exposes it as ``span.id`` (``Langfuse{Span,Generation,Tool,Agent}.id`` in 5.2). A
        span that has none, or a fake without the attribute, yields ``None`` so the caller can
        skip the per-observation score instead of guessing an id.
        """
        return getattr(self._span, "id", None) or None

    def update(
        self,
        *,
        output=None,
        metadata=None,
        usage=None,
        model=None,
        level=None,
        status_message=None,
        cost_usd=None,
    ):
        if self._span is None:
            return None
        payload: dict[str, Any] = {}
        if output is not None:
            # Model and tool output is content: hashed unless content tracing is on, exactly
            # like the person's own words. Otherwise a trace would carry the answer text with
            # the switch off.
            payload["output"] = _clean(output, self._config)
        if metadata is not None:
            payload["metadata"] = _clean(metadata, self._config, text_key=False)
        if usage is not None:
            details = usage_details(usage)
            if details:
                payload["usage_details"] = details
        if cost_usd is not None:
            payload["cost_details"] = {"total": float(cost_usd)}
        if model is not None:
            payload["model"] = str(model)
        if level is not None:
            payload["level"] = level
        if status_message is not None:
            # Callers pass an exception class name or an error code, never the message text.
            payload["status_message"] = str(status_message)[:200]
        if payload:
            if self._guard is None:
                self._span.update(**payload)
            else:
                self._guard("update", lambda: self._span.update(**payload))
        return None

    def end(self):
        """End an observation opened detached (a stream's generation). A context-managed one ends
        itself when its ``with`` block exits."""
        if self._span is None:
            return None
        if self._guard is None:
            self._span.end()
        else:
            self._guard("end", lambda: self._span.end())
        return None


class Run:
    """One traced run. Children opened here nest under the run's ``agent`` observation."""

    def __init__(self, tracer: "LangfuseTracer", root, trace_id: str):
        self._tracer = tracer
        self._root = root
        self.trace_id = trace_id
        #: ``(tool name, refused, observation id)`` for every tool call the run dispatched, in
        #: order. The online scores are computed from this list, so they need no second pass over
        #: the trace. The id is ``None`` when the SDK gave the span none.
        self.tool_calls: list[tuple[str, bool, str | None]] = []

    @contextmanager
    def generation(self, *, name, model=None, input=None, metadata=None):
        with self._tracer.observation(
            "generation", name=name, model=model, input=input, metadata=metadata
        ) as observation:
            yield observation

    @contextmanager
    def span(self, *, kind, name, input=None, metadata=None):
        with self._tracer.observation(
            SPAN_TYPES.get(kind, "span"),
            name=f"{kind}:{name}",
            input=input,
            metadata={"kind": kind, **(metadata or {})},
        ) as observation:
            yield observation

    def event(self, *, name, input=None, metadata=None, level=None):
        """A point in time under the current observation: a skill read, a mode switch, a staged
        proposal. Events have no duration, so they are not spans."""
        return self._tracer.event(name=name, input=input, metadata=metadata, level=level)

    def record_tool(self, name: str, *, refused: bool, observation=None) -> None:
        """Remember one dispatched tool call, and which ``tool`` span it ran in, if any.

        ``observation`` is that span; its id lets the run score the call on its own span, not only
        on the trace. The name is kept for counting, never for content.
        """
        observation_id = getattr(observation, "observation_id", None)
        self.tool_calls.append((str(name), bool(refused), observation_id))

    def open_generation(self, *, name, model=None, input=None, metadata=None):
        """A generation opened detached: it ends with ``end()``, whenever that is (see the stream
        wrapper). It nests under whatever observation is current when it is opened."""
        return self._tracer.open_detached(
            "generation", name=name, model=model, input=input, metadata=metadata
        )

    def score(self, *, name, value, comment=None):
        return self._tracer.score(self.trace_id, name=name, value=value, comment=comment)

    def update(
        self,
        *,
        output=None,
        metadata=None,
        usage=None,
        model=None,
        level=None,
        status_message=None,
        cost_usd=None,
    ):
        # The root is already an ``Observation`` (the facade yields one), so it is updated directly.
        return self._root.update(
            output=output,
            metadata=metadata,
            usage=usage,
            model=model,
            level=level,
            status_message=status_message,
            cost_usd=cost_usd,
        )

    def finish(
        self,
        *,
        output=None,
        status="ok",
        error_code=None,
        usage=None,
        cost_usd=None,
        model=None,
        metadata=None,
        tool_budget=None,
    ):
        """Close the run's own observation with its final state, then score the run online.

        ``output`` is the final answer text (hashed unless content tracing is on); a failed run
        carries its error code instead. ``tool_budget`` is the run's tool-call cap, for the
        ``trajectory`` score.
        """
        if isinstance(output, str):
            body: Any = {"text": output}
        elif error_code:
            body = {"error": str(error_code)}
        else:
            body = None
        # Langfuse keeps usage and cost on generation observations only, so the run's totals and
        # its model travel in the root's metadata, where a trace reader can see them.
        totals = {
            key: value
            for key, value in (usage or {}).items()
            if key in _RUN_TOTAL_KEYS
            and isinstance(value, (int, float))
            and not isinstance(value, bool)
        }
        if cost_usd is not None:
            totals["total_cost_usd"] = float(cost_usd)
        if model:
            totals["model"] = str(model)
        self.update(
            output=body,
            metadata={"status": status, "error_code": error_code, **totals, **(metadata or {})},
            usage=usage,
            cost_usd=cost_usd,
            model=model,
            level=None if status == "ok" else "ERROR",
            status_message=error_code,
        )
        self._score(text=output if isinstance(output, str) else None, tool_budget=tool_budget)

    def _score(self, *, text, tool_budget):
        """Deterministic online scores, from what the run did and said. Never a model judge.

        ``refusal``: 1 when the model asked for a tool this mode does not allow. ``tool_correctness``:
        the share of tool calls that were allowed (only when there were calls). ``trajectory``: 1
        when the run stayed inside its tool-call cap. ``leak_check``: 1 when the answer passes the
        same redaction rules the trace uses. A score is skipped rather than guessed when its input
        is absent, and nothing is scored without a trace id to attach it to.
        """
        if not self.trace_id:
            return
        calls = self.tool_calls
        refused = sum(1 for _, was_refused, _ in calls if was_refused)
        self.score(name="refusal", value=1 if refused else 0)
        if calls:
            self.score(name="tool_correctness", value=round((len(calls) - refused) / len(calls), 3))
            # The same judgement on each call's own span, so a trace reader sees which call was
            # refused. Skipped for a call whose span has no id; the aggregate above still lands.
            for _, was_refused, observation_id in calls:
                if not observation_id:
                    continue
                self._tracer.score(
                    self.trace_id,
                    name="tool_correctness",
                    value=0.0 if was_refused else 1.0,
                    observation_id=observation_id,
                )
        if tool_budget is not None:
            self.score(name="trajectory", value=1 if len(calls) <= int(tool_budget) else 0)
        if text is not None:
            self.score(name="leak_check", value=1 if is_clean(text) else 0)


def _clean(value, config: TraceConfig, *, text_key=True):
    """Redact one payload the way the config says: content on, or hashed user text."""
    if isinstance(value, dict):
        return redact_mapping(value, trace_content=config.trace_content)
    if isinstance(value, (list, tuple)):
        return [_clean(item, config, text_key=text_key) for item in value]
    if isinstance(value, str):
        return (
            user_text(value, trace_content=config.trace_content) if text_key else redact_text(value)
        )
    return value


def usage_details(usage):
    """Langfuse's usage fields from the provider's own counters; cached tokens are first class."""
    if not isinstance(usage, dict):
        return {}
    mapping = {
        "input": usage.get("prompt_tokens", usage.get("input_tokens")),
        "output": usage.get("completion_tokens", usage.get("output_tokens")),
        "total": usage.get("total_tokens"),
        "cache_read_input_tokens": usage.get(
            "cached_tokens",
            usage.get("cache_read_input_tokens", usage.get("cache_read_tokens")),
        ),
        "cache_creation_input_tokens": usage.get(
            "cache_creation_input_tokens", usage.get("cache_creation_tokens")
        ),
    }
    return {
        key: int(value)
        for key, value in mapping.items()
        if isinstance(value, int) and not isinstance(value, bool)
    }


class Tracer(Protocol):
    def run(self, **kwargs) -> AbstractContextManager: ...

    def flush(self) -> None: ...

    # Background flush (item 479): the run's final frame and the next claim must not
    # wait on the exporter's network round trip. ``flush`` stays for callers that
    # genuinely need the trace landed before they return.
    def flush_async(self) -> None: ...


class NullTracer:
    """The default: nothing leaves the process, and nothing needs a network."""

    config = TraceConfig()

    def run(self, **_kwargs):
        return nullcontext(None)

    def flush(self):
        return None

    def flush_async(self):
        return None


#: One background thread drains every flush (item 479). The SDK client is shared per
#: process, so flushes serialize naturally; queueing them off the job path keeps the
#: final answer frame and the worker's next claim out of the exporter's latency.
_FLUSH_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="tracing-flush")
_FLUSH_FUTURES: set = set()
_FLUSH_LOCK = threading.Lock()
#: The export-check thread of the most recently built shared client, joined by tests.
_EXPORT_CHECK_THREAD: threading.Thread | None = None


def _submit_flush(flush):
    future = _FLUSH_EXECUTOR.submit(flush)
    with _FLUSH_LOCK:
        _FLUSH_FUTURES.add(future)
        _FLUSH_FUTURES.difference_update({item for item in _FLUSH_FUTURES if item.done()})


def wait_for_tracer_flush(timeout=10.0) -> bool:
    """Wait (bounded) for queued background flushes. Used at worker shutdown."""
    with _FLUSH_LOCK:
        pending = [item for item in _FLUSH_FUTURES if not item.done()]
    if not pending:
        return True
    futures_wait(pending, timeout=timeout)
    with _FLUSH_LOCK:
        _FLUSH_FUTURES.difference_update({item for item in _FLUSH_FUTURES if item.done()})
    return all(item.done() for item in pending)


def tenant_tag(tenant_id) -> str:
    """A stable, non-reversible tenant tag: traces can be filtered without carrying an id."""
    return "tenant-" + _short_hash(tenant_id)


def user_tag(user_id) -> str:
    """The trace's user id, hashed: per-user cost stays visible without storing an identifier."""
    return "user-" + _short_hash(user_id)


def _short_hash(value) -> str:
    import hashlib

    return hashlib.sha256(str(value).encode("utf-8")).hexdigest()[:12]


class LangfuseTracer:
    """Langfuse adapter. Constructed only when the config is ready; never at import time."""

    def __init__(self, config: TraceConfig, client=None, attributes=None):
        if not config.enabled:
            raise RuntimeError("Langfuse tracing is disabled")
        if client is None or attributes is None:
            try:
                from langfuse import (  # type: ignore[import-not-found]
                    Langfuse,
                    propagate_attributes,
                )
            except ImportError:
                raise RuntimeError("langfuse is not installed") from None
            if client is None:
                # One client per process: it owns the background export thread and a connection
                # pool, and a worker runs many tasks. A different deployment config rebuilds it.
                client = _shared_client(
                    Langfuse,
                    public_key=config.public_key,
                    secret_key=config.secret_key,
                    host=config.host,
                    environment=config.environment,
                )
            attributes = attributes or propagate_attributes
        self._client = client
        self._attributes = attributes
        self.config = config
        #: Calls the SDK failed. Observability must never break a turn, so failures are counted
        #: and the type is logged; the message is not, because it can quote the payload.
        self.failures = 0

    def _count(self, operation, exc) -> None:
        self.failures += 1
        logger.warning("langfuse %s failed (%s)", operation, type(exc).__name__)

    def _call(self, operation, thunk, default=None):
        """Run one SDK call. Attribute access is inside the guard too: a broken client is a failure
        like any other, not an AttributeError escaping into the turn."""
        try:
            return thunk()
        except Exception as exc:
            self._count(operation, exc)
            return default

    @contextmanager
    def run(
        self,
        *,
        run_id,
        task_type,
        tenant_id,
        user_id,
        session_id=None,
        tags=(),
        metadata=None,
        input=None,
    ):
        """Open the trace for one run.

        The input is the person's own words, hashed unless content tracing is on (development
        only). The ids carried as tags are already hashes, so a trace is filterable without
        identifying anyone; the session id groups the turns of one conversation.
        """
        trace_id = self._call(
            "create_trace_id",
            lambda: self._client.create_trace_id(seed=f"agent-run:{run_id}"),
            default="",
        )
        attributes = self._call(
            "attributes",
            lambda: self._attributes(
                user_id=user_tag(user_id),
                session_id=str(session_id) if session_id else None,
                tags=[tenant_tag(tenant_id), *tags],
                metadata=redact_mapping(metadata or {}, trace_content=self.config.trace_content),
                trace_name=f"agent.{task_type}",
                environment=self.config.environment,
            ),
            default=None,
        )
        with attributes if attributes is not None else nullcontext():
            with self.observation(
                "agent",
                name=f"agent.{task_type}",
                input=input,
                metadata={"task_type": task_type, "run_id": str(run_id)},
                trace_context={"trace_id": trace_id} if trace_id else None,
            ) as root:
                yield Run(self, root, trace_id)

    @contextmanager
    def observation(
        self, as_type, *, name, input=None, metadata=None, model=None, trace_context=None
    ):
        kwargs: dict[str, Any] = {"as_type": as_type, "name": name}
        if input is not None:
            kwargs["input"] = _clean(input, self.config)
        if metadata:
            kwargs["metadata"] = _clean(metadata, self.config, text_key=False)
        if model:
            kwargs["model"] = model
        if trace_context:
            kwargs["trace_context"] = trace_context
        opened = self._call(
            "observation",
            lambda: self._client.start_as_current_observation(**kwargs),
            default=None,
        )
        if opened is None:
            yield Observation(None, self.config, self._call)
            return
        # The SDK's own __enter__ and __exit__ can raise too. A tracer that fails to open or close
        # an observation degrades to a no-op for that observation; it never reaches the turn.
        try:
            span = opened.__enter__()
        except Exception as exc:
            self._count("observation-enter", exc)
            yield Observation(None, self.config, self._call)
            return
        exc_info: tuple[Any, Any, Any] = (None, None, None)
        try:
            yield Observation(span, self.config, self._call)
        except BaseException:
            exc_info = sys.exc_info()
            raise
        finally:
            try:
                opened.__exit__(*exc_info)
            except Exception as exc:
                self._count("observation-exit", exc)

    def score(self, trace_id, *, name, value, comment=None, observation_id=None):
        """A score on the run's trace, or on one of its observations when an id is given.

        Kept for the eval runner and the future feedback route. A comment, when there is one, is
        redacted; a per-tool score carries none, so it can hold no learner text.
        """
        return self._call(
            "score",
            lambda: self._client.create_score(
                name=name,
                value=value,
                trace_id=trace_id or None,
                observation_id=observation_id,
                comment=redact_text(comment) if comment else None,
            ),
        )

    def open_detached(self, as_type, *, name, input=None, metadata=None, model=None):
        """An observation that does not become the current span. Context-managed observations end
        where they began; work that ends on a later task (a stream read through a timeout wrapper)
        needs this one, ended explicitly with ``Observation.end``."""
        kwargs: dict[str, Any] = {"as_type": as_type, "name": name}
        if input is not None:
            kwargs["input"] = _clean(input, self.config)
        if metadata:
            kwargs["metadata"] = _clean(metadata, self.config, text_key=False)
        if model:
            kwargs["model"] = model
        span = self._call("observation", lambda: self._client.start_observation(**kwargs), None)
        return Observation(span, self.config, self._call)

    def event(self, *, name, input=None, metadata=None, level=None):
        """An instant observation under whatever is current: input and metadata redacted like
        every other payload, so a staged proposal's summary is hashed with the rest of the text."""
        kwargs: dict[str, Any] = {"name": name}
        if input is not None:
            kwargs["input"] = _clean(input, self.config)
        if metadata:
            kwargs["metadata"] = _clean(metadata, self.config, text_key=False)
        if level is not None:
            kwargs["level"] = level
        return self._call("event", lambda: self._client.create_event(**kwargs))

    def flush(self):
        return self._call("flush", lambda: self._client.flush())

    def flush_async(self):
        _submit_flush(self.flush)


#: The process's Langfuse client and the config it was built for. The client owns a background
#: exporter thread and a connection pool; a worker runs many tasks, so it is built once.
_CLIENT: Any = None
_CLIENT_KEY: tuple[tuple[str, Any], ...] | None = None


def _shared_client(factory, **options):
    """Reuse one client per process unless the deployment config changes."""
    global _CLIENT, _CLIENT_KEY, _EXPORT_CHECK_THREAD
    key = tuple(sorted(options.items()))
    if _CLIENT is None or _CLIENT_KEY != key:
        _CLIENT = factory(**options)
        _CLIENT_KEY = key
        # The keys/host answer is a network round trip; on a cold worker it used to
        # sit inside the first enabled turn. Ask on a side thread instead: the log
        # line lands seconds later, and a rejected key still surfaces at start-up
        # rather than vanishing into the SDK's export thread.
        _EXPORT_CHECK_THREAD = threading.Thread(
            target=_check_export, args=(_CLIENT,), daemon=True, name="tracing-export-check"
        )
        _EXPORT_CHECK_THREAD.start()
    return _CLIENT


def _check_export(client) -> None:
    """Ask Langfuse once, when the client is built, whether its keys and host are accepted.

    A wrong key, or a host with stray characters, otherwise fails inside the SDK's own export
    thread, where nothing here sees it: every trace is lost and the turn still succeeds. Logging
    the answer at start-up is what makes a silent export failure visible in the worker's log.
    """
    try:
        accepted = bool(client.auth_check())
        reason = None if accepted else "rejected"
    except Exception as exc:
        accepted, reason = False, type(exc).__name__
    if accepted:
        logger.info("langfuse export check accepted the keys and host")
    else:
        logger.warning("langfuse export check failed (%s): traces will not reach Langfuse", reason)


def build_tracer(
    config: TraceConfig | None = None,
    *,
    environ=None,
    client=None,
    tenant_id=None,
    attributes=None,
) -> Tracer:
    """Pick the tracer for this process. A misconfiguration degrades to no-op, never to a crash.

    Tracing is observability, not a product path: a missing package or key must not stop an agent
    turn, and must not leak the reason with any value in it. ``tenant_id`` applies the tenant's
    opt-out before the config is judged ready.
    """
    config = config or TraceConfig.from_environment(environ)
    if tenant_id is not None:
        config = config.for_tenant(tenant_id)
    if not config.ready:
        _announce(
            "off:" + _off_reason(config),
            "langfuse tracing is off (%s)",
            _off_reason(config),
        )
        return NullTracer()
    try:
        tracer = LangfuseTracer(config, client=client, attributes=attributes)
    except Exception as exc:
        # Any construction failure (missing package, bad keys, a client that raises on import or
        # init) is observability failing, not the turn. Say so once, by exception type only.
        _announce(
            "construct-failed",
            "langfuse tracing is off: the client could not be built (%s)",
            type(exc).__name__,
        )
        return NullTracer()
    _announce(
        "on",
        "langfuse tracing is on (environment=%s, content=%s)",
        config.environment,
        config.trace_content,
    )
    if config.trace_content_downgraded:
        _announce(
            "content-downgraded",
            "PLATFORM_TRACE_CONTENT is ignored in production: trace content stays hashed",
        )
    return tracer


def _off_reason(config: TraceConfig) -> str:
    if not config.enabled:
        return "LANGFUSE_ENABLED is not true"
    if config.tenant_opt_out:
        return "this tenant opted out"
    if not (config.public_key and config.secret_key):
        return "a Langfuse key is missing"
    return "production needs PLATFORM_TRACE_ALLOW_PRODUCTION=true"


def _announce(key: str, message: str, *args) -> None:
    if key in _ANNOUNCED:
        return
    _ANNOUNCED.add(key)
    logger.info(message, *args)


def new_run_id() -> str:
    return str(uuid.uuid4())


__all__ = [
    "LangfuseTracer",
    "NullTracer",
    "Observation",
    "Run",
    "SPAN_TYPES",
    "TraceConfig",
    "build_tracer",
    "new_run_id",
    "tenant_tag",
    "usage_details",
    "user_tag",
]
