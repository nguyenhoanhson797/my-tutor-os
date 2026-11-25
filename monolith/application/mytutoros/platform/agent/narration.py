"""Live narration of one agent run: what the model is thinking, calling and writing.

The loop already streams from the provider; this turns that stream into the platform events the
chat renders as an activity timeline (``thinking``, ``tool_call``, ``tool_result``,
``content_delta``, ``status``). Everything here is *display data*, so it is built to be safe to
show and cheap to store:

* a tool call carries a human label and a short, redacted summary of its arguments, never the raw
  arguments; a tool result carries a fixed or counted summary, never the raw output (so a quiz
  answer key, another learner's row or a provider key cannot ride along);
* ``thinking`` exists only when the provider (or an inline ``<think>`` block) returned
  reasoning; nothing is invented;
* token chunks are batched (a few events a second, not one per token) and capped, and a delta
  that would complete a protected secret is dropped by :class:`DeltaGuard`, which looks across
  chunk boundaries the single-event guard in ``append_event`` cannot see;
* every event goes out in order from one place, so the log reads in the order things happened.

The final ``content`` event keeps the full answer text, so a client that missed the deltas (a
reload, the polling fallback) still renders the same reply.
"""

from __future__ import annotations

import json
import re
import time
from typing import Any

from mytutoros.core.stream import StreamEvent, StreamEventType
from mytutoros.runtime.stream_bus import StreamBus

from .tracing.redaction import redact_text

LABEL_CHARS = 120
ARGS_CHARS = 200
SUMMARY_CHARS = 240

# Inline reasoning markers the labeled step streams as their own chunks.
_THINK_TAG = re.compile(r"`?<\s*/?\s*think(?:ing)?\b[^>]*>`?", re.IGNORECASE)

# Argument names that are safe to show. Ids are deliberately absent: the learner has not seen them.
_SAFE_ARG_KEYS = ("title", "name", "query", "type", "mode", "category", "topic", "scope", "count")

_PROPOSE_LABELS = {
    "propose.add_module": "Proposing a new module",
    "propose.add_lesson": "Proposing a new lesson",
    "propose.add_block": "Proposing a new block",
    "propose.update_block": "Proposing an edit to a block",
    "propose.move": "Proposing to move content",
    "propose.remove": "Proposing to remove content",
}

_RESULT_SUMMARIES = {
    "outline.read": "Outline read",
    "lesson.read": "Lesson read",
    "skill.read": "Skill loaded",
    "memory.remember": "Noted for your memory",
    "mode.switch": "Mode changed",
    "quiz.generate": "Questions drafted",
    "ask_user": "Waiting for your answer",
}


def _clip(text: Any, limit: int) -> str:
    value = " ".join(str(text or "").split())
    return value if len(value) <= limit else value[: limit - 1] + "…"


def _kind(name: str) -> str:
    if name == "skill.read":
        return "skill"
    if name == "memory.remember":
        return "memory"
    if name == "mode.switch":
        return "mode"
    if name == "ask_user":
        return "ask"
    if name.startswith("propose.") or name == "quiz.generate":
        return "propose"
    if name == "lesson.search":
        return "search"
    if name in {"outline.read", "lesson.read"}:
        return "read"
    return "other"


def _lesson_title(context: dict[str, Any] | None, lesson_id: Any) -> str:
    """The title the learner can already see for a lesson id, or an empty string."""
    if not isinstance(context, dict):
        return ""
    wanted = str(lesson_id) if lesson_id else None
    lessons: list[Any] = [context.get("lesson")]
    course = context.get("course")
    if isinstance(course, dict):
        for module in course.get("modules") or []:
            lessons.extend(module.get("lessons") or [])
    lessons.extend(context.get("lessons") or [])
    for item in context.get("enrollments") or []:
        lessons.extend(item.get("lessons") or [])
        if item.get("current_lesson_id"):
            lessons.append(
                {"id": item["current_lesson_id"], "title": item.get("current_lesson_title")}
            )
    for lesson in lessons:
        if not isinstance(lesson, dict):
            continue
        if wanted is None or str(lesson.get("id")) == wanted:
            return str(lesson.get("title") or "")
    return ""


