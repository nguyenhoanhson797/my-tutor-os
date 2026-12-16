"""The deepagents engine reuses the platform's gates; these tests run offline on a scripted model."""

import asyncio
from contextlib import contextmanager, nullcontext
import json
import time
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.core.tool_protocol import ToolDefinition, ToolParameter, ToolResult
from mytutoros.platform.agent import deepagents_runner, modes, run_limits
from mytutoros.platform.agent.deepagents_runner import (
    FILESYSTEM_TOOLS,
    build_subagents,
    deepagents_fallback_reason,
    engine_name,
    run_deepagents_agent,
    uses_deepagents,
)
from mytutoros.platform.agent.loop import PLATFORM_TOOL_ALLOWLIST, Budget, authorize_tool_call
from mytutoros.platform.agent.tool_names import ToolNames
from mytutoros.runtime.agentic.usage import UsageTracker

ACTOR = SimpleNamespace(user_id=uuid4(), tenant_id=uuid4(), permissions=frozenset())


class RecordingTool:
    """A registry tool that records the arguments it was really called with."""

    def __init__(self, name, parameter="lesson_id"):
        self.name = name
        self._parameter = parameter
        self.calls = []

    def get_definition(self):
        return ToolDefinition(
            name=self.name,
            description=f"Fake {self.name}.",
            parameters=[ToolParameter(name=self._parameter, type="string", required=False)],
        )

    async def execute(self, **kwargs):
        self.calls.append(kwargs)
        return ToolResult(content=f"{self.name} ok")


def tool_call(name, arguments, call_id=None):
    return SimpleNamespace(
        id=call_id or f"call_{uuid4().hex[:8]}",
        function=SimpleNamespace(name=name, arguments=json.dumps(arguments)),
    )


def reply(content="", calls=(), reasoning=None):
    message = SimpleNamespace(content=content, tool_calls=list(calls) or None)
    if reasoning:
        message.reasoning_content = reasoning
    return SimpleNamespace(
        choices=[SimpleNamespace(message=message)],
        usage=SimpleNamespace(prompt_tokens=10, completion_tokens=5, total_tokens=15),
    )


def chunk(content=None, *, reasoning=None, tool_calls=None):
    delta = SimpleNamespace(content=content, tool_calls=tool_calls or None)
    if reasoning is not None:
        delta.reasoning_content = reasoning
    return SimpleNamespace(choices=[SimpleNamespace(delta=delta)], usage=None)


def usage_chunk(prompt_tokens=10, completion_tokens=5, total_tokens=15):
    return SimpleNamespace(
        choices=[],
        usage=SimpleNamespace(
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=total_tokens,
        ),
    )


def tool_delta(index=0, *, call_id=None, name=None, arguments=None):
    return SimpleNamespace(
        index=index,
        id=call_id,
        function=SimpleNamespace(name=name, arguments=arguments),
    )


class StreamedReply:
    """A scripted streamed response, with a ``closed`` flag the runner must set on cancel."""

    def __init__(self, chunks=None, *, generator=None):
        self.chunks = list(chunks or [])
        self._generator = generator
        self.closed = False
        self._active = None

    def __aiter__(self):
        self._active = self._iterate()
        return self

    async def __anext__(self):
        if self._active is None:
            self._active = self._iterate()
        return await self._active.__anext__()

    async def _iterate(self):
        try:
            if self._generator is not None:
                async for item in self._generator():
                    yield item
            else:
                for item in self.chunks:
                    yield item
        finally:
            self.closed = True

    async def aclose(self):
        self.closed = True
        if self._active is not None:
            await self._active.aclose()


async def _stream_from_reply(response):
    """Split a plain scripted reply into streaming chunks, preserving its semantics."""
    message = response.choices[0].message
    reasoning = getattr(message, "reasoning_content", None) or getattr(message, "reasoning", None)
    if reasoning:
        yield chunk(reasoning=reasoning)
    content = message.content or ""
    if content:
        if len(content) > 1:
            middle = len(content) // 2
            yield chunk(content[:middle])
            yield chunk(content[middle:])
        else:
            yield chunk(content)
    for index, call in enumerate(message.tool_calls or []):
        raw = call.function.arguments or "{}"
        if len(raw) > 1:
            middle = len(raw) // 2
            yield chunk(
                tool_calls=[
                    tool_delta(
                        index,
                        call_id=call.id,
                        name=call.function.name,
                        arguments=raw[:middle],
                    )
                ]
            )
            yield chunk(tool_calls=[tool_delta(index, arguments=raw[middle:])])
        else:
            yield chunk(
                tool_calls=[
                    tool_delta(index, call_id=call.id, name=call.function.name, arguments=raw)
                ]
            )
    if getattr(response, "usage", None) is not None:
        yield SimpleNamespace(choices=[], usage=response.usage)


class ScriptedClient:
    """An OpenAI-shaped client that replays replies/streams and records every request."""

    def __init__(self, script):
        self.script = list(script)
        self.requests = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    async def _create(self, **kwargs):
        self.requests.append(kwargs)
        item = self.script.pop(0) if self.script else reply("done")
        if not kwargs.get("stream"):
            return item
        if isinstance(item, StreamedReply):
            return item
        if hasattr(item, "__aiter__"):
            return item
        return StreamedReply(generator=lambda item=item: _stream_from_reply(item))

    def tool_names(self, role=None):
        names = set()
        for request in self.requests:
            system = request["messages"][0]["content"]
            if role is None or role in system:
                names |= {item["function"]["name"] for item in request.get("tools") or []}
        return names


@contextmanager
def fake_session_factory():
    yield object()


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch):
    """Freeze the run's wall clock so scheduling cannot spend the time budget.

    The runner reads only ``time.monotonic`` (to compute the run's deadline), so replacing that
    name in its module is a fake clock that no real elapsed time can advance. Under a full gate
    (four xdist workers plus web jobs) the same scripted run can take longer than its
    ``Budget(seconds=20)`` and fail with ``budget_exhausted`` while the run itself is fine.
    These tests assert on tool calls and tokens, so time must never decide them.
    """
    monkeypatch.setattr(deepagents_runner, "time", SimpleNamespace(monotonic=lambda: 0.0))


