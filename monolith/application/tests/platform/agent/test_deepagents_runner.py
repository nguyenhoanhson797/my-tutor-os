"""The deepagents engine reuses the platform's gates; these tests run offline on a scripted model."""

import asyncio
from contextlib import contextmanager, nullcontext
import json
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


class ScriptedClient:
    """An OpenAI-shaped client that replays replies and records every request."""

    def __init__(self, script):
        self.script = list(script)
        self.requests = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    async def _create(self, **kwargs):
        self.requests.append(kwargs)
        if not self.script:
            return reply("done")
        return self.script.pop(0)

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


def run(client, tools, budget=None, events=None, task_type="home_chat", record=None, task_id=None):
    return asyncio.run(
        run_deepagents_agent(
            task(task_type),
            tools,
            budget or Budget(tool_calls=5, seconds=20, tokens=100000),
            client=client,
            session_factory=fake_session_factory,
            context={"message": "What should I study next?"},
            emit=(lambda kind, payload: events.append((kind, payload)))
            if events is not None
            else None,
            record=record,
            task_id=task_id,
            usage=UsageTracker(model="test-model"),
        )
    )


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
    outcome = run(client, tools, events=events)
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
    outcome = run(client, tools)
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
    outcome = run(client, tools, budget=budget)
    assert outcome.status == "ok", outcome
    assert len(lesson.calls) == 1
    assert budget.used_tool_calls == 1
    critic = client.tool_names(role="lesson critic")
    assert critic == {"lesson_read", "outline_read"} | (critic & {"write_todos"})
    for forbidden in ("propose_add_block", "memory_remember", "mode_switch", "lesson_search"):
        assert forbidden not in critic


@pytest.mark.requires_package("deepagents")
def test_a_delegation_opens_and_closes_a_child_span_under_the_master():
    from mytutoros.platform.agent import events as agent_events

    tools = all_tools()
    client = ScriptedClient(
        [
            reply(
                calls=[
                    tool_call("task", {"description": "dig", "subagent_type": "researcher"})
                ]
            ),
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
    outcome = run(client, tools, budget=Budget(tool_calls=2, seconds=20, tokens=100000))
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
        return SimpleNamespace(update=lambda **kwargs: self._record["updates"].append(kwargs))

    def __exit__(self, *exc):
        return False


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
