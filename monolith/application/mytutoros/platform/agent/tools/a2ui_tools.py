"""The ``ui.render`` tool: one validated A2UI surface, built from the shipped catalog.

The model writes A2UI 1.0 operations as JSONL; :mod:`mytutoros.platform.agent.a2ui` checks every
operation, component and property against the catalog packaged at
``mytutoros/platform/agent/a2ui-standard-catalog.json``, applies
the read-only policy from the threat review, and this tool returns the validated payload. A
rejection comes back as a normal failed tool result naming the thing, so the model can fix the
surface instead of the turn erroring.

The surface id and the allowlists are the server's, never the model's: ``surface_id`` is minted by
the turn's persistence layer and replaces whatever the model wrote, and a link, image or lesson
action is only accepted when it names something this turn already resolved.

Mounted only when ``PLATFORM_AGENT_A2UI_ENABLED`` is true (see ``build_agent_tools``). On that
path the turn stores the accepted payload under ``output["ui"]`` (:mod:`..surfaces`) and a reload
returns it with the reply; while the flag is off the tool is not built and a turn's output shape
is what it was.
"""

from __future__ import annotations

from collections.abc import Iterable
import json
from typing import Any

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult

from ..a2ui import DEFAULT_LIMITS, Limits, SurfacePayload, validate_surface
from ..surfaces import MAX_STORED_BYTES, stored_surface

TOOL_NAME = "ui.render"
A2UI_TOOL_NAMES = frozenset({TOOL_NAME})

_DESCRIPTION = (
    "Draw one A2UI surface in the chat: a small dashboard, table, chart, card or step list "
    "built only from the app's component catalog. Pass A2UI 1.0 operations, one JSON object per "
    'line: first {"version":"1.0","createSurface":{"components":[...]}}, then updateComponents '
    "or updateDataModel lines. The app sets surfaceId itself, so you may leave it out. Every "
    "component needs an id and a component name the catalog "
    "declares. A surface is read-only: no forms or inputs, no credentials or payment details, "
    "no markup, and a link may only point at this lesson's own sources. Unknown names, unknown "
    "properties, a wrong value type, a refused link and an oversized payload are rejected with "
    f"the reason, so fix it and retry once or answer in prose. At most "
    f"{DEFAULT_LIMITS.max_operations} operations, {DEFAULT_LIMITS.max_components} components "
    f"and {MAX_STORED_BYTES} bytes together with the stored surface's own ids."
)


class SurfaceRenderTool(BaseTool):
    """Validates the model's surface and returns the payload a stored turn replays."""

    def __init__(
        self,
        catalog_path: str | None = None,
        limits: Limits | None = None,
        *,
        surface_id: str | None = None,
        source_hosts: Iterable[str] = (),
        asset_ids: Iterable[str] = (),
        lesson_ids: Iterable[str] = (),
    ) -> None:
        self.catalog_path = catalog_path
        self.limits = limits or DEFAULT_LIMITS
        self.surface_id = surface_id
        self.source_hosts = tuple(source_hosts or ())
        self.asset_ids = tuple(asset_ids or ())
        self.lesson_ids = tuple(lesson_ids or ())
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
        if self.last_payload is not None:
            # V3: one surface per turn. The stored turn has room for the one the person sees;
            # a second accepted surface would silently replace it.
            return ToolResult(
                content=(
                    "Surface rejected (duplicate_surface): this turn already rendered a "
                    "surface. Answer in prose and keep the surface already drawn."
                ),
                success=False,
            )
        result = validate_surface(
            kwargs.get("operations"),
            catalog_path=self.catalog_path,
            limits=self.limits,
            surface_id=self.surface_id,
            source_hosts=self.source_hosts,
            asset_ids=self.asset_ids,
            lesson_ids=self.lesson_ids,
        )
        if not result.ok:
            rejection = result.rejection
            return ToolResult(
                content=f"Surface rejected ({rejection.code}): {rejection.message}",
                success=False,
            )
        # The tool's success must mean the turn can store what it accepted: the stored form
        # carries the catalog id and surface id too, so it can be over the same ceiling the
        # validator measured against the bare operations. Refuse here rather than return a
        # surface the writer will drop and the learner never sees.
        if stored_surface(result.payload) is None:
            return ToolResult(
                content=(
                    "Surface rejected (payload_too_large): the surface exceeds the "
                    f"{MAX_STORED_BYTES}-byte stored form; shorten it and retry."
                ),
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


def accepted_surface(tools: Iterable[Any]) -> SurfacePayload | None:
    """The one surface this turn rendered, if the surface tool was mounted and accepted one.

    ``last_payload`` is set only after the validator accepts a payload, so this never returns
    something the tool refused. The one-per-turn rule lives in ``SurfaceRenderTool.execute``.
    """
    for tool in tools or ():
        payload = getattr(tool, "last_payload", None)
        if isinstance(payload, SurfacePayload):
            return payload
    return None


__all__ = ["A2UI_TOOL_NAMES", "SurfaceRenderTool", "TOOL_NAME", "accepted_surface"]
