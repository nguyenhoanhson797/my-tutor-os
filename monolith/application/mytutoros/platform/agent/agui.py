"""AG-UI 1.0 translation of one platform task's event log.

The log is the truth. This module never calls a model and never decides what a run may do: it
reads ``platform_agent_events`` rows that ``Narrator`` and ``append_event`` already redacted and
capped, and produces the events an AG-UI client (the CopilotKit runtime, or any AG-UI client)
expects.

Translation is deterministic. ``translate()`` is a function of the rows, and every id derives from
``(task_id, seq)``, so replaying the same log produces byte-identical events and a client that
reconnects never duplicates a message. ``Translator`` is the incremental form the SSE route uses;
both share the same code.

Mapping (platform -> AG-UI):

==============================  =========================================================
``content_delta``               ``TEXT_MESSAGE_START`` then ``TEXT_MESSAGE_CONTENT``
``content`` (final text)        closes the streamed message. A final text that is not an
                                extension of what streamed (redaction or a capped delta) gets
                                its own message instead of a silent mismatch.
``thinking``                    ``REASONING_START``, ``REASONING_MESSAGE_START``,
                                ``REASONING_MESSAGE_CONTENT``, ``REASONING_MESSAGE_END``,
                                ``REASONING_END``
``tool_call``                   ``TOOL_CALL_START`` + ``TOOL_CALL_ARGS`` with the display
                                label/kind/summary (never the raw arguments)
``tool_result``                 ``TOOL_CALL_RESULT`` + ``TOOL_CALL_END``
``status``, ``navigate``,       ``CUSTOM`` with ``name`` = the platform type and ``value`` =
``proposal``, ``remembered``,    the payload unchanged
``quiz``, ``quiz_result``,
``ask_user``, unknown types
``error``                       ``CUSTOM "error"`` always; ``RUN_ERROR`` only when the log
                                ends without a ``done``
``done``                        ``RUN_FINISHED``
==============================  =========================================================

CUSTOM is deliberate: AG-UI has no course, lesson, quiz or proposal, and inventing a state model
for them here would put product semantics in a transport adapter. The renderer decides. An A2UI
surface (item 69) will travel the same way, as ``CUSTOM "a2ui"``.

A stream that hits its wall-clock cap ends with ``RUN_ERROR code="stream_timeout"`` rather than a
false ``RUN_FINISHED``: the run is not over, and the client should attach again.
"""

from __future__ import annotations

import json
import time
from typing import Any, Iterable, Iterator

from mytutoros.platform.errors import PlatformError

from .events import STREAM_HEARTBEAT_SECONDS, STREAM_MAX_SECONDS, STREAM_POLL_SECONDS

RUN_STARTED = "RUN_STARTED"
RUN_FINISHED = "RUN_FINISHED"
RUN_ERROR = "RUN_ERROR"
TEXT_MESSAGE_START = "TEXT_MESSAGE_START"
TEXT_MESSAGE_CONTENT = "TEXT_MESSAGE_CONTENT"
TEXT_MESSAGE_END = "TEXT_MESSAGE_END"
REASONING_START = "REASONING_START"
REASONING_MESSAGE_START = "REASONING_MESSAGE_START"
REASONING_MESSAGE_CONTENT = "REASONING_MESSAGE_CONTENT"
REASONING_MESSAGE_END = "REASONING_MESSAGE_END"
REASONING_END = "REASONING_END"
TOOL_CALL_START = "TOOL_CALL_START"
TOOL_CALL_ARGS = "TOOL_CALL_ARGS"
TOOL_CALL_END = "TOOL_CALL_END"
TOOL_CALL_RESULT = "TOOL_CALL_RESULT"
CUSTOM = "CUSTOM"

#: Platform event types that have no AG-UI equivalent; they ride CUSTOM with their payload.
_CUSTOM_TYPES = frozenset(
    {
        "status",
        "navigate",
        "proposal",
        "remembered",
        "quiz",
        "quiz_result",
        "ask_user",
    }
)

#: Wall-clock cap for one attach. The protocol has no resume, so the client attaches again.
MAX_ATTACH_SECONDS = STREAM_MAX_SECONDS


