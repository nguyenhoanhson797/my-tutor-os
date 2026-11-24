"""``app.open``: offer the person a button to a course they edit, or a learning path they own.

The tool never moves the page. The server resolves the id (the access check and the title come
from there, never from the model), the target is recorded on the turn, and a ``navigate`` event
tells the chat to draw a button the person can press. The tool gets its ``emit`` from the run's
shared host, so every engine that runs it emits the same event.
"""

from __future__ import annotations

import json

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult
from mytutoros.platform.errors import PlatformError

from ..navigation import TARGET_KINDS

NOT_AVAILABLE = "That is not available to this person. Do not guess another id."
MISSING = "app.open needs kind (course or path) and the id of one of their own."


class AppOpenTool(BaseTool):
    def __init__(self, access=None, emit=None, recorder=None):
        self.access = access
        self.emit = emit
        self.recorder = recorder

    def get_definition(self):
        return ToolDefinition(
            name="app.open",
            description=(
                "Offer the person a button that opens a course they are building or a learning "
                "path they own. It does not move the page; they press the button. Use the id from "
                "the context or from an accepted result."
            ),
            raw_parameters={
                "type": "object",
                "properties": {
                    "kind": {
                        "type": "string",
                        "enum": list(TARGET_KINDS),
                        "description": "course or path",
                    },
                    "id": {"type": "string", "description": "The course or path id"},
                },
                "required": ["kind", "id"],
                "additionalProperties": False,
            },
        )

    async def execute(self, **kwargs):
        kind = str(kwargs.get("kind") or "").strip().lower()
        raw_id = str(kwargs.get("id") or "").strip()
        if kind not in TARGET_KINDS or not raw_id:
            return ToolResult(content=MISSING, success=False)
        if self.access is None:
            return ToolResult(content=NOT_AVAILABLE, success=False)
        try:
            target = self.access(kind, raw_id)
        except PlatformError:
            return ToolResult(content=NOT_AVAILABLE, success=False)
        if self.recorder is not None:
            self.recorder.add(target)
        if self.emit is not None:
            self.emit("navigate", dict(target))
        return ToolResult(
            content=json.dumps(
                {
                    "opened": True,
                    "kind": target["kind"],
                    "id": target["id"],
                    "title": target["title"],
                    "next": "The person can press the button in the chat.",
                },
                ensure_ascii=False,
            )
        )
