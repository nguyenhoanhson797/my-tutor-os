"""Tracing facade: one trace per agent run, spans for loop steps, model and tool calls.

Langfuse is optional. ``LANGFUSE_ENABLED`` stays false by default, and production refuses to be
enabled without ``PLATFORM_TRACE_ALLOW_PRODUCTION=true``: the privacy and provider-terms review
has to be recorded as a deliberate act, not inherited from a stale env file. The default tracer is
a no-op and nothing leaves the process. The client import is lazy: tests and production start-up
never need the package installed.

Every payload is redacted before it reaches the tracer, whatever the backend: the facade, not
the SDK, is the boundary that enforces it. A failing SDK never reaches the agent turn - each call
is guarded, the failure is counted, and only the exception type is logged.
"""

from dataclasses import dataclass, field, replace
import logging
import os
from typing import Any, Protocol
import uuid

from .redaction import redact_mapping, redact_text

logger = logging.getLogger(__name__)

PRODUCTION_ENVIRONMENTS = frozenset({"production", "prod"})

SPAN_KINDS = frozenset(
    {
        "loop_step",
        "model_call",
        "tool_call",
        "retrieval",
        "mode_changed",
        "guard_denial",
        "approval",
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
        return cls(
            enabled=enabled,
            public_key=(source.get("LANGFUSE_PUBLIC_KEY") or "").strip() or None,
            secret_key=(source.get("LANGFUSE_SECRET_KEY") or "").strip() or None,
            host=(source.get("LANGFUSE_HOST") or "").strip() or None,
            trace_content=(source.get("PLATFORM_TRACE_CONTENT") or "").strip().lower() == "true",
            environment=environment,
            allow_production=allow_production,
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


class Tracer(Protocol):
    def trace(self, *, run_id, tenant_id, user_id, tags, metadata) -> Any: ...
    def span(self, trace, *, kind, name, payload) -> None: ...
    def score(self, trace, *, name, value, comment=None) -> None: ...
    def flush(self) -> None: ...


class NullTracer:
    """The default: nothing leaves the process, and nothing needs a network."""

    def trace(self, *, run_id, tenant_id, user_id, tags, metadata):  # noqa: ARG002
        return None

    def span(self, trace, *, kind, name, payload):  # noqa: ARG002
        return None

    def score(self, trace, *, name, value, comment=None):  # noqa: ARG002
        return None

    def flush(self):
        return None


def tenant_tag(tenant_id) -> str:
    """A stable, non-reversible tenant tag: traces can be filtered without carrying an id."""
    return "tenant-" + _short_hash(tenant_id)


def user_tag(user_id) -> str:
    return "user-" + _short_hash(user_id)


def _short_hash(value) -> str:
    import hashlib

    return hashlib.sha256(str(value).encode("utf-8")).hexdigest()[:12]


class LangfuseTracer:
    """Langfuse adapter. Constructed only when the config is ready; never at import time."""

    def __init__(self, config: TraceConfig, client=None):
        if not config.enabled:
            raise RuntimeError("Langfuse tracing is disabled")
        if client is None:
            try:
                from langfuse import Langfuse  # type: ignore[import-not-found]
            except ImportError:
                raise RuntimeError("langfuse is not installed") from None
            client = Langfuse(
                public_key=config.public_key,
                secret_key=config.secret_key,
                host=config.host,
            )
        self._client = client
        self._trace_content = config.trace_content
        #: Calls the SDK failed. Observability must never break a turn, so failures are counted
        #: and the type is logged; the message is not, because it can quote the payload.
        self.failures = 0

    def _call(self, operation, thunk):
        """Run one SDK call. Attribute access is inside the guard too: a broken client is a failure
        like any other, not an AttributeError escaping into the turn."""
        try:
            return thunk()
        except Exception as exc:
            self.failures += 1
            logger.warning("langfuse %s failed (%s)", operation, type(exc).__name__)
            return None

    def trace(self, *, run_id, tenant_id, user_id, tags, metadata):
        return self._call(
            "trace",
            lambda: self._client.trace(
                id=str(run_id),
                name="agent.run",
                tags=[tenant_tag(tenant_id), user_tag(user_id), *tags],
                metadata=redact_mapping(metadata or {}, trace_content=self._trace_content),
            ),
        )

    def span(self, trace, *, kind, name, payload):
        if trace is None:
            # The trace call failed; its spans have nowhere to go.
            return None
        if kind not in SPAN_KINDS:
            kind = "loop_step"
        return self._call(
            "span",
            lambda: trace.span(
                name=f"{kind}:{name}",
                metadata=redact_mapping(
                    {"kind": kind, **(payload or {})}, trace_content=self._trace_content
                ),
            ),
        )

    def score(self, trace, *, name, value, comment=None):
        if trace is None:
            return None
        return self._call(
            "score",
            lambda: trace.score(
                name=name,
                value=value,
                comment=redact_text(comment) if comment else None,
            ),
        )

    def flush(self):
        def run():
            flush = getattr(self._client, "flush", None)
            return flush() if callable(flush) else None

        return self._call("flush", run)


def build_tracer(
    config: TraceConfig | None = None, *, environ=None, client=None, tenant_id=None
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
        return NullTracer()
    try:
        return LangfuseTracer(config, client=client)
    except RuntimeError:
        return NullTracer()


def new_run_id() -> str:
    return str(uuid.uuid4())
