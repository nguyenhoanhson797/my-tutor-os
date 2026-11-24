"""Provider-safe tool names: the model sees ``lesson_read``, the loop runs ``lesson.read``.

OpenAI's function-name rule is ``^[a-zA-Z0-9_-]{1,64}$`` and some OpenAI-compatible gateways
reject a whole request with a bare 400 when a name breaks it, so a dotted name fails on real
providers. These tests pin the mapping, the round trip and the gate.
"""

from __future__ import annotations

import asyncio
import copy
import json
import re
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult
from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent.tool_names import PROVIDER_NAME_LIMIT, ToolNames, provider_safe
from mytutoros.platform.context import ActorContext

PROVIDER_NAME = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")

ACTOR = ActorContext(user_id=uuid4(), tenant_id=uuid4(), session_id=uuid4())
COURSE = uuid4()
TASK = {
    "task_type": "builder_chat",
    "prompt": "help me",
    "course_id": COURSE,
    "user_id": ACTOR.user_id,
    "tenant_id": ACTOR.tenant_id,
}
_SESSION = object()


class RecordingTool(BaseTool):
    def __init__(self, name: str) -> None:
        self._name = name
        self.calls: list[dict[str, Any]] = []

    def get_definition(self) -> ToolDefinition:
        return ToolDefinition(name=self._name, description="test tool", parameters=[])

    async def execute(self, **kwargs: Any) -> ToolResult:
        self.calls.append(kwargs)
        return ToolResult(content="ok")


def _text(content: str) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=content, tool_calls=None))]
    )


def _tool_delta(name: str, args: dict[str, Any], call_id: str) -> SimpleNamespace:
    function = SimpleNamespace(name=name, arguments=json.dumps(args))
    tool_call = SimpleNamespace(index=0, id=call_id, function=function, extra_content=None)
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=None, tool_calls=[tool_call]))]
    )


async def _stream(chunks):
    for chunk in chunks:
        yield chunk


class ScriptedClient:
    def __init__(self, turns):
        self._turns = list(turns)
        self.requests: list[dict[str, Any]] = []

        class _Completions:
            def __init__(self, parent):
                self.parent = parent

            async def create(self, **kwargs):
                self.parent.requests.append(copy.deepcopy(kwargs))
                return _stream(self.parent._turns.pop(0))

        self.chat = SimpleNamespace(completions=_Completions(self))


def _stub_identity_and_course(monkeypatch):
    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", lambda *args: ACTOR)
    monkeypatch.setattr(
        agent_loop, "authorize_course", lambda session, actor, course_id, task_type: None
    )


def test_the_map_is_reversible_and_provider_legal():
    names = ToolNames(["lesson.read", "memory.remember", "mode.switch"])
    for internal in ("lesson.read", "memory.remember", "mode.switch"):
        safe = names.provider(internal)
        assert PROVIDER_NAME.match(safe), safe
        assert names.internal(safe) == internal
    assert names.provider("unknown.tool") == "unknown.tool"
    assert names.internal("never_sent") == "never_sent"
    assert provider_safe("a" * 100) == "a" * 64


def test_two_names_that_collide_after_the_rewrite_stay_distinct():
    names = ToolNames(["lesson.read", "lesson_read"])
    first, second = names.provider("lesson.read"), names.provider("lesson_read")
    assert first != second
    assert PROVIDER_NAME.match(first) and PROVIDER_NAME.match(second)
    assert names.internal(first) == "lesson.read"
    assert names.internal(second) == "lesson_read"


def test_a_schema_is_renamed_without_touching_anything_else():
    names = ToolNames(["lesson.read"])
    schema = {
        "type": "function",
        "function": {
            "name": "lesson.read",
            "description": "read",
            "parameters": {"type": "object", "properties": {}},
        },
    }
    mapped = names.schema(schema)
    assert mapped["function"]["name"] == "lesson_read"
    assert mapped["function"]["description"] == "read"
    # The input is untouched: the loop reuses its own schemas.
    assert schema["function"]["name"] == "lesson.read"


def test_a_round_trip_sends_safe_names_and_dispatches_the_dotted_one(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient(
        [
            [_text("``TOOL``\n"), _tool_delta("lesson_read", {"lesson_id": "L1"}, "c1")],
            [_text("``FINISH``\ndone")],
        ]
    )

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            TASK, [lesson], agent_loop.Budget(), session=_SESSION, client=client
        )
    )

    assert outcome.status == "ok"
    # The tool ran with its arguments plus the server-bound actor and course.
    assert [call["lesson_id"] for call in lesson.calls] == ["L1"]
    assert lesson.calls[0]["_actor"] is not None
    # Every request the provider saw carried legal names only.
    for request in client.requests:
        for schema in request.get("tools") or []:
            assert PROVIDER_NAME.match(schema["function"]["name"]), schema
    # The tool result the model is sent back uses the name it called.
    tool_messages = [
        message
        for request in client.requests
        for message in request.get("messages") or []
        if message.get("role") == "tool"
    ]
    assert [message["name"] for message in tool_messages] == ["lesson_read"]


def test_a_name_the_model_invents_is_still_refused(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient(
        [
            [_text("``TOOL``\n"), _tool_delta("web_search", {"q": "x"}, "c1")],
            [_text("``FINISH``\ndone")],
        ]
    )

    asyncio.run(
        agent_loop.run_platform_agent(
            TASK, [lesson], agent_loop.Budget(), session=_SESSION, client=client
        )
    )

    assert lesson.calls == []
