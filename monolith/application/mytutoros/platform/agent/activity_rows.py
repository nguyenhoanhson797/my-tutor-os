"""The timeline rows of one stored turn, reduced on the server from the turn's event log.

The live chat reduces the same events in the browser (``web/shared/chat/activity.ts``). A lesson
thread read reduces them here instead, so the thread payload carries each turn's rows and a reload
needs no read of the event log per turn. ``activity_rows`` mirrors ``applyActivityEvent`` for the
four types a row is drawn from. Every other type is not a row and is skipped, as the browser skips
it.

Rows are returned in the wire's snake_case: ``call_id`` and ``duration_ms``. The browser maps them
back to its own row shape when it reads a thread.
"""

import math
from typing import Any

#: The event types a timeline row is drawn from. A thread read takes exactly these from a turn's log.
ACTIVITY_TYPES = ("tool_call", "tool_result", "thinking", "status")

#: The same caps the browser reducer applies, so a stored row reads the same as a live one.
MAX_ARGS = 200
MAX_SUMMARY = 240
MAX_TEXT = 4000

TOOL_KINDS = frozenset({"read", "search", "skill", "memory", "propose", "mode", "ask", "other"})
BUILD_CODE_PREFIX = "course_build."
BUILD_ROW_CODE = "course_build"


def build_row_text(code: str) -> str:
    """The row's line for a course build code. The build runs until it reports a finish."""
    if code == f"{BUILD_CODE_PREFIX}done":
        return "Course built"
    if code == f"{BUILD_CODE_PREFIX}cancelled":
        return "Course build cancelled"
    return "Building your course"


def _string(value: Any, limit: int = 0) -> str:
    if not isinstance(value, str):
        return ""
    trimmed = value.strip()
    return trimmed[:limit] if limit > 0 else trimmed


def _raw_string(value: Any, limit: int = MAX_TEXT) -> str:
    return value[:limit] if isinstance(value, str) else ""


def _tool_kind(value: Any) -> str:
    return value if isinstance(value, str) and value in TOOL_KINDS else "other"


def _duration(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value) or value < 0:
        return None
    return math.floor(value + 0.5)


def _call(items: list[dict[str, Any]], seq: int, payload: dict[str, Any]) -> None:
    name = _string(payload.get("name"))
    label = _string(payload.get("label")) or name
    if not label:
        return
    call_id = _string(payload.get("call_id")) or f"call:{seq}"
    items.append(
        {
            "type": "tool",
            "key": call_id,
            "call_id": call_id,
            "name": name,
            "label": label,
            "kind": _tool_kind(payload.get("kind")),
            "args": _string(payload.get("args"), MAX_ARGS),
            "status": "running",
            "summary": "",
            "duration_ms": None,
        }
    )


def _result(items: list[dict[str, Any]], seq: int, payload: dict[str, Any]) -> None:
    call_id = _string(payload.get("call_id"))
    summary = _string(payload.get("summary"), MAX_SUMMARY)
    # Only an explicit false is a failure: a payload that omits `ok` did not say it failed.
    status = "failed" if payload.get("ok") is False else "ok"
    duration = _duration(payload.get("duration_ms"))
    called = next(
        (
            item
            for item in items
            if item["type"] == "tool" and call_id and item["call_id"] == call_id
        ),
        None,
    )
    if called is not None:
        called["status"] = status
        called["summary"] = summary or called["summary"]
        called["duration_ms"] = duration if duration is not None else called["duration_ms"]
        return
    # A result with no call in this log still happened: it is its own finished row.
    name = _string(payload.get("name"))
    if not name and not summary:
        return
    key = call_id or f"result:{seq}"
    items.append(
        {
            "type": "tool",
            "key": key,
            "call_id": key,
            "name": name,
            "label": name,
            "kind": "other",
            "args": "",
            "status": status,
            "summary": summary,
            "duration_ms": duration,
        }
    )


def _thinking(items: list[dict[str, Any]], seq: int, payload: dict[str, Any]) -> None:
    chunk = _raw_string(payload.get("text"))
    if not chunk.strip():
        return
    last = items[-1] if items else None
    # Chunks of one reasoning run are one block, not one block per token.
    if last is not None and last["type"] == "thinking":
        last["text"] = (last["text"] + chunk)[: MAX_TEXT * 4]
        return
    items.append({"type": "thinking", "key": f"thinking:{seq}", "text": chunk})


def _build(items: list[dict[str, Any]], seq: int, code: str) -> None:
    # A course build reports many codes. The timeline keeps one row for the whole build, updated in
    # place, and the build panel carries the detail.
    text = build_row_text(code)
    index = next(
        (
            position
            for position, item in enumerate(items)
            if item["type"] == "status" and item["code"] == BUILD_ROW_CODE
        ),
        None,
    )
    if index is None:
        items.append(
            {
                "type": "status",
                "key": f"status:{BUILD_ROW_CODE}:{seq}",
                "code": BUILD_ROW_CODE,
                "text": text,
            }
        )
        return
    items[index]["text"] = text


def _status(items: list[dict[str, Any]], seq: int, payload: dict[str, Any]) -> None:
    code = _string(payload.get("code"))
    text = _string(payload.get("text"))
    if not code and not text:
        return
    if code.startswith(BUILD_CODE_PREFIX):
        _build(items, seq, code)
        return
    last = items[-1] if items else None
    if (
        last is not None
        and last["type"] == "status"
        and last["code"] == code
        and last["text"] == text
    ):
        return
    items.append({"type": "status", "key": f"status:{seq}", "code": code, "text": text})


def activity_rows(events: list[tuple[int, str, Any]]) -> list[dict[str, Any]]:
    """The timeline rows of one turn's log, given as ``(seq, type, payload)`` in seq order.

    Events of other types, and payloads that are not objects, produce no row. The result is the
    list a thread payload carries under ``activity``; an empty list means the turn had no rows.
    """
    items: list[dict[str, Any]] = []
    for seq, event_type, payload in events:
        body = payload if isinstance(payload, dict) else {}
        if event_type == "tool_call":
            _call(items, seq, body)
        elif event_type == "tool_result":
            _result(items, seq, body)
        elif event_type == "thinking":
            _thinking(items, seq, body)
        elif event_type == "status":
            _status(items, seq, body)
    return items


__all__ = ["ACTIVITY_TYPES", "activity_rows", "build_row_text"]