def describe_call(name: str, args: dict[str, Any], context: dict[str, Any] | None = None) -> dict:
    """Label, kind and a short redacted argument summary for one tool call."""
    kind = _kind(name)
    summary = ""
    if name == "outline.read":
        label = "Reading the course outline"
    elif name == "lesson.read":
        title = _clip(_lesson_title(context, args.get("lesson_id")), 60)
        label = f"Reading lesson '{title}'" if title else "Reading a lesson"
        summary = title
    elif name == "lesson.search":
        course_wide = str(args.get("scope") or "").lower() == "course"
        label = "Searching the course" if course_wide else "Searching the lesson"
        summary = _clip(args.get("query"), 80)
    elif name == "skill.read":
        skill = _clip(args.get("name"), 60)
        label = f"Reading skill '{skill}'" if skill else "Reading a skill"
        summary = skill
    elif name == "memory.remember":
        label = "Saving to your memory"
        summary = f"{_clip(args.get('category'), 20)}: {_clip(args.get('text'), 120)}"
    elif name == "mode.switch":
        target = _clip(args.get("mode"), 20)
        label = f"Switching to {target} mode" if target else "Switching mode"
        summary = target
    elif name == "quiz.generate":
        label = "Drafting quiz questions"
    elif name == "ask_user":
        label = "Asking you a question"
        summary = _clip(args.get("question"), 120)
    elif name in _PROPOSE_LABELS:
        label = _PROPOSE_LABELS[name]
    else:
        label = f"Using {_clip(name, 60)}"
    if not summary:
        parts = [
            f"{key}: {_clip(args[key], 60)}"
            for key in _SAFE_ARG_KEYS
            if isinstance(args.get(key), (str, int, float)) and not isinstance(args.get(key), bool)
        ]
        summary = ", ".join(parts)
    return {
        "label": _clip(label, LABEL_CHARS),
        "kind": kind,
        "args": redact_text(_clip(summary, ARGS_CHARS), limit=ARGS_CHARS),
    }


def summarize_result(name: str, ok: bool, content: str = "") -> str:
    """One short line about what a tool did. Built from the name, the outcome and a count only."""
    if not ok:
        return "Could not complete"
    if name == "lesson.search":
        try:
            body = json.loads(content)
            matches = body.get("matches", body.get("results")) if isinstance(body, dict) else None
        except ValueError:
            matches = None
        if isinstance(matches, list):
            count = len(matches)
            return f"{count} passage{'s' if count != 1 else ''} found"
        return "No passages found"
    return _RESULT_SUMMARIES.get(name, "Done")


