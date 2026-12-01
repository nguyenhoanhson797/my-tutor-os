"""Mode-aware tools: load one skill card, or switch mode for the rest of the run.

Both tools read the *current* mode through a callable, not a snapshot: after a switch, the next
call sees the new mode. They are constructed by the platform loop, not by the task-type tool
builder, because only the loop owns the run state a switch changes.
"""

from __future__ import annotations

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult

from .. import modes


def _schema(name, description, properties, required):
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


class ReadSkillTool(BaseTool):
    """Return one skill card body from the current mode's index, or from the workspace's."""

    def __init__(self, current_mode, extra: tuple = ()):
        self._current_mode = current_mode
        # The workspace's enabled cards, fixed when the run started: a switch made between
        # turns is honoured on the next turn, never mid-run.
        self._extra = tuple(extra)

    def get_definition(self):
        return _schema(
            "skill.read",
            "Load one skill card by name from the list in your instructions. "
            "It returns a short procedure; it never changes anything.",
            {"name": {"type": "string", "description": "Skill name from the list"}},
            ["name"],
        )

    async def execute(self, **kwargs):
        name = str(kwargs.get("name") or "").strip()
        mode = self._current_mode()
        body = modes.read_skill(mode, name, extra=self._extra)
        if body is None:
            available = ", ".join(card.name for card in modes.skill_cards(mode, extra=self._extra))
            return ToolResult(
                content=f"No skill named '{name}' in {mode} mode. Available: {available}.",
                success=False,
            )
        return ToolResult(content=body)


class SwitchModeTool(BaseTool):
    """Ask the run to continue in another mode.

    The run decides: ``apply`` validates the target against the current mode and the scopes the
    turn actually has, and answers with the tool result either way.
    """

    def __init__(self, apply):
        self._apply = apply

    def get_definition(self):
        return _schema(
            "mode.switch",
            "Change mode for the rest of this turn. Use it when the request needs a capability "
            "this mode does not have (for example, changing the course while in chat).",
            {
                "mode": {
                    "type": "string",
                    "enum": list(modes.MODES),
                    "description": "Target mode",
                },
                "reason": {"type": "string", "description": "One short sentence for the trace"},
            },
            ["mode"],
        )

    async def execute(self, **kwargs):
        target = str(kwargs.get("mode") or "").strip().lower()
        return self._apply(target, str(kwargs.get("reason") or "").strip()[:200])