@pytest.fixture(autouse=True)
def bypass_authorization(monkeypatch):
    monkeypatch.setattr(deepagents_runner, "task_actor", lambda session, task: ACTOR)
    monkeypatch.setattr(deepagents_runner, "resolve_course_id", lambda *args: (None, False))
    monkeypatch.setattr(deepagents_runner, "authorize_task_scope", lambda *args, **kwargs: None)


def task(task_type="home_chat"):
    return {
        "task_type": task_type,
        "user_id": str(uuid4()),
        "tenant_id": str(uuid4()),
        "inputs": {"message": "What should I study next?"},
    }


def run(
    client,
    tools,
    budget=None,
    events=None,
    task_type="home_chat",
    record=None,
    task_id=None,
    emit=None,
):
    emit_sink = emit
    if emit_sink is None and events is not None:

        def emit_sink(kind, payload):
            events.append((kind, payload))

    return asyncio.run(
        run_deepagents_agent(
            task(task_type),
            tools,
            budget or Budget(tool_calls=5, seconds=20, tokens=100000),
            client=client,
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            emit=emit_sink,
            record=record,
            task_id=task_id,
            usage=UsageTracker(model="test-model"),
        )
    )


def delta_text(events):
    return "".join(payload["text"] for kind, payload in events if kind == "content_delta")


def all_tools():
    return [
        RecordingTool("outline.read", "course_id"),
        RecordingTool("lesson.read"),
        RecordingTool("lesson.search", "query"),
        RecordingTool("memory.remember", "text"),
        RecordingTool("propose.add_block", "text"),
    ]


# -- engine selection ---------------------------------------------------------------------


def test_the_default_engine_is_deepagents_for_every_task_type(monkeypatch):
    monkeypatch.delenv("PLATFORM_AGENT_ENGINE", raising=False)
    monkeypatch.delenv("PLATFORM_AGENT_DEEPAGENTS_TASKS", raising=False)
    assert engine_name() == "deepagents"
    # All seven task types the platform agent has run on it when the package is installed.
    for task_type in PLATFORM_TOOL_ALLOWLIST:
        assert uses_deepagents(task_type) is True
    assert uses_deepagents("not_a_task") is False


def test_the_loop_and_langgraph_stay_explicit_opt_in_fallbacks(monkeypatch):
    monkeypatch.delenv("PLATFORM_AGENT_DEEPAGENTS_TASKS", raising=False)
    for name in ("loop", "tool_loop", "langgraph"):
        monkeypatch.setenv("PLATFORM_AGENT_ENGINE", name)
        assert engine_name() in {"loop", "langgraph"}
        assert uses_deepagents("home_chat") is False
        assert deepagents_fallback_reason("home_chat") is None


def test_a_missing_package_or_unconfigured_task_falls_back_with_a_reason(monkeypatch):
    monkeypatch.delenv("PLATFORM_AGENT_ENGINE", raising=False)
    monkeypatch.delenv("PLATFORM_AGENT_DEEPAGENTS_TASKS", raising=False)
    monkeypatch.setattr(deepagents_runner, "deepagents_installed", lambda: False)
    assert uses_deepagents("home_chat") is False
    assert deepagents_fallback_reason("home_chat") == "not_installed"

    monkeypatch.setattr(deepagents_runner, "deepagents_installed", lambda: True)
    monkeypatch.setenv("PLATFORM_AGENT_DEEPAGENTS_TASKS", "home_chat")
    assert uses_deepagents("home_chat") is True
    assert deepagents_fallback_reason("builder_chat") == "task_not_configured"

    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "not_an_engine")
    assert uses_deepagents("home_chat") is False
    assert deepagents_fallback_reason("home_chat") == "unknown_engine"


def test_deepagents_covers_every_task_type_by_default_and_honours_a_list(monkeypatch):
    monkeypatch.delenv("PLATFORM_AGENT_ENGINE", raising=False)
    monkeypatch.delenv("PLATFORM_AGENT_DEEPAGENTS_TASKS", raising=False)
    for task_type in PLATFORM_TOOL_ALLOWLIST:
        assert uses_deepagents(task_type) is True
    assert uses_deepagents("not_a_task") is False
    monkeypatch.setenv("PLATFORM_AGENT_DEEPAGENTS_TASKS", "home_chat, recommend, bogus")
    assert uses_deepagents("home_chat") is True
    assert uses_deepagents("recommend") is True
    assert uses_deepagents("builder_chat") is False


def test_an_unknown_task_type_is_refused_by_the_runner():
    outcome = run(ScriptedClient([]), all_tools(), task_type="not_a_task")
    assert outcome.status == "error" and outcome.code == "validation_error"


