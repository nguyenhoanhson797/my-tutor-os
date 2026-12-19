"""Bounded clipping of *old* tool results in one run's message history.

A tool result can be an entire lesson, an outline or a search payload, and the loop appends every
result to a history it re-sends on each model call. The history is append-only, so without a bound
the prompt grows by one payload per step until the run ends.

This module keeps the shape of the conversation and trims only the *content* of tool messages that
are several steps old:

* the system message, the first user message and every message of the newest tool-call batch are
  never touched, so the run keeps its instructions and what the model is currently working on;
* the last :data:`TOOL_RESULT_KEEP_RECENT` tool results are kept verbatim, so the model can still
  read what it just fetched;
* older results become a one-line marker that names the tool and the number of characters removed,
  and the oldest become a shorter stub - both tell the model it can call the tool again.

The pass is deterministic and idempotent: it decides from message order alone, and a message that
already carries the marker is left as it is, so re-sending the prefix yields the same bytes.
Behaviour is unchanged for a run that stays under the thresholds.
"""

from __future__ import annotations

from typing import Any

#: Tool results kept verbatim. Six covers a typical build or teach run's working set.
TOOL_RESULT_KEEP_RECENT = 6
#: Of the older results, this many keep a marker with the removed size; the rest get a stub.
TOOL_RESULT_MARKER_RECENT = 6
#: Every clipped body starts with this, which is also how a repeat pass recognises its own work.
CLIPPED_PREFIX = "[clipped tool result]"

_MARKER = (
    CLIPPED_PREFIX + " {name}: {chars:,} characters removed; it was several steps old. "
    "Call the tool again if you still need it."
)
_STUB = CLIPPED_PREFIX + " {name}: removed as too old. Call the tool again if you still need it."


def _tool_name(message: dict[str, Any]) -> str:
    name = message.get("name")
    return str(name) if isinstance(name, str) and name else "tool"


def _current_batch(messages: list[dict[str, Any]]) -> range:
    """Index range of the newest assistant tool-call batch and its tool replies.

    Those messages are the round the model is working on, so they are never clipped, even when a
    round issues more calls than :data:`TOOL_RESULT_KEEP_RECENT`.
    """
    start: int | None = None
    for index in range(len(messages) - 1, -1, -1):
        message = messages[index]
        if message.get("role") == "assistant" and message.get("tool_calls"):
            start = index
            break
    return range(start, len(messages)) if start is not None else range(len(messages), len(messages))


def clip_old_tool_results(
    messages: list[dict[str, Any]],
    *,
    keep_recent: int = TOOL_RESULT_KEEP_RECENT,
    marker_recent: int = TOOL_RESULT_MARKER_RECENT,
) -> int:
    """Clip the content of old tool messages in place; return how many were changed.

    ``messages`` is the live history the loop re-sends, mutated the way the host's
    ``before_iteration`` hook is documented to mutate it. Only ``role="tool"`` messages with a
    plain string body are considered; anything else (system, user, assistant, multimodal content,
    an already clipped body) is left alone.
    """
    keep = max(0, int(keep_recent))
    markers = max(0, int(marker_recent))
    protected = _current_batch(messages)
    candidates = [
        index
        for index, message in enumerate(messages)
        if message.get("role") == "tool"
        and index not in protected
        and isinstance(message.get("content"), str)
        and message["content"]
        and not message["content"].startswith(CLIPPED_PREFIX)
    ]
    # The newest ``keep`` results keep their body; the ones before them are clipped oldest last.
    older = candidates[: max(0, len(candidates) - keep)]
    changed = 0
    for position, index in enumerate(older):
        message = messages[index]
        body = message["content"]
        template = _MARKER if position >= len(older) - markers else _STUB
        message["content"] = template.format(name=_tool_name(message), chars=len(body))
        changed += 1
    return changed


__all__ = [
    "CLIPPED_PREFIX",
    "TOOL_RESULT_KEEP_RECENT",
    "TOOL_RESULT_MARKER_RECENT",
    "clip_old_tool_results",
]
