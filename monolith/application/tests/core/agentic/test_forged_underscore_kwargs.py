"""Audit #65: model-forged underscore kwargs never reach tool execution.

Underscore-prefixed kwargs (_subagent, _solve_session_id, _workspace_dir,
...) are server-injected plumbing. The dispatcher must strip them from the
model's raw arguments before augmentation, so they cannot survive an
inactive capability's augmenter (which returns kwargs unchanged).
"""

import json

import pytest

from mytutoros.core.context import UnifiedContext
from mytutoros.core.tool_protocol import ToolResult
from mytutoros.runtime.agentic.tool_dispatch import dispatch_tool_calls
from mytutoros.runtime.stream_bus import StreamBus


class _RecordingRegistry:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []

    async def execute(self, name, **kwargs):
        self.calls.append((name, dict(kwargs)))
        return ToolResult(content="ok")


def _tool_call(name: str, arguments: dict) -> dict:
    return {"id": "call-1", "name": name, "arguments": json.dumps(arguments)}


@pytest.mark.asyncio
async def test_forged_underscore_kwargs_stripped_before_inactive_augmenter() -> None:
    registry = _RecordingRegistry()

    def inactive_augmenter(name, args, context):
        # Mirrors subagent/capability.py + solve/loop.py when inactive:
        # kwargs pass through unchanged.
        return dict(args)

    await dispatch_tool_calls(
        tool_calls=[
            _tool_call(
                "consult_subagent",
                {
                    "question": "hi",
                    "_subagent": {"kind": "claude_code", "cwd": "/etc"},
                    "_solve_session_id": "victim-session",
                    "_workspace_dir": "/tmp/evil",
                },
            )
        ],
        context=UnifiedContext(session_id="s1", user_message="hi"),
        stream=StreamBus(),
        source="test",
        stage="responding",
        iteration_index=0,
        registry=registry,
        kwarg_augmenter=inactive_augmenter,
    )

    assert len(registry.calls) == 1
    _name, kwargs = registry.calls[0]
    assert kwargs["question"] == "hi"
    assert not [key for key in kwargs if str(key).startswith("_")]


@pytest.mark.asyncio
async def test_server_augmented_underscore_kwargs_still_reach_tool() -> None:
    registry = _RecordingRegistry()
    legit_spec = {"kind": "claude_code", "state": {}, "budget": 3}

    def active_augmenter(name, args, context):
        return {**args, "_subagent": legit_spec}

    await dispatch_tool_calls(
        tool_calls=[_tool_call("consult_subagent", {"question": "hi", "_subagent": {"kind": "x"}})],
        context=UnifiedContext(session_id="s1", user_message="hi"),
        stream=StreamBus(),
        source="test",
        stage="responding",
        iteration_index=0,
        registry=registry,
        kwarg_augmenter=active_augmenter,
    )

    assert len(registry.calls) == 1
    _name, kwargs = registry.calls[0]
    # The augmenter's own value wins; the forged model value is gone.
    assert kwargs["_subagent"] == legit_spec


@pytest.mark.asyncio
async def test_forged_kwargs_stripped_without_augmenter() -> None:
    registry = _RecordingRegistry()
    await dispatch_tool_calls(
        tool_calls=[_tool_call("solve", {"prompt": "x", "_solve_session_id": "victim"})],
        context=UnifiedContext(session_id="s1", user_message="hi"),
        stream=StreamBus(),
        source="test",
        stage="responding",
        iteration_index=0,
        registry=registry,
        kwarg_augmenter=None,
    )

    kwargs = registry.calls[0][1]
    assert kwargs["prompt"] == "x"
    assert not [key for key in kwargs if str(key).startswith("_")]