class Narrator:
    """Turns loop activity into ordered platform events. All methods are synchronous."""

    #: Text batching: a chunk goes out at once when the last one is older than this, or the
    #: pending text is longer than ``FLUSH_CHARS``. A burst becomes one event, not one per token.
    FLUSH_SECONDS = 0.15
    FLUSH_CHARS = 400
    MAX_EVENT_CHARS = 2000
    #: Reasoning can be very long; the timeline needs the gist, not a transcript.
    THINKING_CAP = 20000

    def __init__(self, emit: Any = None, *, context: dict | None = None, clock=time.monotonic):
        self._emit = emit
        self._context = context
        self._clock = clock
        self._kind: str | None = None
        self._pending: list[str] = []
        self._pending_chars = 0
        self._last_flush: float | None = None
        self._thinking_sent = 0
        self._calls = 0

    # -- plumbing -------------------------------------------------------------------------

    def _send(self, event_type: str, payload: dict[str, Any]) -> None:
        if self._emit is None:
            return
        try:
            self._emit(event_type, payload)
        except Exception:
            # Event delivery is best effort; it never fails the task.
            return None

    def flush(self) -> None:
        """Send any batched text now. Called before every other event and at the end of a run."""
        if not self._pending:
            return
        kind, text = self._kind or "content_delta", "".join(self._pending)
        self._pending, self._pending_chars, self._kind = [], 0, None
        if kind == "thinking":
            text = text[: max(0, self.THINKING_CAP - self._thinking_sent)]
            self._thinking_sent += len(text)
            text = redact_text(text, limit=len(text) + 1)
        for start in range(0, len(text), self.MAX_EVENT_CHARS):
            self._send(kind, {"text": text[start : start + self.MAX_EVENT_CHARS]})
        self._last_flush = self._clock()

    def text(self, kind: str, text: str) -> None:
        if not text or self._emit is None:
            return
        if self._kind not in (None, kind):
            self.flush()
        self._kind = kind
        self._pending.append(text)
        self._pending_chars += len(text)
        now = self._clock()
        if (
            self._last_flush is None
            or now - self._last_flush >= self.FLUSH_SECONDS
            or self._pending_chars >= self.FLUSH_CHARS
        ):
            self.flush()

    def event(self, event_type: str, payload: dict[str, Any]) -> None:
        self.flush()
        self._send(event_type, payload)

    # -- what the loop reports -----------------------------------------------------------

    def stream_event(self, event: StreamEvent) -> None:
        """One event from the loop's own stream: reasoning, answer text, a protocol retry."""
        kind = event.type
        if kind == StreamEventType.THINKING:
            self.text("thinking", _THINK_TAG.sub("", event.content or ""))
        elif kind == StreamEventType.CONTENT:
            self.text("content_delta", event.content or "")
        elif kind == StreamEventType.PROGRESS and event.metadata.get("trace_kind") == "warning":
            self.status("protocol_retry", event.content or "Retrying.")

    def status(self, code: str, text: str, **extra: Any) -> None:
        self.event("status", {"code": code, "text": _clip(text, SUMMARY_CHARS), **extra})

    def call_started(self, call_id: Any, name: str, args: dict[str, Any]) -> dict[str, Any]:
        self._calls += 1
        ident = _clip(call_id, 64) or f"call-{self._calls}"
        self.event(
            "tool_call",
            {"call_id": ident, "name": name, **describe_call(name, args, self._context)},
        )
        return {"call_id": ident, "name": name, "started": self._clock()}

    def call_finished(self, token: dict[str, Any], ok: bool, content: str = "") -> None:
        self.event(
            "tool_result",
            {
                "call_id": token["call_id"],
                "name": token["name"],
                "ok": bool(ok),
                "summary": _clip(summarize_result(token["name"], ok, content), SUMMARY_CHARS),
                "duration_ms": max(0, int((self._clock() - token["started"]) * 1000)),
            },
        )

    def call_rejected(self, call_id: Any, name: str, summary: str) -> None:
        """A call that never ran (not allowed here, bad arguments): shown, and marked failed."""
        token = self.call_started(call_id, name, {})
        self.event(
            "tool_result",
            {
                "call_id": token["call_id"],
                "name": name,
                "ok": False,
                "summary": _clip(summary, SUMMARY_CHARS),
                "duration_ms": 0,
            },
        )


class NarratingBus(StreamBus):
    """The loop's stream bus, wired straight to a :class:`Narrator`.

    The loop emits into it inline, so reasoning, answer text and the host's tool events reach the
    narrator in the order they happened. There are no subscribers and no history.
    """

    def __init__(self, narrator: Narrator) -> None:
        super().__init__(max_history=0)
        self._narrator = narrator

    async def emit(self, event: StreamEvent) -> None:
        self._narrator.stream_event(event)


class DeltaGuard:
    """Refuses a ``thinking`` or ``content_delta`` chunk that completes a protected secret.

    ``append_event`` rejects an event whose own text holds a secret. A reply streamed in pieces
    can spread one across several events, so this keeps the tail of what was already sent and
    checks each new chunk against tail + chunk. Once a stream trips it, it stays closed.
    """

    TYPES = ("thinking", "content_delta")

    def __init__(self, secrets=()):
        self._secrets = [secret for secret in secrets if secret]
        self._tails: dict[str, str] = {}
        self._closed: set[str] = set()
        self._keep = max((len(secret) for secret in self._secrets), default=1) - 1

    def allows(self, event_type: str, payload: dict[str, Any]) -> bool:
        if event_type not in self.TYPES:
            return True
        if event_type in self._closed:
            return False
        window = self._tails.get(event_type, "") + str((payload or {}).get("text") or "")
        if any(secret in window for secret in self._secrets):
            self._closed.add(event_type)
            return False
        self._tails[event_type] = window[-self._keep :] if self._keep > 0 else ""
        return True
