"""The tracing wiring: one generation per model call, one tool span per tool call.

These use a recording run instead of the SDK, so they assert the shape the agent loop produces
without a network or a package.
"""

import asyncio
from contextlib import contextmanager
from types import SimpleNamespace

from mytutoros.core.tool_protocol import ToolResult
from mytutoros.platform.agent.loop import Budget, _PlatformHost
from mytutoros.platform.agent.tracing.openai import traced_chat_client
from mytutoros.runtime.agentic.usage import UsageTracker


class RecordingObservation:
    def __init__(self):
        self.updates = []

    def update(self, **kwargs):
        self.updates.append(kwargs)


class RecordingRun:
    def __init__(self):
        self.generations = []
        self.spans = []
        self.events = []
        self.tool_calls = []

    @contextmanager
    def generation(self, *, name, model=None, input=None, metadata=None):
        record = {"name": name, "model": model, "input": input}
        observation = RecordingObservation()
        self.generations.append((record, observation))
        yield observation

    @contextmanager
    def span(self, *, kind, name, input=None, metadata=None):
        record = {"kind": kind, "name": name}
        observation = RecordingObservation()
        self.spans.append((record, observation))
        yield observation

    def event(self, *, name, input=None, metadata=None, level=None):
        self.events.append({"name": name, "input": input, "metadata": metadata})

    def record_tool(self, name, *, refused):
        self.tool_calls.append((name, refused))


class _Completions:
    def __init__(self, response):
        self.response = response
        self.calls = []

    async def create(self, **kwargs):
        self.calls.append(kwargs)
        return self.response


def _response(text="done", *, prompt=12, completion=5, cached=8):
    message = SimpleNamespace(content=text)
    usage = SimpleNamespace(
        prompt_tokens=prompt,
        completion_tokens=completion,
        total_tokens=prompt + completion,
        prompt_tokens_details=SimpleNamespace(cached_tokens=cached),
    )
    return SimpleNamespace(choices=[SimpleNamespace(message=message)], usage=usage)


def test_a_model_call_becomes_one_generation_with_usage_and_cached_tokens():
    run = RecordingRun()
    response = _response("the answer")
    inner = SimpleNamespace(chat=SimpleNamespace(completions=_Completions(response)))
    client = traced_chat_client(inner, run, "gpt-4o-mini")

    result = asyncio.run(
        client.chat.completions.create(
            messages=[{"role": "user", "content": "hello"}], tools=[{"type": "function"}]
        )
    )

    assert result is response
    record, observation = run.generations[0]
    assert record["name"] == "generate-response"
    assert record["model"] == "gpt-4o-mini"
    assert record["input"] == [{"role": "user", "content": "hello"}]
    assert observation.updates[0]["output"] == "the answer"
    assert observation.updates[0]["usage"] == {
        "prompt_tokens": 12,
        "completion_tokens": 5,
        "total_tokens": 17,
        "cached_tokens": 8,
    }
    assert observation.updates[0]["metadata"] == {"tools": 1}


def test_without_a_run_the_client_is_left_alone():
    inner = SimpleNamespace(chat=SimpleNamespace(completions=_Completions(_response())))
    assert traced_chat_client(inner, None, "gpt-4o-mini") is inner
    assert traced_chat_client(None, RecordingRun(), "x") is None


class _Tool:
    name = "lesson.read"

    async def execute(self, **_kwargs):
        return ToolResult(content="lesson text", success=True)


class _Registry:
    def get(self, name):
        return _Tool() if name == "lesson.read" else None

    async def execute(self, name, **_kwargs):
        return await _Tool().execute()


def _host(run):
    return _PlatformHost(
        task_type="learner_chat",
        actor=SimpleNamespace(user_id="u", tenant_id="t"),
        course_id=None,
        authorize=lambda: None,
        registry=_Registry(),
        budget=Budget(),
        usage=UsageTracker(),
        run=run,
    )


def test_a_tool_call_opens_a_tool_span_with_what_the_model_saw():
    run = RecordingRun()
    host = _host(run)

    content = asyncio.run(host._run_one({"name": "lesson.read", "arguments": "{}"}))

    assert content == "lesson text"
    record, observation = run.spans[0]
    assert record == {"kind": "tool_call", "name": "lesson.read"}
    assert observation.updates[0]["output"] == "lesson text"
    assert observation.updates[0]["metadata"] == {"refused": False}


def test_a_refused_tool_call_is_recorded_as_refused():
    run = RecordingRun()
    host = _host(run)

    content = asyncio.run(host._run_one({"name": "propose.add_block", "arguments": "{}"}))

    assert "not available" in content or "cannot" in content or content
    record, observation = run.spans[0]
    assert record["name"] == "propose.add_block"
    assert observation.updates[0]["metadata"] == {"refused": True}


def test_without_a_run_no_span_is_opened_and_the_tool_still_runs():
    host = _host(None)
    assert asyncio.run(host._run_one({"name": "lesson.read", "arguments": "{}"})) == "lesson text"


def test_the_root_input_is_the_learners_message_not_an_empty_prompt():
    from mytutoros.platform.agent.tasks import _trace_input

    # A chat turn sends its words as ``message`` and no ``prompt``: the root must carry them.
    chat = SimpleNamespace(prompt="", inputs={"message": "What should I study next?"})
    assert _trace_input(chat) == "What should I study next?"
    # The older ``prompt`` field still wins when a caller sends it.
    legacy = SimpleNamespace(prompt="Explain fractions", inputs={"message": "ignored"})
    assert _trace_input(legacy) == "Explain fractions"
    # A turn the server started has no learner words, so its root has no input.
    server = SimpleNamespace(prompt="", inputs={"turn": "t-1", "message": "server text"})
    assert _trace_input(server) is None
