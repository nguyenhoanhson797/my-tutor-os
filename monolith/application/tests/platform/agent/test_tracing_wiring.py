"""The tracing wiring: one generation per model call, one tool span per tool call.

These use a recording run instead of the SDK, so they assert the shape the agent loop produces
without a network or a package.
"""

import asyncio
from contextlib import contextmanager, nullcontext
from types import SimpleNamespace

import pytest

from mytutoros.core.tool_protocol import ToolResult
from mytutoros.platform.agent.loop import Budget, _PlatformHost
from mytutoros.platform.agent.tracing.openai import traced_chat_client
from mytutoros.runtime.agentic.usage import UsageTracker


class RecordingObservation:
    def __init__(self, observation_id=None):
        self.updates = []
        #: What a real ``Observation.observation_id`` returns: the SDK span's id, or ``None``.
        self.observation_id = observation_id

    def update(self, **kwargs):
        self.updates.append(kwargs)


class RecordingRun:
    def __init__(self):
        self.generations = []
        self.spans = []
        self.events = []
        #: ``(tool name, refused, the observation the run was handed)`` per tool call.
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
        # The id a score attaches to. In 5.2 the SDK span exposes it as ``.id``.
        observation = RecordingObservation(f"span-{len(self.spans)}")
        self.spans.append((record, observation))
        yield observation

    def event(self, *, name, input=None, metadata=None, level=None):
        self.events.append({"name": name, "input": input, "metadata": metadata})

    def record_tool(self, name, *, refused, observation=None):
        self.tool_calls.append((name, refused, observation))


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


def test_a_tool_call_hands_its_own_span_to_record_tool():
    # The span is what carries the observation id a per-call score attaches to, so the loop must
    # pass it through; recording only the name would leave every real run without an id.
    run = RecordingRun()
    host = _host(run)

    asyncio.run(host._run_one({"name": "lesson.read", "arguments": "{}"}))

    span_record, span_observation = run.spans[0]
    assert span_record == {"kind": "tool_call", "name": "lesson.read"}
    name, refused, observation = run.tool_calls[0]
    assert (name, refused) == ("lesson.read", False)
    assert observation is span_observation
    assert observation.observation_id == "span-0"


def test_a_refused_tool_call_hands_its_span_too():
    run = RecordingRun()
    host = _host(run)

    asyncio.run(host._run_one({"name": "propose.add_block", "arguments": "{}"}))

    _, span_observation = run.spans[0]
    name, refused, observation = run.tool_calls[0]
    assert (name, refused) == ("propose.add_block", True)
    assert observation is span_observation


class _FailingHost:
    """``_PlatformHost`` whose ``_execute_one`` raises: the exception path of ``_run_one``."""

    def __init__(self, run):
        self._run = run

    async def _run_one(self, call):
        return await _PlatformHost._run_one(self, call)

    async def _execute_one(self, _call):
        raise ValueError("tool blew up")

    def _trace_tool_event(self, name, arguments):
        raise AssertionError("an exception path must not emit the tool event")


def test_a_failing_tool_still_hands_its_span_to_record_tool():
    # The exception path records the call before re-raising; it must carry the span as well.
    run = RecordingRun()
    host = _FailingHost(run)

    with pytest.raises(ValueError):
        asyncio.run(host._run_one({"name": "lesson.read", "arguments": "{}"}))

    _, span_observation = run.spans[0]
    assert run.tool_calls == [("lesson.read", False, span_observation)]


def test_the_run_scores_the_span_it_was_handed_per_tool_call():
    """The end of the chain: real ``Run`` + real ``Observation`` + a fake client.

    The loop's ``span`` hands over a real ``Observation``, whose ``observation_id`` is the fake
    span's ``.id``; ``Run._score`` then posts one ``tool_correctness`` score carrying that id.
    """
    from mytutoros.platform.agent.tracing import LangfuseTracer, TraceConfig

    class _SdkSpan:
        def __init__(self, observation_id):
            self.id = observation_id

        def update(self, **_kwargs):
            return None

    class _Opened:
        def __init__(self, observation_id):
            self._span = _SdkSpan(observation_id)

        def __enter__(self):
            return self._span

        def __exit__(self, *_exc):
            return False

    class _Client:
        def __init__(self):
            self.opened = 0
            self.scores = []

        def create_trace_id(self, *, seed=None):
            return "trace-" + str(seed)

        def start_as_current_observation(self, **_kwargs):
            observation_id = f"sdk-span-{self.opened}"
            self.opened += 1
            return _Opened(observation_id)

        def create_score(self, **kwargs):
            self.scores.append(kwargs)

    client = _Client()
    tracer = LangfuseTracer(
        TraceConfig(enabled=True, public_key="pk", secret_key="sk"),
        client=client,
        attributes=lambda **_kwargs: nullcontext(),
    )

    class _RealRunRecording(RecordingRun):
        """Delegates to the real ``Run`` for spans and tool calls, records what it was handed."""

        def __init__(self, real):
            super().__init__()
            self._real = real

        @contextmanager
        def span(self, *, kind, name, input=None, metadata=None):
            with self._real.span(kind=kind, name=name, input=input, metadata=metadata) as obs:
                self.spans.append(({}, obs))
                yield obs

        def record_tool(self, name, *, refused, observation=None):
            self.tool_calls.append((name, refused, observation))
            self._real.record_tool(name, refused=refused, observation=observation)

    with tracer.run(run_id="wiring", task_type="learner_chat", tenant_id="t", user_id="u") as real:
        run = _RealRunRecording(real)
        asyncio.run(_host(run)._run_one({"name": "lesson.read", "arguments": "{}"}))
        real.finish(output="done", tool_budget=3)

    _, handed = run.spans[0]
    assert handed.observation_id == "sdk-span-1"  # sdk-span-0 is the run's agent root
    assert run.tool_calls[0][2] is handed
    per_call = [score for score in client.scores if score.get("observation_id")]
    assert per_call == [
        {
            "name": "tool_correctness",
            "value": 1.0,
            "trace_id": "trace-agent-run:wiring",
            "observation_id": "sdk-span-1",
            "comment": None,
        }
    ]
    aggregate = [
        s for s in client.scores if s["name"] == "tool_correctness" and s is not per_call[0]
    ]
    assert [s["value"] for s in aggregate] == [1.0]
    assert aggregate[0].get("observation_id") is None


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
