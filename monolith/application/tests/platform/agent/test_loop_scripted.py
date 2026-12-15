"""Scripted-client tests for the platform agent loop (Task 3.5).

A scripted model stub drives the real ``run_agentic_loop`` through
``run_platform_agent``. Each model turn is a ``TOOL`` label followed by native
tool-call deltas, or a ``FINISH`` label with text.

The cross-tenant and owner cases at the end run against real rows, because the
real course check needs a database session. The earlier cases stub the actor and
the course check, so they test tool and budget behaviour only.
"""

from __future__ import annotations

import asyncio
import copy
import json
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select

from mytutoros.core.tool_protocol import BaseTool, ToolDefinition, ToolResult
from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses import service as course_service
from mytutoros.platform.courses.models import CourseDraft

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


def _tool_turn(name: str, args: dict[str, Any], call_id: str) -> list[SimpleNamespace]:
    return [_text("``TOOL``\n"), _tool_delta(name, args, call_id)]


def _with_usage(chunks: list[SimpleNamespace], total_tokens: int) -> list[SimpleNamespace]:
    chunks[-1].usage = SimpleNamespace(
        prompt_tokens=total_tokens, completion_tokens=0, total_tokens=total_tokens
    )
    return chunks


FINAL_TURN = [_text("``FINISH``\ndone")]


async def _stream(chunks: list[SimpleNamespace]):
    for chunk in chunks:
        yield chunk


class ScriptedClient:
    def __init__(self, turns: list[list[SimpleNamespace]], *, delay: float = 0.0) -> None:
        self._turns = list(turns)
        self._delay = delay
        self.messages: list[list[dict[str, Any]]] = []
        self.requests: list[dict[str, Any]] = []

        class _Completions:
            def __init__(self, parent: ScriptedClient) -> None:
                self.parent = parent

            async def create(self, **kwargs: Any):
                # Store a copy: the loop passes the live tool-schema and message lists, and a
                # recorded request must show what it saw at that moment, not their later state.
                self.parent.requests.append(copy.deepcopy(kwargs))
                self.parent.messages.append(copy.deepcopy(list(kwargs.get("messages") or [])))
                if self.parent._delay:
                    await asyncio.sleep(self.parent._delay)
                if not self.parent._turns:
                    raise RuntimeError("scripted client exhausted")
                return _stream(self.parent._turns.pop(0))

        class _Chat:
            def __init__(self, parent: ScriptedClient) -> None:
                self.completions = _Completions(parent)

        self.chat = _Chat(self)


def _run(tools, client, budget=None):
    return asyncio.run(
        agent_loop.run_platform_agent(
            TASK, tools, budget or agent_loop.Budget(), session=_SESSION, client=client
        )
    )


def _tool_messages(client: ScriptedClient) -> list[str]:
    return [
        str(message.get("content", ""))
        for turn in client.messages
        for message in turn
        if message.get("role") == "tool"
    ]


def _stub_identity_and_course(monkeypatch):
    # Stubs the actor and the course check. The real check runs in the database file.
    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", lambda *args: ACTOR)
    monkeypatch.setattr(
        agent_loop, "authorize_course", lambda session, actor, course_id, task_type: None
    )


