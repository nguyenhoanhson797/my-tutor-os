"""The LangGraph adapter reuses the platform's gates and output contract."""

import asyncio
from contextlib import contextmanager
import json
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.core.tool_protocol import ToolDefinition, ToolParameter, ToolResult
from mytutoros.platform.agent import langgraph_runner
from mytutoros.platform.agent.langgraph_runner import (
    _extract_action,
    run_langgraph_agent,
    uses_langgraph,
)
from mytutoros.platform.agent.loop import Budget
from mytutoros.runtime.agentic.usage import UsageTracker


class FakeLessonTool:
    name = "lesson.read"

    def __init__(self):
        self.calls = []

    def get_definition(self):
        return ToolDefinition(
            name=self.name,
            description="Read one lesson from the authorized release.",
            parameters=[ToolParameter(name="lesson_id", type="string", required=False)],
        )

    async def execute(self, **kwargs):
        self.calls.append(kwargs)
        return ToolResult(content="Lesson one explains the basics.")


class FakeGateway:
    def __init__(self, completion):
        self.completion = completion
        self.model = "test-model"


@contextmanager
def fake_session_factory():
    yield object()


@pytest.fixture(autouse=True)
def bypass_authorization(monkeypatch):
    actor = SimpleNamespace(user_id=uuid4(), tenant_id=uuid4(), permissions=frozenset())
    monkeypatch.setattr(langgraph_runner, "task_actor", lambda session, task: actor)
    monkeypatch.setattr(
        langgraph_runner, "resolve_course_id", lambda session, actor, task: (None, False)
    )
    monkeypatch.setattr(langgraph_runner, "authorize_task_scope", lambda *args, **kwargs: None)


def task(message="What should I study next?"):
    return {
        "task_type": "home_chat",
        "user_id": str(uuid4()),
        "tenant_id": str(uuid4()),
        "inputs": {"message": message},
    }


def test_extract_action_accepts_fenced_json_and_rejects_prose():
    assert _extract_action('```json\n{"action":"final","text":"ok"}\n```')["text"] == "ok"
    with pytest.raises(ValueError):
        _extract_action("I think you should study algebra.")


def test_uses_langgraph_only_for_the_configured_read_only_surface(monkeypatch):
    gateway = FakeGateway(completion=lambda prompt, system: "{}")
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "langgraph")
    monkeypatch.setenv("PLATFORM_AGENT_LANGGRAPH_TASKS", "home_chat")
    assert uses_langgraph("home_chat", gateway) is True
    assert uses_langgraph("builder_chat", gateway) is False
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "tool_loop")
    assert uses_langgraph("home_chat", gateway) is False


@pytest.mark.requires_package("langgraph")
def test_graph_calls_an_allowed_tool_then_returns_the_final_text():
    answers = [
        json.dumps(
            {
                "action": "tool",
                "tool": "lesson.read",
                "arguments": json.dumps({"lesson_id": str(uuid4())}),
            }
        ),
        json.dumps({"action": "final", "text": "Start with lesson one."}),
    ]

    async def completion(prompt, system):
        assert "Available tools" in prompt
        return answers.pop(0)

    tool = FakeLessonTool()
    events = []
    outcome = asyncio.run(
        run_langgraph_agent(
            task(),
            [tool],
            Budget(tool_calls=5, seconds=10, tokens=10000),
            completion=completion,
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            emit=lambda event_type, payload: events.append((event_type, payload)),
            usage=UsageTracker(model="test-model"),
            model="test-model",
        )
    )
    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "Start with lesson one."}
    assert len(tool.calls) == 1
    assert [event_type for event_type, _ in events] == ["tool_call", "tool_result"]


@pytest.mark.requires_package("langgraph")
def test_graph_stops_at_the_tool_call_budget():
    calls = 0

    async def completion(prompt, system):
        nonlocal calls
        calls += 1
        return json.dumps(
            {
                "action": "tool",
                "tool": "lesson.read",
                "arguments": {"lesson_id": str(uuid4())},
            }
        )

    outcome = asyncio.run(
        run_langgraph_agent(
            task(),
            [FakeLessonTool()],
            Budget(tool_calls=1, seconds=10, tokens=10000),
            completion=completion,
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            usage=UsageTracker(model="test-model"),
        )
    )
    assert outcome.status == "error"
    assert outcome.code == "budget_exhausted"


@pytest.mark.requires_package("langgraph")
def test_graph_refuses_repeated_invalid_json():
    async def completion(prompt, system):
        return "not json"

    outcome = asyncio.run(
        run_langgraph_agent(
            task(),
            [FakeLessonTool()],
            Budget(tool_calls=5, seconds=10, tokens=10000),
            completion=completion,
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            usage=UsageTracker(model="test-model"),
        )
    )
    assert outcome.status == "error"
    assert outcome.code == "validation_error"
