"""Tracing facade: one trace per agent run, spans for loop steps, model and tool calls.

Langfuse is optional. ``LANGFUSE_ENABLED`` stays false by default and in production until the
privacy review signs it off, so the default tracer is a no-op and nothing leaves the process.
The client import is lazy: tests and production start-up never need the package installed.

Every payload is redacted before it reaches the tracer, whatever the backend: the facade, not
the SDK, is the boundary that enforces it.
"""

from dataclasses import dataclass, field
import os
from typing import Any, Protocol
import uuid

from .redaction import redact_mapping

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

    @classmethod
    def from_environment(cls, environ=None):
        source = os.environ if environ is None else environ
        enabled = (source.get("LANGFUSE_ENABLED") or "").strip().lower() == "true"
        return cls(
            enabled=enabled,
            public_key=(source.get("LANGFUSE_PUBLIC_KEY") or "").strip() or None,
            secret_key=(source.get("LANGFUSE_SECRET_KEY") or "").strip() or None,
            host=(source.get("LANGFUSE_HOST") or "").strip() or None,
            trace_content=(source.get("PLATFORM_TRACE_CONTENT") or "").strip().lower() == "true",
        )

    @property
    def ready(self) -> bool:
        return bool(
            self.enabled and self.public_key and self.secret_key and not self.tenant_opt_out
        )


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

    def trace(self, *, run_id, tenant_id, user_id, tags, metadata):
        return self._client.trace(
            id=str(run_id),
            name="agent.run",
            tags=[tenant_tag(tenant_id), user_tag(user_id), *tags],
            metadata=redact_mapping(metadata or {}, trace_content=self._trace_content),
        )

    def span(self, trace, *, kind, name, payload):
        if kind not in SPAN_KINDS:
            kind = "loop_step"
        return trace.span(
            name=f"{kind}:{name}",
            metadata=redact_mapping(
                {"kind": kind, **(payload or {})}, trace_content=self._trace_content
            ),
        )

    def score(self, trace, *, name, value, comment=None):
        trace.score(name=name, value=value, comment=comment)

    def flush(self):
        flush = getattr(self._client, "flush", None)
        if callable(flush):
            flush()


def build_tracer(config: TraceConfig | None = None, *, environ=None, client=None) -> Tracer:
    """Pick the tracer for this process. A misconfiguration degrades to no-op, never to a crash.

    Tracing is observability, not a product path: a missing package or key must not stop an agent
    turn, and must not leak the reason with any value in it.
    """
    config = config or TraceConfig.from_environment(environ)
    if not config.ready:
        return NullTracer()
    try:
        return LangfuseTracer(config, client=client)
    except RuntimeError:
        return NullTracer()


def new_run_id() -> str:
    return str(uuid.uuid4())