def _custom(name: str, value: Any) -> dict[str, Any]:
    return {"type": CUSTOM, "name": name, "value": value}


def _error_message(payload: dict[str, Any]) -> str:
    """A message safe to show: it names the reason or the code, never a payload body."""
    for key in ("reason", "code"):
        value = payload.get(key)
        if isinstance(value, str) and value:
            return value
    return "The run failed."


class Translator:
    """Incremental translation of one task's rows into AG-UI events.

    ``feed`` takes rows in ``seq`` order and returns the events they produce; ``finish`` closes
    any open message and emits the single terminal event. Ids are derived from the sequence
    number of the row that opened the message, so they survive a replay unchanged.
    """

    def __init__(self, task_id: Any, thread_id: Any = None) -> None:
        self.task_id = str(task_id)
        self.thread_id = str(thread_id) if thread_id else self.task_id
        self._started = False
        self._terminal = False
        self._text_id: str | None = None
        self._text_seen: list[str] = []
        self._reasoning_id: str | None = None
        self._open_calls: dict[str, str] = {}
        self._saw_error: dict[str, Any] | None = None
        self._saw_done = False

    # -- lifecycle -----------------------------------------------------------------------

    def start(self) -> list[dict[str, Any]]:
        if self._started:
            return []
        self._started = True
        return [
            {"type": RUN_STARTED, "threadId": self.thread_id, "runId": self.task_id},
        ]

    def _close_text(self) -> list[dict[str, Any]]:
        if self._text_id is None:
            return []
        message_id, self._text_id = self._text_id, None
        self._text_seen = []
        return [{"type": TEXT_MESSAGE_END, "messageId": message_id}]

    def _close_reasoning(self) -> list[dict[str, Any]]:
        if self._reasoning_id is None:
            return []
        message_id, self._reasoning_id = self._reasoning_id, None
        return [
            {"type": REASONING_MESSAGE_END, "messageId": message_id},
            {"type": REASONING_END, "messageId": message_id},
        ]

    def finish(self, *, timed_out: bool = False) -> list[dict[str, Any]]:
        if self._terminal:
            return []
        events = self._close_open()
        self._terminal = True
        if timed_out:
            events.append(
                {
                    "type": RUN_ERROR,
                    "message": "The stream reached its time limit; attach again.",
                    "code": "stream_timeout",
                }
            )
        elif self._saw_error is not None and not self._saw_done:
            events.append(
                {
                    "type": RUN_ERROR,
                    "message": _error_message(self._saw_error),
                    "code": str(self._saw_error.get("code") or "error"),
                }
            )
        else:
            events.append({"type": RUN_FINISHED, "threadId": self.thread_id, "runId": self.task_id})
        return events

    def fail(self, code: str, message: str | None = None) -> list[dict[str, Any]]:
        """End the stream with RUN_ERROR after closing whatever is open.

        A run whose stream opened must end with a terminal event, even when the reader lost
        access mid-run: a silent close is a truncated run to the client, not a finished one.
        """
        if self._terminal:
            return []
        events = self._close_open()
        self._terminal = True
        events.append({"type": RUN_ERROR, "message": message or code, "code": code})
        return events

    def _close_open(self) -> list[dict[str, Any]]:
        events = self._close_text() + self._close_reasoning()
        events += [
            {"type": TOOL_CALL_END, "toolCallId": tool_call_id}
            for tool_call_id in self._open_calls.values()
        ]
        self._open_calls.clear()
        return events

    # -- one row -------------------------------------------------------------------------

    def feed(self, rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        for row in rows:
            if self._terminal:
                break
            events += self._row(row)
        return events

    def _row(self, row: dict[str, Any]) -> list[dict[str, Any]]:
        kind = str(row.get("type") or "")
        payload = row.get("payload")
        if not isinstance(payload, dict):
            payload = {}
        seq = row.get("seq")

        if kind == "done":
            self._saw_done = True
            self._terminal = True
            events = self._close_open()
            events.append({"type": RUN_FINISHED, "threadId": self.thread_id, "runId": self.task_id})
            return events

        if kind == "thinking":
            return self._thinking(seq, payload)
        return self._close_reasoning() + self._answer_or_event(kind, seq, payload)

    def _thinking(self, seq: Any, payload: dict[str, Any]) -> list[dict[str, Any]]:
        text = payload.get("text")
        if not isinstance(text, str) or not text:
            return []
        events: list[dict[str, Any]] = []
        if self._reasoning_id is None:
            self._reasoning_id = f"{self.task_id}:r{seq}"
            events.append({"type": REASONING_START, "messageId": self._reasoning_id})
            events.append(
                {
                    "type": REASONING_MESSAGE_START,
                    "messageId": self._reasoning_id,
                    "role": "reasoning",
                }
            )
        events.append(
            {
                "type": REASONING_MESSAGE_CONTENT,
                "messageId": self._reasoning_id,
                "delta": text,
            }
        )
        return events

    def _answer_or_event(
        self, kind: str, seq: Any, payload: dict[str, Any]
    ) -> list[dict[str, Any]]:
        if kind == "content_delta":
            return self._delta(seq, payload)
        if kind == "content":
            return self._final_text(seq, payload)
        if kind == "tool_call":
            return self._tool_call(seq, payload)
        if kind == "tool_result":
            return self._tool_result(seq, payload)
        if kind == "error":
            self._saw_error = payload
            return [_custom("error", payload)]
        if kind in _CUSTOM_TYPES:
            return [_custom(kind, payload)]
        # Forward compatible: a type this translator does not know is still visible to the client
        # instead of being dropped, and it can never be mistaken for answer text.
        return [_custom(kind or "unknown", payload)]

    def _delta(self, seq: Any, payload: dict[str, Any]) -> list[dict[str, Any]]:
        text = payload.get("text")
        if not isinstance(text, str) or not text:
            return []
        events: list[dict[str, Any]] = []
        if self._text_id is None:
            self._text_id = f"{self.task_id}:m{seq}"
            events.append(
                {"type": TEXT_MESSAGE_START, "messageId": self._text_id, "role": "assistant"}
            )
        self._text_seen.append(text)
        events.append({"type": TEXT_MESSAGE_CONTENT, "messageId": self._text_id, "delta": text})
        return events

    def _final_text(self, seq: Any, payload: dict[str, Any]) -> list[dict[str, Any]]:
        text = payload.get("text")
        if not isinstance(text, str) or not text:
            return self._close_text()
        streamed = "".join(self._text_seen)
        if self._text_id is not None:
            events: list[dict[str, Any]] = []
            if text == streamed:
                return self._close_text()
            if text.startswith(streamed):
                remainder = text[len(streamed) :]
                if remainder:
                    events.append(
                        {
                            "type": TEXT_MESSAGE_CONTENT,
                            "messageId": self._text_id,
                            "delta": remainder,
                        }
                    )
                return events + self._close_text()
            # The final text is not an extension of the deltas (redaction, a dropped chunk, a
            # capped stream). Close what streamed and show the authoritative text as its own
            # message rather than leaving a mismatch on screen.
            events += self._close_text()
            return events + self._whole_message(seq, text)
        return self._whole_message(seq, text)

    def _whole_message(self, seq: Any, text: str) -> list[dict[str, Any]]:
        message_id = f"{self.task_id}:m{seq}"
        return [
            {"type": TEXT_MESSAGE_START, "messageId": message_id, "role": "assistant"},
            {"type": TEXT_MESSAGE_CONTENT, "messageId": message_id, "delta": text},
            {"type": TEXT_MESSAGE_END, "messageId": message_id},
        ]

    def _call_id(self, seq: Any, payload: dict[str, Any]) -> str:
        raw = payload.get("call_id")
        suffix = str(raw) if isinstance(raw, str) and raw else str(seq)
        return f"{self.task_id}:t{suffix}"

    def _tool_call(self, seq: Any, payload: dict[str, Any]) -> list[dict[str, Any]]:
        tool_call_id = self._call_id(seq, payload)
        name = str(payload.get("name") or "tool")
        events: list[dict[str, Any]] = []
        if tool_call_id not in self._open_calls:
            self._open_calls[tool_call_id] = tool_call_id
            start: dict[str, Any] = {
                "type": TOOL_CALL_START,
                "toolCallId": tool_call_id,
                "toolCallName": name,
            }
            if self._text_id is not None:
                start["parentMessageId"] = self._text_id
            events.append(start)
        display = {
            key: payload[key]
            for key in ("label", "kind", "args")
            if isinstance(payload.get(key), str) and payload.get(key)
        }
        if display:
            events.append(
                {
                    "type": TOOL_CALL_ARGS,
                    "toolCallId": tool_call_id,
                    "delta": json.dumps(display, ensure_ascii=False, sort_keys=True),
                }
            )
        return events

    def _tool_result(self, seq: Any, payload: dict[str, Any]) -> list[dict[str, Any]]:
        tool_call_id = self._call_id(seq, payload)
        name = str(payload.get("name") or "tool")
        events: list[dict[str, Any]] = []
        if tool_call_id not in self._open_calls:
            # A result without a recorded call still reaches the client, as a complete pair.
            self._open_calls[tool_call_id] = tool_call_id
            events.append(
                {
                    "type": TOOL_CALL_START,
                    "toolCallId": tool_call_id,
                    "toolCallName": name,
                }
            )
        result: dict[str, Any] = {
            "type": TOOL_CALL_RESULT,
            "messageId": f"{self.task_id}:tm{seq}",
            "toolCallId": tool_call_id,
            "content": str(payload.get("summary") or ""),
            "role": "tool",
        }
        metadata = {
            key: payload[key]
            for key in ("ok", "duration_ms")
            if isinstance(payload.get(key), (bool, int, float))
        }
        if metadata:
            result["metadata"] = metadata
        events.append(result)
        events.append({"type": TOOL_CALL_END, "toolCallId": tool_call_id})
        self._open_calls.pop(tool_call_id, None)
        return events


def translate(
    task_id: Any,
    rows: Iterable[dict[str, Any]],
    *,
    thread_id: Any = None,
    timed_out: bool = False,
) -> list[dict[str, Any]]:
    """The whole stream for one recorded log, as a list of AG-UI events."""
    translator = Translator(task_id, thread_id)
    events = translator.start()
    events += translator.feed(rows)
    events += translator.finish(timed_out=timed_out)
    return events


def encode(event: dict[str, Any]) -> str:
    """One AG-UI event as an SSE frame. AG-UI's HTTP transport reads ``data:`` only."""
    return f"data: {json.dumps(event, ensure_ascii=False, sort_keys=True)}\n\n"


def heartbeat() -> str:
    """A comment frame: proxies and browsers keep an idle stream open, clients ignore it."""
    return ": keep-alive\n\n"


def frames(
    read_page,
    task_id: Any,
    *,
    thread_id: Any = None,
    after_seq: int = 0,
    max_seconds: float = MAX_ATTACH_SECONDS,
    poll_seconds: float = STREAM_POLL_SECONDS,
    heartbeat_seconds: float = STREAM_HEARTBEAT_SECONDS,
    sleep=time.sleep,
    monotonic=time.monotonic,
) -> Iterator[str]:
    """Tail one task's log and yield AG-UI SSE frames until the run is final or time is up.

    ``read_page(after_seq)`` returns one ``list_events`` page and opens its own short
    transaction, exactly like the platform SSE route. It raises ``PlatformError`` when the
    membership changed under the stream; the caller ends the response and the client attaches
    again.
    """
    translator = Translator(task_id, thread_id)
    for event in translator.start():
        yield encode(event)
    cursor = max(0, after_seq)
    started = monotonic()
    last_write = started
    while True:
        try:
            page = read_page(cursor)
        except PlatformError as error:
            # Access changed under the stream. The run already opened, so it must close with
            # RUN_ERROR rather than an unannounced truncation; the next attach gets the refusal
            # as JSON, exactly like the SSE route.
            for event in translator.fail(error.code, error.message):
                yield encode(event)
            return
        for event in translator.feed(page["events"]):
            yield encode(event)
        cursor = page["next_seq"]
        if page["done"]:
            for event in translator.finish():
                yield encode(event)
            return
        now = monotonic()
        if page["events"]:
            last_write = now
        elif now - last_write >= heartbeat_seconds:
            yield heartbeat()
            last_write = now
        if now - started >= max_seconds:
            for event in translator.finish(timed_out=True):
                yield encode(event)
            return
        sleep(poll_seconds)