@pytest.mark.requires_package("deepagents")
def test_a_rejected_member_key_fails_once_as_provider_key_rejected(monkeypatch):
    """A 401 on a saved key is terminal, not a retryable provider outage.

    The SDK's AuthenticationError is raised from the model call on the member's own key. The run
    must stop after that one call and name the rejected key, and the key itself must not appear
    in the outcome.
    """
    import httpx
    import openai

    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    secret = "sk-member-item198-fixture"
    attempts = []

    class RejectingClient:
        def __init__(self):
            self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

        async def _create(self, **kwargs):
            attempts.append(kwargs)
            request = httpx.Request("POST", "https://member.example.test/v1/chat/completions")
            response = httpx.Response(401, request=request, json={"error": {"message": "bad"}})
            raise openai.AuthenticationError(
                "bad key", response=response, body={"error": {"message": "bad"}}
            )

    resolved = ResolvedTurn(
        provider="profile:1",
        model="gpt-4o-mini",
        base_url="https://member.example.test/v1",
        api_key=secret,
        binding="custom",
        billing="byok",
    )
    monkeypatch.setattr(deepagents_runner, "resolve_turn", lambda *args, **kwargs: resolved)
    monkeypatch.setattr(
        deepagents_runner,
        "_production_llm",
        lambda resolved, *, limits=None, params=None: (
            RejectingClient(),
            resolved.model,
            resolved.binding,
            {"max_tokens": 16},
        ),
    )

    outcome = asyncio.run(
        run_deepagents_agent(
            task(),
            all_tools(),
            Budget(tool_calls=5, seconds=20, tokens=100000),
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            usage=UsageTracker(model="gpt-4o-mini"),
        )
    )

    assert outcome.status == "error"
    assert outcome.code == "provider_key_rejected"
    assert outcome.events == [{"type": "error", "code": "provider_key_rejected"}]
    assert len(attempts) == 1, "a rejected key is never retried"
    assert secret not in repr(outcome)


@pytest.mark.requires_package("deepagents")
def test_a_platform_key_401_keeps_the_provider_unavailable_code(monkeypatch):
    """The 401 rule is for a member's own key only; the platform key keeps its own code."""
    import httpx
    import openai

    attempts = []

    class RejectingClient:
        def __init__(self):
            self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

        async def _create(self, **kwargs):
            attempts.append(kwargs)
            request = httpx.Request("POST", "https://platform.example.test/v1/chat/completions")
            response = httpx.Response(401, request=request, json={"error": {"message": "bad"}})
            raise openai.AuthenticationError(
                "bad key", response=response, body={"error": {"message": "bad"}}
            )

    outcome = asyncio.run(
        run_deepagents_agent(
            task(),
            all_tools(),
            Budget(tool_calls=5, seconds=20, tokens=100000),
            client=RejectingClient(),
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            usage=UsageTracker(model="test-model"),
        )
    )

    assert outcome.code == "provider_unavailable"
    assert len(attempts) == 1


@pytest.mark.requires_package("deepagents")
def test_a_member_key_refusal_that_is_not_a_401_stays_provider_unavailable(monkeypatch):
    import httpx
    import openai

    from mytutoros.platform.agent.turn_credentials import ResolvedTurn

    class ServerErrorClient:
        def __init__(self):
            self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

        async def _create(self, **kwargs):
            request = httpx.Request("POST", "https://member.example.test/v1/chat/completions")
            response = httpx.Response(503, request=request, json={"error": {"message": "down"}})
            raise openai.InternalServerError(
                "down", response=response, body={"error": {"message": "down"}}
            )

    resolved = ResolvedTurn(
        provider="profile:1",
        model="gpt-4o-mini",
        base_url="https://member.example.test/v1",
        api_key="sk-member-503",
        binding="custom",
        billing="byok",
    )
    monkeypatch.setattr(deepagents_runner, "resolve_turn", lambda *args, **kwargs: resolved)
    monkeypatch.setattr(
        deepagents_runner,
        "_production_llm",
        lambda resolved, *, limits=None, params=None: (
            ServerErrorClient(),
            resolved.model,
            resolved.binding,
            {"max_tokens": 16},
        ),
    )

    outcome = asyncio.run(
        run_deepagents_agent(
            task(),
            all_tools(),
            Budget(tool_calls=5, seconds=20, tokens=100000),
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            usage=UsageTracker(model="gpt-4o-mini"),
        )
    )

    assert outcome.code == "provider_unavailable"


def test_a_rejected_member_key_is_a_terminal_failure_and_an_outage_is_not():
    from mytutoros.platform.agent import tasks

    assert "provider_key_rejected" in tasks._NO_RETRY_CODES
    assert "provider_unavailable" not in tasks._NO_RETRY_CODES


@pytest.mark.requires_package("deepagents")
@pytest.mark.parametrize("task_type", sorted(PLATFORM_TOOL_ALLOWLIST))
def test_every_task_type_runs_and_answers(task_type):
    client = ScriptedClient([reply("An answer.")])
    outcome = run(client, all_tools(), task_type=task_type)
    assert outcome.status == "ok", (task_type, outcome)
    assert outcome.proposal == {"text": "An answer."}
    offered = client.tool_names()
    assert not offered & FILESYSTEM_TOOLS
    # Only what the task type's allowlist (in its mode) lets through is ever offered.
    for name in offered - {"write_todos", "task", "skill_read", "mode_switch"}:
        internal = ToolNames(t.name for t in all_tools()).internal(name)
        assert authorize_tool_call(task_type, internal, modes.mode_for_task_type(task_type))


@pytest.mark.requires_package("deepagents")
@pytest.mark.parametrize(
    ("task_type", "max_tokens", "max_chars"),
    [("home_chat", 1700, 8500), ("learner_chat", 1950, 9500)],
)
def test_the_slim_chat_harness_drops_planning_and_delegation_and_fits_the_budget(
    task_type, max_tokens, max_chars
):
    """home_chat and learner_chat get no write_todos, no task tool, and a leaner request."""
    from mytutoros.platform.agent.tools import build_agent_tools

    tools = build_agent_tools(
        task_type,
        context={"message": "What should I study next?"},
        emit=lambda *args: None,
        usage=UsageTracker(model="test-model"),
        max_quiz_blocks=5,
    )
    client = ScriptedClient([reply("An answer.")])
    outcome = run(client, tools, task_type=task_type)
    assert outcome.status == "ok", outcome
    request = client.requests[0]
    offered = {tool["function"]["name"] for tool in request.get("tools") or []}
    assert "write_todos" not in offered and "task" not in offered
    assert {"skill_read", "mode_switch"} <= offered
    system = request["messages"][0]["content"]
    assert "write_todos" not in system
    assert "task tool" not in system and "Delegate" not in system
    # Empty required arrays are not sent; no schema lost a field or constraint.
    for tool in request.get("tools") or []:
        assert tool["function"]["parameters"].get("required") != []
    compact = json.dumps(request, ensure_ascii=False, separators=(",", ":"))
    assert len(compact) <= max_chars
    try:
        import tiktoken

        encoding = tiktoken.get_encoding("cl100k_base")
    except Exception:
        encoding = None
    if encoding is not None:
        assert len(encoding.encode(compact)) <= max_tokens


