"""The ``ui.render`` tool: one validated A2UI surface, built from the shipped catalog.

The model writes A2UI 1.0 operations as JSONL; :mod:`mytutoros.platform.agent.a2ui` checks every
operation, component and parameter against ``docs/contracts/a2ui-standard-catalog.json`` and this
tool returns the validated payload. A rejection comes back as a normal failed tool result naming
the component or parameter, so the model can fix the surface instead of the turn erroring.

Mounted only when ``PLATFORM_AGENT_A2UI_ENABLED`` is true (see ``build_agent_tools``): the
renderer that draws a surface and the stored replay land separately, so until then a learner
turn has one more tool in the allowlist and nothing else changes.
"""

from __future__ import annotations

import json
from typing import Any

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult

from ..a2ui import DEFAULT_LIMITS, Limits, SurfacePayload, validate_surface

TOOL_NAME = "ui.render"
A2UI_TOOL_NAMES = frozenset({TOOL_NAME})

_DESCRIPTION = (
    "Draw one A2UI surface in the chat: a small dashboard, table, chart, card or step list "
    "built only from the app's component catalog. Pass A2UI 1.0 operations, one JSON object per "
    'line: first {"version":"1.0","createSurface":{"surfaceId":"...","components":[...]}}, then '
    "updateComponents or updateDataModel lines for the same surface. Every component needs an "
    "id and a component name the catalog declares; unknown names, unknown parameters, a wrong "
    "value type and an oversized payload are rejected with the reason, so fix it and retry once "
    f"or answer in prose. At most {DEFAULT_LIMITS.max_operations} operations, "
    f"{DEFAULT_LIMITS.max_components} components and {DEFAULT_LIMITS.max_bytes} bytes."
)


class SurfaceRenderTool(BaseTool):
    """Validates the model's surface and returns the payload a stored turn replays."""

    def __init__(
        self,
        catalog_path: str | None = None,
        limits: Limits | None = None,
    ) -> None:
        self.catalog_path = catalog_path
        self.limits = limits or DEFAULT_LIMITS
        #: The last accepted surface, for the server path that stores and replays it.
        self.last_payload: SurfacePayload | None = None

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(
            name=TOOL_NAME,
            description=_DESCRIPTION,
            raw_parameters={
                "type": "object",
                "properties": {
                    "operations": {
                        "type": "string",
                        "description": (
                            "A2UI 1.0 operations, one JSON object per line. The first line is "
                            "createSurface; updateComponents lines add or replace components "
                            "by id."
                        ),
                    },
                },
                "required": ["operations"],
                "additionalProperties": False,
            },
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        result = validate_surface(
            kwargs.get("operations"),
            catalog_path=self.catalog_path,
            limits=self.limits,
        )
        if not result.ok:
            rejection = result.rejection
            return ToolResult(
                content=f"Surface rejected ({rejection.code}): {rejection.message}",
                success=False,
            )
        self.last_payload = result.payload
        return ToolResult(
            content=json.dumps(
                result.payload.as_dict(),
                ensure_ascii=False,
                separators=(",", ":"),
            )
        )


__all__ = ["A2UI_TOOL_NAMES", "SurfaceRenderTool", "TOOL_NAME"]
