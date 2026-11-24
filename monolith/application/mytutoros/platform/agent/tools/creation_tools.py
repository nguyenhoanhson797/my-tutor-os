"""Tools that start a course from chat. They stage a proposal; a person accepts it.

``propose.create_course`` has no course to bind to, so it takes none: the arguments are content
only. ``_actor`` comes from the server task row (``loop.bind_arguments`` strips any model copy and
writes its own), and the tool refuses an actor without a creator role with a plain message the
model can relay, rather than staging something that could never be accepted.
"""

from __future__ import annotations

import json

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult

from .. import creation


def _definition(name, description, properties, required):
    return ToolDefinition(
        name=name,
        description=description,
        raw_parameters={
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": False,
        },
    )


class CreateCourseTool(BaseTool):
    def __init__(self, recorder: creation.CourseCreationRecorder | None):
        self.recorder = recorder

    def get_definition(self):
        return _definition(
            "propose.create_course",
            "Propose a NEW course with a title, summary, audience and an outline of modules and "
            "lesson titles. The course exists only after the person accepts the proposal; then "
            "you can add lesson content to it in their next message. Use it when there is no "
            "course yet.",
            {
                "title": {"type": "string", "description": "Course title"},
                "summary": {
                    "type": "string",
                    "description": "Two or three sentences; name the learner's own background "
                    "here when their profile states a related one",
                },
                "audience": {
                    "type": "string",
                    "description": "Who it is for, such as developers who already know TypeScript",
                },
                "level": {
                    "type": "string",
                    "enum": list(creation.LEVELS),
                    "description": "Overall level",
                },
                "outline": {
                    "type": "array",
                    "description": "Modules in order: {title, lessons: [lesson title, ...]}",
                    "items": {"type": "object"},
                },
            },
            ["title", "summary"],
        )

    async def execute(self, **kwargs):
        if not creation.can_create_course(kwargs.get("_actor")):
            return ToolResult(content=creation.NOT_A_CREATOR, success=False)
        if self.recorder is None:
            return ToolResult(content="No proposal is open for this task.", success=False)
        try:
            position = self.recorder.stage(kwargs)
        except ValueError as error:
            return ToolResult(content=f"Change rejected: {error}", success=False)
        return ToolResult(
            content=json.dumps(
                {
                    "proposed": True,
                    "index": position,
                    "next": "The course is created when the person accepts the proposal. Tell "
                    "them to accept it, then ask what to add to it.",
                }
            )
        )