@pytest.mark.requires_package("deepagents")
def test_two_home_chat_turns_share_a_byte_stable_cacheable_prefix():
    """The system message and sorted tool schemas are identical bytes across turns and inputs."""
    from mytutoros.platform.agent.tools import build_agent_tools

    def capture(context, *, reverse=False):
        tools = build_agent_tools(
            "home_chat",
            context={"message": "What should I study next?"},
            emit=lambda *args: None,
            usage=UsageTracker(model="test-model"),
            max_quiz_blocks=5,
        )
        if reverse:
            tools = list(reversed(tools))
        client = ScriptedClient([reply("An answer.")])
        outcome = asyncio.run(
            run_deepagents_agent(
                task(),
                tools,
                Budget(tool_calls=5, seconds=20, tokens=100000),
                client=client,
                session_factory=fake_session_factory,
                context=context,
                usage=UsageTracker(model="test-model"),
            )
        )
        assert outcome.status == "ok", outcome
        return client.requests[0]

    first = capture({"message": "First turn"})
    second = capture({"message": "Second turn"})
    reversed_input = capture({"message": "First turn"}, reverse=True)
    assert first["messages"][1]["content"] != second["messages"][1]["content"]

    def prefix(request):
        return json.dumps(
            {"messages": request["messages"][:1], "tools": request.get("tools") or []},
            ensure_ascii=False,
            separators=(",", ":"),
        ).encode("utf-8")

    assert prefix(first) == prefix(second)
    assert prefix(first) == prefix(reversed_input)
    names = [tool["function"]["name"] for tool in first["tools"]]
    assert names == sorted(names)
    try:
        import tiktoken

        encoding = tiktoken.get_encoding("cl100k_base")
    except Exception:
        encoding = None
    if encoding is not None:
        # Measured ~1,600 tokens: the stable system + tool prefix is the cacheable share.
        assert len(encoding.encode(prefix(first).decode("utf-8"))) >= 1000


@pytest.mark.requires_package("deepagents")
def test_deepseek_prompt_cache_hit_tokens_reach_cache_read_usage():
    """DeepSeek's streaming usage field maps through usage_frame into the tracked cache reads."""
    provider_usage = SimpleNamespace(
        prompt_tokens=1200,
        completion_tokens=12,
        total_tokens=1212,
        prompt_cache_hit_tokens=768,
        prompt_cache_miss_tokens=432,
    )
    stream = StreamedReply([chunk(content="hi"), SimpleNamespace(choices=[], usage=provider_usage)])
    client = ScriptedClient([stream])
    tracker = UsageTracker(model="test-model")
    outcome = asyncio.run(
        run_deepagents_agent(
            task(),
            all_tools(),
            Budget(tool_calls=5, seconds=20, tokens=100000),
            client=client,
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            usage=tracker,
        )
    )
    assert outcome.status == "ok", outcome
    assert outcome.usage["prompt_tokens"] == 1200
    assert outcome.usage["cache_read_tokens"] == 768
    assert tracker.cache_read_tokens == 768


@pytest.mark.requires_package("deepagents")
@pytest.mark.parametrize(
    "task_type",
    sorted(set(PLATFORM_TOOL_ALLOWLIST) - deepagents_runner.SLIM_CHAT_TASK_TYPES),
)
def test_non_chat_tasks_keep_planning_and_delegation(task_type):
    client = ScriptedClient([reply("ok")])
    outcome = run(client, all_tools(), task_type=task_type)
    assert outcome.status == "ok", outcome
    offered = client.tool_names()
    assert {"write_todos", "task"} <= offered
    assert "write_todos" in client.requests[0]["messages"][0]["content"]


@pytest.mark.requires_package("deepagents")
def test_mode_switch_is_validated_by_the_shared_switch_and_changes_what_the_model_sees():
    tools = all_tools()
    client = ScriptedClient(
        [
            reply(calls=[tool_call("mode_switch", {"mode": "teach", "reason": "practise"})]),
            reply("Let us practise."),
        ]
    )
    events = []
    work = task("home_chat")
    work["inputs"] = {"message": "quiz me", "enrollment_id": "e1", "lesson_id": "l1"}
    outcome = asyncio.run(
        run_deepagents_agent(
            work,
            tools,
            Budget(tool_calls=5, seconds=20, tokens=100000),
            client=client,
            session_factory=fake_session_factory,
            emit=lambda kind, payload: events.append((kind, payload)),
            usage=UsageTracker(model="test-model"),
        )
    )
    assert outcome.status == "ok", outcome
    changed = [p for k, p in events if k == "status" and p.get("code") == "mode_changed"]
    assert changed and changed[0]["to"] == "teach"
    before, after = client.requests[0], client.requests[1]
    assert "chat mode" in before["messages"][0]["content"]
    assert "teach mode" in after["messages"][0]["content"]


@pytest.mark.requires_package("deepagents")
def test_a_refused_mode_switch_leaves_the_mode_alone():
    # Build mode needs a course (or a creator); this actor is neither.
    client = ScriptedClient(
        [reply(calls=[tool_call("mode_switch", {"mode": "build"})]), reply("Staying in chat.")]
    )
    events = []
    outcome = run(client, all_tools(), events=events)
    assert outcome.status == "ok"
    assert not [p for k, p in events if k == "status" and p.get("code") == "mode_changed"]
    assert "chat mode" in client.requests[1]["messages"][0]["content"]


