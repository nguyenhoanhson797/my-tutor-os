"""Clipping old tool results keeps the run's prompt bounded without losing its shape.

The history is append-only, so a run that reads a lesson on every step re-sends every payload.
``clip_old_tool_results`` trims only the *content* of tool messages that are several steps old:
the system message, the first user message, the round now in flight and the last few results are
never touched, and the pass is deterministic so a re-sent prefix is byte-identical.
"""

from __future__ import annotations

import asyncio
import copy
from uuid import uuid4

from mytutoros.platform.agent.history import (
    CLIPPED_PREFIX,
    TOOL_RESULT_KEEP_RECENT,
    TOOL_RESULT_MARKER_RECENT,
    clip_old_tool_results,
)

BODY = "x" * 2000


def _history(tool_results: int) -> list[dict]:
    """A system message, the first user message and ``tool_results`` completed tool rounds.

    The shape is what the loop hands the hook between iterations: the newest round's assistant
    tool-call message is the last message, so its results are the round in flight.
    """
    messages: list[dict] = [
        {"role": "system", "content": "You are the MyTutorOS course assistant."},
        {"role": "user", "content": "Read the outline, then answer."},
    ]
    for index in range(tool_results):
        if index:
            # A concluded round: the model replied before asking for the next read.
            messages.append({"role": "assistant", "content": f"step {index} done"})
        messages.append(
            {
                "role": "assistant",
                "content": "",
                "tool_calls": [{"id": f"c{index}", "type": "function", "function": {}}],
            }
        )
        messages.append(
            {
                "role": "tool",
                "tool_call_id": f"c{index}",
                "name": "lesson.read",
                "content": f"payload-{index}:" + BODY,
            }
        )
    return messages


def _tool_contents(messages: list[dict]) -> list[str]:
    return [m["content"] for m in messages if m["role"] == "tool"]


def test_a_short_run_is_untouched():
    messages = _history(TOOL_RESULT_KEEP_RECENT)
    before = copy.deepcopy(messages)

    assert clip_old_tool_results(messages) == 0
    assert messages == before


def test_recent_results_are_kept_and_older_ones_clipped_with_a_named_marker():
    # One result is the round in flight and six are the keep band, so two are clipped.
    messages = _history(TOOL_RESULT_KEEP_RECENT + 3)

    changed = clip_old_tool_results(messages)

    assert changed == 2
    contents = _tool_contents(messages)
    # Every result from the oldest unclipped one to the newest keeps its body.
    for index in range(2, len(contents)):
        assert contents[index].startswith(f"payload-{index}:")
    # The two older ones are markers naming the tool and the removed size, and the body and its
    # payload are gone.
    for index in range(2):
        assert contents[index].startswith(CLIPPED_PREFIX)
        assert "lesson.read" in contents[index]
        assert "2,010 characters removed" in contents[index]
        assert f"payload-{index}:" not in contents[index]


def test_only_the_oldest_results_get_the_shorter_stub():
    # Beyond the keep band and the marker band, the oldest results are stubs.
    messages = _history(TOOL_RESULT_KEEP_RECENT + TOOL_RESULT_MARKER_RECENT + 4)

    clip_old_tool_results(messages)

    contents = _tool_contents(messages)
    stubs = len(contents) - 1 - TOOL_RESULT_KEEP_RECENT - TOOL_RESULT_MARKER_RECENT
    assert stubs == 3
    for index in range(stubs):
        assert "removed as too old" in contents[index]
    for index in range(stubs, stubs + TOOL_RESULT_MARKER_RECENT):
        assert "characters removed" in contents[index]
        assert "removed as too old" not in contents[index]


