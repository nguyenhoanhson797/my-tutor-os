"""Metadata edits for the course a run is bound to: the course itself, one module, one lesson.

Same pattern as the other ``propose.*`` tools: validate against the base revision plus the ops
already staged, append to the recorder, never write the draft. ``course_id`` is bound from the
server task row. Imported by ``builder.build_agent_tools``, which owns the shared base class.
"""

from __future__ import annotations

import json

from mytutoros.core.tool_protocol import ToolResult

from ..proposals import ProposalRejected
from .builder import _definition, _object, _ProposeTool, _string, _uuid

LEVELS = ["beginner", "intermediate", "advanced"]


def _staged(recorder, op):
    try:
        position = recorder.propose(op)
    except ProposalRejected as error:
        return ToolResult(
            content=(
                f"Change rejected ({error.code}). Fix the operation and try again; "
                "nothing was changed."
            ),
            success=False,
        )
    return ToolResult(content=json.dumps({"proposed": True, "index": position}))


def _patch(value, allowed):
    """Only the allowed keys of a model-supplied patch; nothing else can reach the op."""
    if not isinstance(value, dict):
        raise ValueError("patch must be an object")
    patch = {key: value[key] for key in allowed if key in value}
    if not patch:
        raise ValueError(f"patch must set at least one of: {', '.join(allowed)}")
    return patch


class UpdateCourseTool(_ProposeTool):
    FIELDS = ("title", "description", "level")

    def get_definition(self):
        return _definition(
            "propose.update_course",
            "Propose changing the course's own title, description or level.",
            {
                "title": _string("New title", nullable=True),
                "description": _string("New description", nullable=True),
                "level": {"type": ["string", "null"], "enum": [*LEVELS, None]},
            },
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            patch = _patch({k: v for k, v in kwargs.items() if v is not None}, self.FIELDS)
            return _staged(recorder, {"op": "update_course", "patch": patch})
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)


class UpdateModuleTool(_ProposeTool):
    FIELDS = ("title", "objectives", "estimated_minutes", "difficulty")

    def get_definition(self):
        return _definition(
            "propose.update_module",
            "Propose changing a module's title, objectives, estimated minutes or difficulty.",
            {
                "module_id": _string("Module id"),
                "patch": _object(
                    "Fields to change: {title?, objectives?: [str], estimated_minutes?: int, "
                    "difficulty?: beginner|intermediate|advanced}"
                ),
            },
            ["module_id", "patch"],
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            op = {
                "op": "update_module",
                "id": _uuid(kwargs.get("module_id")),
                "patch": _patch(kwargs.get("patch"), self.FIELDS),
            }
            return _staged(recorder, op)
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)


class UpdateLessonTool(_ProposeTool):
    FIELDS = ("title", "objectives", "estimated_minutes", "difficulty", "topics")

    def get_definition(self):
        return _definition(
            "propose.update_lesson",
            "Propose changing a lesson's title, objectives, estimated minutes, difficulty or "
            "topics. Use propose.update_block to change what is inside it.",
            {
                "lesson_id": _string("Lesson id"),
                "patch": _object(
                    "Fields to change: {title?, objectives?: [str], estimated_minutes?: int, "
                    "difficulty?, topics?: [str] (at most 5)}"
                ),
            },
            ["lesson_id", "patch"],
        )

    async def execute(self, **kwargs):
        try:
            recorder = self._prepare(kwargs)
            op = {
                "op": "update_lesson",
                "id": _uuid(kwargs.get("lesson_id")),
                "patch": _patch(kwargs.get("patch"), self.FIELDS),
            }
            return _staged(recorder, op)
        except (TypeError, ValueError) as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)


TOOL_CLASSES = {
    "propose.update_course": UpdateCourseTool,
    "propose.update_module": UpdateModuleTool,
    "propose.update_lesson": UpdateLessonTool,
}