@pytest.mark.requires_package("deepagents")
def test_skill_read_returns_a_card_through_the_host():
    client = ScriptedClient(
        [
            reply(calls=[tool_call("skill_read", {"name": "no-such-skill"})]),
            reply("done"),
        ]
    )
    events = []
    outcome = run(client, all_tools(), events=events)
    assert outcome.status == "ok"
    assert any(k == "tool_call" and p["name"] == "skill.read" for k, p in events)


# -- the run ------------------------------------------------------------------------------


@pytest.mark.requires_package("deepagents")
def test_plans_reads_a_lesson_and_answers_with_timeline_events():
    tools = all_tools()
    lesson = tools[1]
    client = ScriptedClient(
        [
            reply(
                calls=[
                    tool_call(
                        "write_todos",
                        {"todos": [{"content": "Read lesson", "status": "in_progress"}]},
                    )
                ],
                reasoning="Plan first.",
            ),
            reply(calls=[tool_call("lesson_read", {"lesson_id": "abc"})]),
            reply("Start with lesson one."),
        ]
    )
    events = []
    # builder_chat keeps the planning harness; home_chat and learner_chat do not.
    outcome = run(client, tools, events=events, task_type="builder_chat")
    assert outcome.status == "ok", outcome
    assert outcome.proposal == {"text": "Start with lesson one."}
    assert len(lesson.calls) == 1
    kinds = [kind for kind, _ in events]
    assert "thinking" in kinds
    status = [payload for kind, payload in events if kind == "status"]
    assert status and status[0]["code"] == "todo_updated" and status[0]["total"] == 1
    call = next(payload for kind, payload in events if kind == "tool_call")
    assert call["name"] == "lesson.read" and call["label"]
    assert any(kind == "tool_result" and payload["ok"] for kind, payload in events)
    assert outcome.usage["total_tokens"] > 0


@pytest.mark.requires_package("deepagents")
def test_a_tool_outside_the_task_allowlist_is_never_offered_or_run():
    tools = all_tools()
    propose = tools[4]
    client = ScriptedClient(
        [
            reply(calls=[tool_call("propose_add_block", {"text": "x"})]),
            reply("I cannot change the course."),
        ]
    )
    outcome = run(client, tools)
    assert outcome.status == "ok"
    assert propose.calls == []
    # home_chat's allowlist has no lesson.search and no propose.*: neither reaches the model.
    offered = client.tool_names()
    assert "propose_add_block" not in offered and "lesson_search" not in offered
    assert {"lesson_read", "outline_read", "memory_remember"} <= offered


@pytest.mark.requires_package("deepagents")
def test_the_model_cannot_override_the_actor_or_course():
    tools = all_tools()
    lesson = tools[1]
    client = ScriptedClient(
        [
            reply(
                calls=[
                    tool_call(
                        "lesson_read",
                        {"lesson_id": "abc", "_actor": "attacker", "course_id": "someone-elses"},
                    )
                ]
            ),
            reply("ok"),
        ]
    )
    outcome = run(client, tools)
    assert outcome.status == "ok"
    (call,) = lesson.calls
    assert call["_actor"] is ACTOR
    assert call["course_id"] is None
    assert call["lesson_id"] == "abc"


@pytest.mark.requires_package("deepagents")
def test_the_tool_call_budget_stops_the_run():
    tools = all_tools()
    lesson = tools[1]
    script = [reply(calls=[tool_call("lesson_read", {"lesson_id": str(n)})]) for n in range(10)]
    outcome = run(
        ScriptedClient(script), tools, budget=Budget(tool_calls=2, seconds=20, tokens=100000)
    )
    assert outcome.status == "error" and outcome.code == "budget_exhausted"
    assert len(lesson.calls) == 2


@pytest.mark.requires_package("deepagents")
def test_the_token_budget_stops_the_run():
    tools = all_tools()
    script = [reply(calls=[tool_call("lesson_read", {"lesson_id": str(n)})]) for n in range(10)]
    outcome = run(
        ScriptedClient(script), tools, budget=Budget(tool_calls=40, seconds=20, tokens=20)
    )
    assert outcome.status == "error" and outcome.code == "budget_exhausted"


# -- what is switched off -----------------------------------------------------------------


@pytest.mark.requires_package("deepagents")
def test_filesystem_and_shell_tools_are_absent_from_every_agent():
    tools = all_tools()
    client = ScriptedClient(
        [
            reply(
                calls=[
                    tool_call(
                        "task",
                        {"description": "find the lesson", "subagent_type": "researcher"},
                    )
                ]
            ),
            reply("Found it."),
            reply("Here is the answer."),
        ]
    )
    outcome = run(client, tools, task_type="builder_chat")
    assert outcome.status == "ok", outcome
    offered = client.tool_names()
    assert not offered & FILESYSTEM_TOOLS
    assert {"write_todos", "task"} <= offered
    # No general-purpose sub-agent: only the two read-only ones are offered for delegation.
    task_tool_request = next(
        r for r in client.requests if "task" in {t["function"]["name"] for t in r["tools"]}
    )
    task_description = next(
        t for t in task_tool_request["tools"] if t["function"]["name"] == "task"
    )
    text = task_description["function"]["description"]
    assert "- lesson-critic:" in text and "- researcher:" in text
    assert "- general-purpose:" not in text


@pytest.mark.requires_package("deepagents")
def test_a_subagent_has_only_read_tools_and_spends_the_parents_budget():
    tools = all_tools()
    lesson = tools[1]
    client = ScriptedClient(
        [
            reply(
                calls=[
                    tool_call("task", {"description": "check it", "subagent_type": "lesson-critic"})
                ]
            ),
            # the critic reads a lesson (one budgeted call), then reports
            reply(calls=[tool_call("lesson_read", {"lesson_id": "abc"})]),
            reply("The draft matches the lesson."),
            reply("Final answer."),
        ]
    )
    budget = Budget(tool_calls=5, seconds=20, tokens=100000)
    outcome = run(client, tools, budget=budget, task_type="builder_chat")
    assert outcome.status == "ok", outcome
    assert len(lesson.calls) == 1
    assert budget.used_tool_calls == 1
    critic = client.tool_names(role="lesson critic")
    assert critic == {"lesson_read", "outline_read"} | (critic & {"write_todos"})
    assert "task" not in critic
    for forbidden in ("propose_add_block", "memory_remember", "mode_switch", "lesson_search"):
        assert forbidden not in critic