def test_the_system_message_the_first_user_message_and_the_current_batch_are_never_clipped():
    messages = _history(TOOL_RESULT_MARKER_RECENT + 2)
    system = messages[0]["content"]
    first_user = messages[1]["content"]
    # The round in flight: one assistant tool call with more results than the keep threshold.
    fresh = TOOL_RESULT_KEEP_RECENT + 2
    messages.append({"role": "assistant", "content": "", "tool_calls": [{"id": "now"}]})
    for index in range(fresh):
        messages.append(
            {
                "role": "tool",
                "tool_call_id": f"now-{index}",
                "name": "outline.read",
                "content": f"fresh-{index}",
            }
        )

    clip_old_tool_results(messages)

    assert messages[0]["content"] == system
    assert messages[1]["content"] == first_user
    for index in range(fresh):
        assert messages[-1 - index]["content"] == f"fresh-{fresh - 1 - index}"


def test_the_clip_is_deterministic_and_idempotent():
    first = _history(TOOL_RESULT_KEEP_RECENT + 4)
    second = copy.deepcopy(first)

    clip_old_tool_results(first)
    clip_old_tool_results(second)
    assert first == second, "the same history clips to the same bytes"

    # Re-running over a clipped history changes nothing: the prefix a provider sees is stable.
    before = copy.deepcopy(first)
    assert clip_old_tool_results(first) == 0
    assert first == before


def test_a_run_clips_its_own_history_before_the_next_model_call(monkeypatch):
    from mytutoros.core.tool_protocol import ToolDefinition, ToolResult
    from mytutoros.platform.agent import loop as agent_loop
    from tests.platform.agent._scripted import FINAL_TURN, ScriptedClient, tool_turn
    from tests.platform.agent.test_loop_scripted import _stub_identity_and_course

    class BigTool:
        name = "lesson.read"

        def get_definition(self):
            return ToolDefinition(name=self.name, description="test tool", parameters=[])

        async def execute(self, **kwargs):
            return ToolResult(content="lesson payload " * 20)

    _stub_identity_and_course(monkeypatch)
    rounds = TOOL_RESULT_KEEP_RECENT + 4
    turns = [tool_turn("lesson.read", {"lesson_id": "l1"}, f"c{index}") for index in range(rounds)]
    client = ScriptedClient([*turns, FINAL_TURN])
    task = {
        "task_type": "builder_chat",
        "prompt": "read it",
        "course_id": uuid4(),
        "user_id": uuid4(),
        "tenant_id": uuid4(),
    }

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            task,
            [BigTool()],
            agent_loop.Budget(tokens=1_000_000),
            session=object(),
            client=client,
        )
    )

    assert outcome.status == "ok", outcome.code
    seen = [m["content"] for m in client.messages[-1] if m.get("role") == "tool"]
    clipped = [body for body in seen if body.startswith(CLIPPED_PREFIX)]
    assert clipped, "the oldest results were clipped before the closing call"
    assert seen[-1].startswith("lesson payload"), "the newest result is intact"
    assert client.messages[-1][0]["content"] == client.messages[0][0]["content"]
    assert client.messages[-1][1]["content"] == client.messages[0][1]["content"]


def test_a_multimodal_or_empty_tool_body_is_left_alone():
    messages = [
        {"role": "system", "content": "rules"},
        {"role": "user", "content": "go"},
    ]
    total = TOOL_RESULT_KEEP_RECENT + 4
    for index in range(total):
        messages.append({"role": "assistant", "content": "", "tool_calls": [{"id": f"c{index}"}]})
        if index == 0:
            content: object = [{"type": "text", "text": "image payload"}]
        elif index == 1:
            content = ""
        else:
            content = "body" * 100
        messages.append(
            {"role": "tool", "tool_call_id": f"c{index}", "name": "lesson.read", "content": content}
        )

    changed = clip_old_tool_results(messages)

    tool_messages = [m for m in messages if m["role"] == "tool"]
    # The two unusable bodies are skipped rather than counted, so only the oldest plain body is
    # beyond the keep band (six results plus the round in flight).
    assert changed == 1
    assert tool_messages[0]["content"] == [{"type": "text", "text": "image payload"}]
    assert tool_messages[1]["content"] == ""
    assert tool_messages[2]["content"].startswith(CLIPPED_PREFIX)
    assert tool_messages[3]["content"].startswith("body")
