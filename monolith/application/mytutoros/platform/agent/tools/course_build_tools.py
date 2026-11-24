"""The course build's three tools: what one lesson's agents can do, and nothing else.

Each tool works on one lesson's buffer (the course-build module's ``LessonStage``): it stages
blocks, reads the staged lesson, or records the critic's verdict. They are ordinary platform tools,
so they run through the same host as the chat agents. The host applies the ``course_build``
allowlist, re-checks the course on every call, spends the lesson's budget, narrates the call and
opens its trace span. None of them touches the database or the filesystem: the buffer is in
memory, and the orchestrator commits it through the course's validated operations.
"""

from __future__ import annotations

import json
from typing import Any, Protocol

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult

#: The internal (dotted) names. ``loop.PLATFORM_TOOL_ALLOWLIST["course_build"]`` lists the same three.
STAGE_BLOCKS = "build.stage_blocks"
READ_LESSON = "build.read_lesson"
SUBMIT_REVIEW = "build.submit_review"
BUILD_TOOL_NAMES = frozenset({STAGE_BLOCKS, READ_LESSON, SUBMIT_REVIEW})


class LessonBuffer(Protocol):
    """What the tools need from one lesson's staging buffer."""

    def stage(self, raw_blocks: Any) -> dict[str, Any]: ...

    def view(self) -> dict[str, Any]: ...

    def submit_review(self, verdict: Any, notes: Any = "") -> dict[str, Any]: ...


def _schema(name: str, description: str, properties: dict[str, Any], required: list[str]):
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


class _BufferTool(BaseTool):
    def __init__(self, buffer: LessonBuffer):
        self._buffer = buffer


class StageBlocksTool(_BufferTool):
    """Add blocks to the lesson. Each block is checked as it arrives; a refused one is reported."""

    def get_definition(self) -> ToolDefinition:
        return _schema(
            STAGE_BLOCKS,
            "Add blocks to this lesson. Each block is {type, data}. Invalid blocks are refused "
            "with a reason; the valid ones are kept.",
            {
                "blocks": {
                    "type": "array",
                    "description": "The blocks to add, in lesson order.",
                    "items": {"type": "object"},
                }
            },
            ["blocks"],
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        result = self._buffer.stage(kwargs.get("blocks"))
        accepted = int(result.get("accepted") or 0)
        return ToolResult(
            content=json.dumps(result, ensure_ascii=False),
            success=accepted > 0,
        )


class ReadLessonTool(_BufferTool):
    """The staged lesson as the critic reads it: every block, answers included."""

    def get_definition(self) -> ToolDefinition:
        return _schema(
            READ_LESSON,
            "Read the staged lesson, every block included.",
            {},
            [],
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        return ToolResult(content=json.dumps(self._buffer.view(), ensure_ascii=False, default=str))


class SubmitReviewTool(_BufferTool):
    """Record the critic's verdict once: accept, or revise with short notes."""

    def get_definition(self) -> ToolDefinition:
        return _schema(
            SUBMIT_REVIEW,
            "Record the verdict once: accept, or revise with short notes.",
            {
                "verdict": {"type": "string", "enum": ["accept", "revise"]},
                "notes": {"type": "string"},
            },
            ["verdict"],
        )

    async def execute(self, **kwargs: Any) -> ToolResult:
        result = self._buffer.submit_review(kwargs.get("verdict"), kwargs.get("notes"))
        return ToolResult(
            content=json.dumps(result, ensure_ascii=False), success=bool(result.get("ok"))
        )


def lesson_tools(buffer: LessonBuffer) -> list[BaseTool]:
    """The three build tools, bound to one lesson's buffer."""
    return [StageBlocksTool(buffer), ReadLessonTool(buffer), SubmitReviewTool(buffer)]


__all__ = [
    "BUILD_TOOL_NAMES",
    "READ_LESSON",
    "STAGE_BLOCKS",
    "SUBMIT_REVIEW",
    "LessonBuffer",
    "ReadLessonTool",
    "StageBlocksTool",
    "SubmitReviewTool",
    "lesson_tools",
]
