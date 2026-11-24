"""Learning-path tools: two reads and four staged edits. The agent only stages; a person accepts.

Reads go through :class:`path_proposals.PathAccess`, which is built from the server task row and
sees only the actor's own releases and paths. Writes go to a :class:`PathRecorder` and nothing else.
A person without a creator role is refused with a plain message on every one of them.
"""

from __future__ import annotations

import json

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult

from .. import creation


def _definition(name, description, properties=None, required=None):
    return ToolDefinition(
        name=name,
        description=description,
        raw_parameters={
            "type": "object",
            "properties": properties or {},
            "required": required or [],
            "additionalProperties": False,
        },
    )


def _s(description):
    return {"type": "string", "description": description}


class _PathTool(BaseTool):
    def __init__(self, target):
        self.target = target

    def _refuse(self, kwargs):
        if not creation.can_create_course(kwargs.get("_actor")):
            return ToolResult(content=creation.NOT_A_CREATOR, success=False)
        if self.target is None:
            return ToolResult(
                content="Learning paths are not available in this turn.", success=False
            )
        return None


class PathCoursesTool(_PathTool):
    def get_definition(self):
        return _definition(
            "path.courses",
            "List the person's own published courses (release ids) that can go in a learning path.",
        )

    async def execute(self, **kwargs):
        refused = self._refuse(kwargs)
        if refused:
            return refused
        try:
            return ToolResult(content=json.dumps({"courses": self.target.releases()}))
        except Exception:
            return ToolResult(content="Courses could not be listed right now.", success=False)


class PathListTool(_PathTool):
    def get_definition(self):
        return _definition(
            "path.list", "List the person's own learning paths with their ids and courses."
        )

    async def execute(self, **kwargs):
        refused = self._refuse(kwargs)
        if refused:
            return refused
        try:
            return ToolResult(content=json.dumps({"paths": self.target.paths()}))
        except Exception:
            return ToolResult(content="Paths could not be listed right now.", success=False)


def _staged(call):
    try:
        position = call()
    except ValueError as error:
        return ToolResult(content=f"Change rejected: {error}", success=False)
    return ToolResult(
        content=json.dumps(
            {
                "proposed": True,
                "index": position,
                "next": "The path changes only when the person accepts the proposal.",
            }
        )
    )


class CreatePathTool(_PathTool):
    def get_definition(self):
        return _definition(
            "propose.create_path",
            "Propose a NEW learning path: an ordered list of the person's own published courses. "
            "Get release ids from path.courses first.",
            {
                "title": _s("Path title"),
                "description": _s("What the path is for"),
                "topic": _s("Short topic"),
                "level": {"type": "string", "enum": ["beginner", "intermediate", "advanced"]},
                "release_ids": {
                    "type": "array",
                    "description": "Course release ids, in order",
                    "items": {"type": "string"},
                },
            },
            ["title"],
        )

    async def execute(self, **kwargs):
        refused = self._refuse(kwargs)
        if refused:
            return refused
        title = " ".join(str(kwargs.get("title") or "").split())[:200]
        level = kwargs.get("level") or "beginner"
        ids = kwargs.get("release_ids") or []
        if not title:
            return ToolResult(content="Change rejected: title is required", success=False)
        if level not in ("beginner", "intermediate", "advanced") or not isinstance(ids, list):
            return ToolResult(
                content="Change rejected: invalid level or release_ids", success=False
            )
        meta = {
            "title": title,
            "description": str(kwargs.get("description") or "").strip()[:20000],
            "topic": " ".join(str(kwargs.get("topic") or "").split())[:80],
            "level": level,
        }
        return _staged(lambda: self.target.create(meta, ids))


class PathAddCourseTool(_PathTool):
    def get_definition(self):
        return _definition(
            "propose.path_add_course",
            "Propose adding a course (release id) to a learning path. Omit path_id when the same "
            "turn creates the path.",
            {
                "path_id": _s("Path id from path.list"),
                "release_id": _s("Release id from path.courses"),
                "index": {"type": ["integer", "null"], "minimum": 0},
                "note": _s("Optional short note shown with the course"),
            },
            ["release_id"],
        )

    async def execute(self, **kwargs):
        refused = self._refuse(kwargs)
        if refused:
            return refused
        return _staged(
            lambda: self.target.add(
                kwargs.get("path_id"),
                kwargs.get("release_id"),
                kwargs.get("index"),
                kwargs.get("note"),
            )
        )


class PathRemoveCourseTool(_PathTool):
    def get_definition(self):
        return _definition(
            "propose.path_remove_course",
            "Propose removing a course from a learning path.",
            {"path_id": _s("Path id from path.list"), "release_id": _s("Release id in the path")},
            ["release_id"],
        )

    async def execute(self, **kwargs):
        refused = self._refuse(kwargs)
        if refused:
            return refused
        return _staged(lambda: self.target.remove(kwargs.get("path_id"), kwargs.get("release_id")))


class PathReorderTool(_PathTool):
    def get_definition(self):
        return _definition(
            "propose.path_reorder",
            "Propose moving one course of a learning path to a new position.",
            {
                "path_id": _s("Path id from path.list"),
                "release_id": _s("Release id in the path"),
                "index": {"type": "integer", "minimum": 0},
            },
            ["release_id", "index"],
        )

    async def execute(self, **kwargs):
        refused = self._refuse(kwargs)
        if refused:
            return refused
        return _staged(
            lambda: self.target.move(
                kwargs.get("path_id"), kwargs.get("release_id"), kwargs.get("index")
            )
        )


#: tool name -> (class, what it is built with: "access" for reads, "recorder" for staged edits)
TOOL_CLASSES = {
    "path.courses": (PathCoursesTool, "access"),
    "path.list": (PathListTool, "access"),
    "propose.create_path": (CreatePathTool, "recorder"),
    "propose.path_add_course": (PathAddCourseTool, "recorder"),
    "propose.path_remove_course": (PathRemoveCourseTool, "recorder"),
    "propose.path_reorder": (PathReorderTool, "recorder"),
}