@pytest.mark.requires_package("deepagents")
def test_a_delegation_opens_and_closes_a_child_span_under_the_master():
    from mytutoros.platform.agent import events as agent_events

    tools = all_tools()
    client = ScriptedClient(
        [
            reply(calls=[tool_call("task", {"description": "dig", "subagent_type": "researcher"})]),
            reply(calls=[tool_call("lesson_read", {"lesson_id": "abc"})]),
            reply("The lesson matches."),
            reply("Final answer."),
        ]
    )
    recorded = []
    master = uuid4()
    outcome = run(
        client,
        tools,
        record=lambda kind, payload: recorded.append((kind, payload)),
        task_id=master,
        task_type="builder_chat",
    )
    assert outcome.status == "ok", outcome
    kinds = [kind for kind, _payload in recorded]
    assert kinds[0] == "run.started"
    started = next(payload for kind, payload in recorded if kind == "agent.started")
    finished = next(payload for kind, payload in recorded if kind == "agent.finished")
    assert started["agent_key"] == "researcher"
    assert started["parent_span_id"] == str(master)
    assert started["span_id"] != str(master)
    assert finished["agent_key"] == "researcher"
    assert finished["span_id"] == started["span_id"]
    assert finished["parent_span_id"] == str(master)
    assert finished["status"] == "ok"
    assert finished["tokens"] > 0, "the delegation's model calls are attributed to its span"
    assert kinds.index("agent.started") < kinds.index("agent.finished")
    assert agent_events.current_delegation(master) is None, "no delegation leaks past the run"


@pytest.mark.requires_package("deepagents")
def test_a_subagent_that_exhausts_the_shared_budget_stops_the_whole_run():
    tools = all_tools()
    client = ScriptedClient(
        [reply(calls=[tool_call("task", {"description": "dig", "subagent_type": "researcher"})])]
        + [reply(calls=[tool_call("lesson_read", {"lesson_id": str(n)})]) for n in range(10)]
    )
    outcome = run(
        client,
        tools,
        budget=Budget(tool_calls=2, seconds=20, tokens=100000),
        task_type="builder_chat",
    )
    assert outcome.status == "error" and outcome.code == "budget_exhausted"


@pytest.mark.requires_package("deepagents")
def test_subagent_specs_are_scoped_and_exclude_writes_memory_and_mode_switch():
    tools = [*all_tools(), RecordingTool("mode.switch", "mode")]
    names = ToolNames(tool.name for tool in tools)
    host = SimpleNamespace()
    # The researcher gets lesson.search only where the task type authorized it.
    authorized = {"outline.read", "lesson.read", "memory.remember", "lesson.search"}
    specs = {
        s["name"]: s
        for s in build_subagents(tools, authorized=authorized, names=names, host=host, calls=[])
    }
    assert {t.name for t in specs["lesson-critic"]["tools"]} == {"outline_read", "lesson_read"}
    assert {t.name for t in specs["researcher"]["tools"]} == {
        "lesson_search",
        "outline_read",
        "lesson_read",
    }
    # home_chat does not authorize lesson.search, so there the researcher is not handed it.
    narrow = build_subagents(
        tools, authorized={"outline.read", "lesson.read"}, names=names, host=host, calls=[]
    )
    assert {t.name for t in next(s for s in narrow if s["name"] == "researcher")["tools"]} == {
        "outline_read",
        "lesson_read",
    }


@pytest.mark.requires_package("deepagents")
def test_the_runs_resolved_limits_set_the_output_cap_and_the_context_size():
    limits = run_limits.defaults_for("home_chat")
    client = ScriptedClient([reply("ok")])
    outcome = asyncio.run(
        run_deepagents_agent(
            task(),
            all_tools(),
            limits.as_budget(),
            client=client,
            session_factory=fake_session_factory,
            context={"message": "hi"},
            usage=UsageTracker(model="test-model"),
            limits=limits,
        )
    )
    assert outcome.status == "ok"
    assert client.requests[0]["max_tokens"] == limits.max_output_tokens


class _TraceRecorder:
    """The Langfuse surface a tracer uses, recording each observation's kind, name and updates."""

    def __init__(self):
        self.observations = []

    def create_trace_id(self, *, seed=None):
        return "trace-deepagents"

    def start_as_current_observation(self, **kwargs):
        record = {"kwargs": kwargs, "updates": []}
        self.observations.append(record)
        return _TraceRecorderContext(record)

    def start_observation(self, **kwargs):
        record = {"kwargs": kwargs, "updates": []}
        self.observations.append(record)
        return _TraceRecorderDetached(record)

    def create_event(self, **kwargs):
        self.observations.append({"kwargs": {"as_type": "event", **kwargs}, "updates": []})

    def create_score(self, **kwargs):
        return None

    def flush(self):
        return None


class _TraceRecorderContext:
    def __init__(self, record):
        self._record = record

    def __enter__(self):
        return SimpleNamespace(
            update=lambda **kwargs: self._record["updates"].append(kwargs),
            end=lambda: None,
        )

    def __exit__(self, *exc):
        return False


class _TraceRecorderDetached:
    def __init__(self, record):
        self._record = record

    def update(self, **kwargs):
        self._record["updates"].append(kwargs)

    def end(self):
        return None