def test_tool_outside_the_allowlist_is_not_executed(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    web = RecordingTool("web_search")
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient([_tool_turn("web_search", {"q": "x"}, "c1"), FINAL_TURN])

    _run([web, lesson], client)

    assert web.calls == []
    assert any("not available" in text for text in _tool_messages(client))


def test_only_allowlisted_tool_schemas_are_offered(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    web = RecordingTool("web_search")
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient([FINAL_TURN])

    _run([web, lesson], client)

    offered = {schema["function"]["name"] for schema in client.requests[0].get("tools", [])}
    # Mode tools are always offered: every run has a mode, and the mode can change mid-run.
    # The model sees provider-safe names (dots become underscores); the loop dispatches the
    # dotted ones.
    assert offered == {"lesson_read", "skill_read", "mode_switch"}


def test_tool_schemas_are_ordered_by_name_whatever_the_input_order(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    first = ScriptedClient([FINAL_TURN])
    _run([RecordingTool("outline.read"), RecordingTool("lesson.read")], first)
    names = [schema["function"]["name"] for schema in first.requests[0]["tools"]]
    assert names == sorted(names)
    second = ScriptedClient([FINAL_TURN])
    _run([RecordingTool("lesson.read"), RecordingTool("outline.read")], second)
    assert [schema["function"]["name"] for schema in second.requests[0]["tools"]] == names


def test_model_supplied_actor_and_course_are_ignored(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    args = {"lesson_id": "l1", "_actor": "attacker", "course_id": "other-course"}
    client = ScriptedClient([_tool_turn("lesson.read", args, "c1"), FINAL_TURN])

    _run([lesson], client)

    assert lesson.calls == [{"lesson_id": "l1", "_actor": ACTOR, "course_id": COURSE}]


def test_without_a_session_the_task_is_refused_before_any_tool():
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient([_tool_turn("lesson.read", {"lesson_id": "l1"}, "c1"), FINAL_TURN])

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            TASK, [lesson], agent_loop.Budget(), session=None, client=client
        )
    )

    assert lesson.calls == []
    assert outcome.status == "error"
    assert outcome.code == "not_found"


def test_budget_exhaustion_ends_with_error_and_no_partial_proposal(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    turns = [_tool_turn("lesson.read", {"lesson_id": "l1"}, f"c{i}") for i in range(41)]
    client = ScriptedClient(turns + [FINAL_TURN])

    outcome = _run([lesson], client, agent_loop.Budget(tool_calls=40))

    assert len(lesson.calls) == 40
    assert outcome.status == "error"
    assert outcome.code == "budget_exhausted"
    assert outcome.proposal is None
    assert outcome.events[-1]["type"] == "error"


def test_forty_tool_calls_then_finish_still_completes(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    turns = [_tool_turn("lesson.read", {"lesson_id": "l1"}, f"c{i}") for i in range(40)]
    client = ScriptedClient(turns + [FINAL_TURN])

    outcome = _run([lesson], client, agent_loop.Budget(tool_calls=40))

    assert len(lesson.calls) == 40
    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "done"}


def test_token_cap_ends_the_task_before_the_next_model_call(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    first = _with_usage(_tool_turn("lesson.read", {"lesson_id": "l1"}, "c1"), 70000)
    client = ScriptedClient([first, FINAL_TURN])

    outcome = _run([lesson], client, agent_loop.Budget(tokens=60000))

    assert len(lesson.calls) == 1
    assert len(client.messages) == 1
    assert outcome.status == "error"
    assert outcome.code == "budget_exhausted"
    assert outcome.proposal is None


def test_a_task_within_the_token_cap_completes(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    first = _with_usage(_tool_turn("lesson.read", {"lesson_id": "l1"}, "c1"), 100)
    client = ScriptedClient([first, FINAL_TURN])

    outcome = _run([lesson], client, agent_loop.Budget(tokens=60000))

    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "done"}


def test_tokens_exactly_at_the_cap_still_complete(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    first = _with_usage(_tool_turn("lesson.read", {"lesson_id": "l1"}, "c1"), 60000)
    client = ScriptedClient([first, FINAL_TURN])

    outcome = _run([lesson], client, agent_loop.Budget(tokens=60000))

    assert outcome.status == "ok"
    assert outcome.proposal == {"text": "done"}


def test_wall_clock_ends_the_task_with_budget_exhausted(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient(
        [_tool_turn("lesson.read", {"lesson_id": "l1"}, "c1"), FINAL_TURN], delay=0.3
    )

    outcome = _run([lesson], client, agent_loop.Budget(seconds=0.05))

    assert outcome.status == "error"
    assert outcome.code == "budget_exhausted"
    assert outcome.proposal is None
    assert outcome.events[-1]["reason"] == "time"


def test_missing_llm_config_returns_provider_unavailable(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    from mytutoros.services.llm import LLMConfigError

    def missing_config():
        raise LLMConfigError("missing provider key")

    monkeypatch.setattr("mytutoros.services.llm.get_llm_config", missing_config)

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            TASK, [RecordingTool("lesson.read")], agent_loop.Budget(), session=_SESSION
        )
    )

    assert outcome.status == "error"
    assert outcome.code == "provider_unavailable"
    assert outcome.proposal is None


def test_client_build_failure_returns_provider_unavailable(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    llm = SimpleNamespace(
        binding="openai",
        model="gpt-4o-mini",
        api_key="test-key",
        base_url="https://fake.invalid/v1",
        api_version=None,
        extra_headers=None,
        reasoning_effort=None,
    )
    monkeypatch.setattr("mytutoros.services.llm.get_llm_config", lambda: llm)
    monkeypatch.setattr(
        "mytutoros.runtime.agentic.client.can_use_native_tool_calling",
        lambda **kwargs: True,
    )

    def cannot_build(config):
        raise RuntimeError("cannot build client")

    monkeypatch.setattr("mytutoros.runtime.agentic.client.build_openai_client", cannot_build)

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            TASK, [RecordingTool("lesson.read")], agent_loop.Budget(), session=_SESSION
        )
    )

    assert outcome.status == "error"
    assert outcome.code == "provider_unavailable"
    assert outcome.proposal is None


def test_unexpected_loop_failure_returns_an_error_outcome(monkeypatch):
    _stub_identity_and_course(monkeypatch)

    async def explode(**kwargs):
        raise RuntimeError("loop exploded")

    monkeypatch.setattr(agent_loop, "run_agentic_loop", explode)
    client = ScriptedClient([FINAL_TURN])

    outcome = _run([RecordingTool("lesson.read")], client)

    assert outcome.status == "error"
    assert outcome.code == "provider_unavailable"
    assert outcome.proposal is None


def _db_task(course_id, actor):
    # The server-side row shape: the task type and user/tenant come from the row,
    # never from a model argument.
    return {
        "task_type": "builder_chat",
        "prompt": "help me",
        "course_id": course_id,
        "user_id": actor.user_id,
        "tenant_id": actor.tenant_id,
    }


def _spy_course_check(monkeypatch):
    calls = []
    real = course_service.authorize_course_action

    def spy(session, actor, course_id, action):
        calls.append((course_id, action))
        return real(session, actor, course_id, action)

    monkeypatch.setattr(course_service, "authorize_course_action", spy)
    return calls


def test_own_course_passes_the_real_course_check(planner_db, monkeypatch):
    session, actor, _, *_ = planner_db
    course_id = session.scalar(select(CourseDraft.id).where(CourseDraft.owner_id == actor.user_id))
    calls = _spy_course_check(monkeypatch)
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient([FINAL_TURN])

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            _db_task(course_id, actor),
            [lesson],
            agent_loop.Budget(),
            session=session,
            client=client,
        )
    )

    assert outcome.status == "ok"
    assert calls == [(course_id, "course.edit")]


def test_cross_tenant_course_returns_not_found(planner_db, monkeypatch):
    session, actor, outsider, *_ = planner_db
    other_course = UUID(
        course_service.create_course(session, outsider, {"title": "Other", "modules": []})["id"]
    )
    calls = _spy_course_check(monkeypatch)
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient([_tool_turn("lesson.read", {"lesson_id": "l1"}, "c1"), FINAL_TURN])

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            _db_task(other_course, actor),
            [lesson],
            agent_loop.Budget(),
            session=session,
            client=client,
        )
    )

    assert lesson.calls == []
    assert outcome.status == "error"
    assert outcome.code == "not_found"
    assert outcome.proposal is None
    assert calls == [(other_course, "course.edit")]


def test_cross_tenant_read_only_course_returns_not_found(planner_db, monkeypatch):
    session, actor, outsider, *_ = planner_db
    other_course = UUID(
        course_service.create_course(session, outsider, {"title": "Other", "modules": []})["id"]
    )
    calls = _spy_course_check(monkeypatch)
    task = _db_task(other_course, actor)
    task["task_type"] = "learner_chat"
    lesson = RecordingTool("lesson.read")
    client = ScriptedClient([_tool_turn("lesson.read", {"lesson_id": "l1"}, "c1"), FINAL_TURN])

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            task,
            [lesson],
            agent_loop.Budget(),
            session=session,
            client=client,
        )
    )

    assert lesson.calls == []
    assert outcome.status == "error"
    assert outcome.code == "not_found"
    assert outcome.proposal is None
    assert calls == [(other_course, "course.read")]