def test_a_deepagents_run_records_model_calls_and_tool_spans_under_its_run():
    from mytutoros.platform.agent.tracing import TraceConfig, build_tracer

    client = _TraceRecorder()
    tracer = build_tracer(
        TraceConfig(
            enabled=True,
            public_key="pk-test",
            secret_key="sk-test",
            host="https://langfuse.test",
        ),
        client=client,
        attributes=lambda **kwargs: nullcontext(),
    )
    scripted = ScriptedClient(
        [
            reply(calls=[tool_call("skill_read", {"name": "no-such-skill"})]),
            reply("done"),
        ]
    )
    with tracer.run(
        run_id="run-deepagents",
        task_type="home_chat",
        tenant_id=str(uuid4()),
        user_id=str(uuid4()),
        session_id="conversation-df",
        input="What should I study next?",
    ) as traced:
        outcome = asyncio.run(
            run_deepagents_agent(
                task(),
                all_tools(),
                Budget(tool_calls=5, seconds=20, tokens=100000),
                client=scripted,
                session_factory=fake_session_factory,
                context={"message": "What should I study next?"},
                usage=UsageTracker(model="test-model"),
                tracer_run=traced,
            )
        )
    assert outcome.status == "ok"
    kinds = [record["kwargs"]["as_type"] for record in client.observations]
    names = [record["kwargs"].get("name") for record in client.observations]
    # The root first, then one generation per model call, with our tool call typed as a tool span.
    assert kinds[0] == "agent"
    assert kinds.count("generation") == len(scripted.requests) >= 2
    assert "tool_call:skill.read" in names
    assert kinds[names.index("tool_call:skill.read")] == "tool"
    # Each generation is priced at the run's own rate, so the calls add up to the run's total cost.
    costs = [
        update["cost_details"]["total"]
        for record in client.observations
        if record["kwargs"]["as_type"] == "generation"
        for update in record["updates"]
        if "cost_details" in update
    ]
    assert len(costs) == len(scripted.requests)
    assert outcome.usage["total_cost_usd"] > 0
    assert sum(costs) == pytest.approx(outcome.usage["total_cost_usd"])


# -- item 470: streaming model calls ------------------------------------------------------


@pytest.mark.requires_package("deepagents")
def test_a_plain_answer_streams_deltas_and_the_first_delta_arrives_before_the_stream_ends():
    events = []
    gate = asyncio.Event()
    state = {"first_before_end": False}

    def emit(kind, payload):
        events.append((kind, payload))
        if kind == "content_delta":
            gate.set()

    async def slow_tail():
        yield chunk(content="Hello")
        try:
            await asyncio.wait_for(gate.wait(), timeout=2.0)
            state["first_before_end"] = True
        except asyncio.TimeoutError:
            state["first_before_end"] = False
        yield chunk(content=" world")
        yield usage_chunk()

    stream = StreamedReply(generator=slow_tail)
    client = ScriptedClient([stream])
    outcome = run(client, all_tools(), emit=emit)

    assert outcome.status == "ok", outcome
    assert outcome.proposal == {"text": "Hello world"}
    assert state["first_before_end"] is True
    assert stream.closed is True
    assert delta_text(events) == "Hello world"
    assert client.requests[0]["stream"] is True
    assert client.requests[0]["stream_options"] == {"include_usage": True}


@pytest.mark.requires_package("deepagents")
def test_a_streamed_tool_call_assembles_partial_arguments_and_executes():
    tools = all_tools()
    lesson = tools[1]
    events = []

    async def tool_turn():
        yield chunk(
            tool_calls=[
                tool_delta(0, call_id="call_partial", name="lesson_read", arguments='{"lesson')
            ]
        )
        yield chunk(tool_calls=[tool_delta(0, arguments='_id": "abc"}')])
        yield usage_chunk()

    async def answer_turn():
        yield chunk(content="Start with ")
        yield chunk(content="lesson one.")
        yield usage_chunk()

    client = ScriptedClient(
        [StreamedReply(generator=tool_turn), StreamedReply(generator=answer_turn)]
    )
    outcome = run(client, tools, events=events)

    assert outcome.status == "ok", outcome
    assert outcome.proposal == {"text": "Start with lesson one."}
    assert len(lesson.calls) == 1
    assert lesson.calls[0]["lesson_id"] == "abc"
    assert delta_text(events) == "Start with lesson one."
    assert all(request.get("stream") is True for request in client.requests)


@pytest.mark.requires_package("deepagents")
def test_subagent_text_is_not_emitted_as_content_delta():
    client = ScriptedClient(
        [
            reply(calls=[tool_call("task", {"description": "dig", "subagent_type": "researcher"})]),
            reply("SUBAGENT PRIVATE REPORT"),
            reply("Parent answer."),
        ]
    )
    events = []
    outcome = run(client, all_tools(), events=events, task_type="builder_chat")

    assert outcome.status == "ok", outcome
    assert outcome.proposal == {"text": "Parent answer."}
    assert delta_text(events) == "Parent answer."
    assert "SUBAGENT PRIVATE REPORT" not in json.dumps(events)
    assert any(
        "researcher" in str(request["messages"][0].get("content", "")).lower()
        for request in client.requests
    ), "the sub-agent really did make its own streamed model call"
    assert all(request.get("stream") is True for request in client.requests)


@pytest.mark.requires_package("deepagents")
def test_streamed_usage_is_counted_from_the_final_usage_chunk():
    client = ScriptedClient([StreamedReply([chunk(content="Answer text"), usage_chunk(12, 8, 20)])])
    outcome = run(client, all_tools())

    assert outcome.status == "ok", outcome
    assert outcome.usage["prompt_tokens"] == 12
    assert outcome.usage["completion_tokens"] == 8
    assert outcome.usage["total_tokens"] == 20
    assert outcome.usage["total_calls"] == 1


@pytest.mark.requires_package("deepagents")
def test_a_stream_without_a_usage_chunk_uses_the_character_estimate():
    client = ScriptedClient([StreamedReply([chunk(content="Some text without usage.")])])
    outcome = run(client, all_tools())

    assert outcome.status == "ok", outcome
    assert outcome.usage["total_calls"] == 1
    assert outcome.usage["prompt_tokens"] > 0
    assert outcome.usage["completion_tokens"] > 0
    assert outcome.usage["total_tokens"] > 0


@pytest.mark.requires_package("deepagents")
def test_streamed_model_calls_still_record_model_call_events():
    recorded = []
    client = ScriptedClient([reply("Hi there.")])
    outcome = run(
        client,
        all_tools(),
        record=lambda kind, payload: recorded.append((kind, payload)),
    )

    assert outcome.status == "ok", outcome
    calls = [payload for kind, payload in recorded if kind == "model.call"]
    assert len(calls) == len(client.requests) == 1
    assert calls[0]["streamed"] is True
    assert calls[0]["tokens_total"] == 15
    assert client.requests[0]["stream"] is True


class LegacyClient:
    """A client from before streaming: rejects ``stream`` and returns plain responses."""

    def __init__(self, script):
        self.script = list(script)
        self.requests = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    async def _create(self, **kwargs):
        self.requests.append(kwargs)
        if kwargs.get("stream"):
            raise TypeError("create() got an unexpected keyword argument 'stream'")
        if "stream_options" in kwargs:
            raise TypeError("create() got an unexpected keyword argument 'stream_options'")
        if not self.script:
            return reply("done")
        return self.script.pop(0)


@pytest.mark.requires_package("deepagents")
def test_a_client_that_rejects_stream_falls_back_to_non_streaming():
    tools = all_tools()
    lesson = tools[1]
    client = LegacyClient(
        [
            reply(calls=[tool_call("lesson_read", {"lesson_id": "abc"})]),
            reply("Plain fallback answer."),
        ]
    )
    outcome = run(client, tools)

    assert outcome.status == "ok", outcome
    assert outcome.proposal == {"text": "Plain fallback answer."}
    assert lesson.calls[0]["lesson_id"] == "abc"
    assert client.requests[0]["stream"] is True
    assert all(
        "stream" not in request and "stream_options" not in request
        for request in client.requests[1:]
    ), "once stream is rejected the run stays on the non-streaming path"


@pytest.mark.requires_package("deepagents")
def test_a_client_that_rejects_only_stream_options_still_streams_without_them():
    class OptionsRejectingClient:
        def __init__(self):
            self.requests = []
            self._streams = [StreamedReply([chunk(content="Streamed "), chunk(content="answer.")])]
            self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

        async def _create(self, **kwargs):
            self.requests.append(kwargs)
            if "stream_options" in kwargs:
                raise ValueError("unknown parameter: stream_options")
            return self._streams.pop(0)

    client = OptionsRejectingClient()
    events = []
    outcome = run(client, all_tools(), events=events)

    assert outcome.status == "ok", outcome
    assert outcome.proposal == {"text": "Streamed answer."}
    assert delta_text(events) == "Streamed answer."
    assert client.requests[0]["stream"] is True
    assert "stream_options" in client.requests[0]
    assert client.requests[1]["stream"] is True
    assert "stream_options" not in client.requests[1]


@pytest.mark.requires_package("deepagents")
def test_a_plain_response_returned_for_a_stream_request_still_completes_the_turn():
    class PlainResponseClient:
        def __init__(self):
            self.requests = []
            self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

        async def _create(self, **kwargs):
            self.requests.append(kwargs)
            return reply("Plain answer.")

    client = PlainResponseClient()
    outcome = run(client, all_tools())

    assert outcome.status == "ok", outcome
    assert outcome.proposal == {"text": "Plain answer."}
    assert client.requests[0]["stream"] is True


@pytest.mark.requires_package("deepagents")
def test_a_mid_stream_timeout_closes_the_provider_iterator_without_hanging():
    async def stalled_stream():
        yield chunk(content="partial")
        await asyncio.Event().wait()
        yield chunk(content="never")

    stream = StreamedReply(generator=stalled_stream)
    client = ScriptedClient([stream])
    events = []

    async def scenario():
        return await asyncio.wait_for(
            run_deepagents_agent(
                task(),
                all_tools(),
                Budget(tool_calls=5, seconds=2.0, tokens=100000),
                client=client,
                session_factory=fake_session_factory,
                context={"message": "What should I study next?"},
                emit=lambda kind, payload: events.append((kind, payload)),
                usage=UsageTracker(model="test-model"),
            ),
            timeout=5.0,
        )

    started = time.monotonic()
    outcome = asyncio.run(scenario())
    elapsed = time.monotonic() - started

    assert outcome.status == "error"
    assert outcome.code == "budget_exhausted"
    assert outcome.events == [{"type": "error", "code": "budget_exhausted", "reason": "time"}]
    assert delta_text(events) == "partial", "the timeout happened mid-stream, after a delta"
    assert stream.closed is True
    assert elapsed < 4.0


@pytest.mark.requires_package("deepagents")
def test_cancelling_a_run_mid_stream_closes_the_provider_iterator():
    async def stalled_stream():
        yield chunk(content="first")
        await asyncio.Event().wait()
        yield chunk(content="never")

    stream = StreamedReply(generator=stalled_stream)
    client = ScriptedClient([stream])

    async def scenario():
        first_delta = asyncio.Event()

        def emit(kind, _payload):
            if kind == "content_delta":
                first_delta.set()

        handle = asyncio.create_task(
            run_deepagents_agent(
                task(),
                all_tools(),
                Budget(tool_calls=5, seconds=20, tokens=100000),
                client=client,
                session_factory=fake_session_factory,
                context={"message": "What should I study next?"},
                emit=emit,
                usage=UsageTracker(model="test-model"),
            )
        )
        await asyncio.wait_for(first_delta.wait(), timeout=2.0)
        handle.cancel()
        with pytest.raises(asyncio.CancelledError):
            await handle

    asyncio.run(scenario())
    assert stream.closed is True
