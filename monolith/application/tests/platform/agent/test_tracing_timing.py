"""Tracing timing, content and online scores, on a fake clock.

The bug these pin: the loop streams model calls, and a generation that closed when the stream
object came back lasted milliseconds with no output. A streamed generation has to stay open
until the stream is drained, so its duration is the model call's, and it sits inside the run.
"""

import asyncio
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from mytutoros.platform.agent.tracing import TraceConfig, build_tracer
from mytutoros.platform.agent.tracing.openai import traced_chat_client, traced_completion

TENANT = "11111111-1111-1111-1111-111111111111"
MEMBER = "22222222-2222-2222-2222-222222222222"
SECRET = "sk-live-9f2c4b7e1a8d3c5f0b6e"


class Clock:
    """A clock the test moves by hand; spans read it on enter and on exit."""

    def __init__(self):
        self.now = 0.0

    def tick(self, seconds):
        self.now += seconds


class _Span:
    def __init__(self, record):
        self._record = record

    def update(self, **kwargs):
        self._record["updates"].append(kwargs)


class _Detached(_Span):
    """An observation opened without becoming current: it ends only when ``end`` is called."""

    def __init__(self, clock, record):
        super().__init__(record)
        self._clock = clock

    def end(self, **kwargs):
        self._record["end"] = self._clock.now


class _Context:
    def __init__(self, clock, record):
        self._clock = clock
        self._record = record

    def __enter__(self):
        self._record["start"] = self._clock.now
        return _Span(self._record)

    def __exit__(self, *exc):
        self._record["end"] = self._clock.now
        self._record["exc"] = exc[0]
        return False


class TimedClient:
    """The SDK surface the facade uses, timed by the fake clock and recorded instead of sent."""

    def __init__(self, clock):
        self.clock = clock
        self.observations = []
        self.events = []
        self.scores = []

    def create_trace_id(self, *, seed=None):
        return "trace-" + str(seed).rsplit(":", 1)[-1][:8]

    def start_as_current_observation(self, **kwargs):
        record = {
            "kwargs": kwargs,
            "updates": [],
            "start": None,
            "end": None,
            "exc": None,
            "via": "current",
        }
        self.observations.append(record)
        return _Context(self.clock, record)

    def start_observation(self, **kwargs):
        record = {
            "kwargs": kwargs,
            "updates": [],
            "start": self.clock.now,
            "end": None,
            "exc": None,
            "via": "detached",
        }
        self.observations.append(record)
        return _Detached(self.clock, record)

    def create_event(self, **kwargs):
        self.events.append(kwargs)

    def create_score(self, **kwargs):
        self.scores.append(kwargs)

    def flush(self):
        return None

    def of_type(self, as_type):
        return [o for o in self.observations if o["kwargs"]["as_type"] == as_type]


def _tracer(*, trace_content=False):
    clock = Clock()
    client = TimedClient(clock)
    config = TraceConfig(
        enabled=True,
        public_key="pk-test",
        secret_key="sk-test",
        host="https://langfuse.test",
        trace_content=trace_content,
    )
    tracer = build_tracer(config, client=client, attributes=lambda **kwargs: nullcontext())
    return tracer, client, clock


def _chunk(text=None, usage=None):
    delta = SimpleNamespace(content=text, tool_calls=None)
    return SimpleNamespace(choices=[SimpleNamespace(delta=delta)], usage=usage)


def _final_usage():
    return SimpleNamespace(prompt_tokens=10, completion_tokens=2, total_tokens=12)


def _streaming_client(clock, pieces=("Hel", "lo"), fail_after=None):
    """An OpenAI-shaped client whose stream takes one second per chunk, read by the caller."""

    async def create(**kwargs):
        async def chunks():
            for index, piece in enumerate(pieces):
                clock.tick(1.0)
                if fail_after is not None and index == fail_after:
                    raise ValueError("upstream reset")
                yield _chunk(piece)
            clock.tick(1.0)
            yield _chunk(None, usage=_final_usage())

        return chunks()

    return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))


MESSAGES = [{"role": "system", "content": "be kind"}, {"role": "user", "content": "hi there"}]


def test_a_streamed_generation_lasts_until_the_stream_is_drained():
    tracer, client, clock = _tracer()
    with tracer.run(
        run_id="run-1",
        task_type="home_chat",
        tenant_id=TENANT,
        user_id=MEMBER,
        session_id="conversation-1",
        input="hi there",
    ) as run:
        clock.tick(0.5)
        traced = traced_chat_client(_streaming_client(clock), run, "model-x")

        async def go():
            response = await traced.chat.completions.create(
                model="model-x",
                messages=MESSAGES,
                stream=True,
                stream_options={"include_usage": True},
            )
            async for _chunk_seen in response:
                pass

        asyncio.run(go())
        clock.tick(0.25)

    [generation] = client.of_type("generation")
    root = client.of_type("agent")[0]
    # Opened before the request, closed when the last chunk is drained: three seconds of model time.
    # It is opened detached, so the stream's later reads cannot leave it as the current span.
    assert generation["via"] == "detached"
    assert generation["start"] == pytest.approx(0.5)
    assert generation["end"] == pytest.approx(3.5)
    assert generation["end"] - generation["start"] == pytest.approx(3.0)
    # The run encloses the model call; the root's own duration is non-zero.
    assert root["start"] == pytest.approx(0.0)
    assert root["end"] == pytest.approx(3.75)
    assert root["start"] <= generation["start"] and generation["end"] <= root["end"]


def test_a_streamed_generation_carries_its_output_and_usage_once_drained():
    tracer, client, clock = _tracer()
    with tracer.run(
        run_id="run-2", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        traced = traced_chat_client(_streaming_client(clock), run, "model-x")

        async def go():
            response = await traced.chat.completions.create(
                model="model-x", messages=MESSAGES, stream=True
            )
            async for _chunk_seen in response:
                pass

        asyncio.run(go())

    [generation] = client.of_type("generation")
    updates = generation["updates"]
    output = next(u["output"] for u in updates if "output" in u)
    # Content tracing is off: the answer is hashed, not carried in clear.
    assert output.startswith("<user_text sha256:")
    assert "Hello" not in str(output)
    usage = next(u["usage_details"] for u in updates if "usage_details" in u)
    assert usage == {"input": 10, "output": 2, "total": 12}


def test_content_tracing_on_shows_the_answer_and_content_off_hashes_it():
    tracer, client, clock = _tracer(trace_content=True)
    with tracer.run(
        run_id="run-3", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        traced = traced_chat_client(_streaming_client(clock), run, "model-x")

        async def go():
            response = await traced.chat.completions.create(
                model="model-x", messages=MESSAGES, stream=True
            )
            async for _chunk_seen in response:
                pass

        asyncio.run(go())

    [generation] = client.of_type("generation")
    output = next(u["output"] for u in generation["updates"] if "output" in u)
    assert output == "Hello"


def test_a_failed_stream_closes_the_generation_with_the_error_class_only():
    tracer, client, clock = _tracer()
    with tracer.run(
        run_id="run-4", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        traced = traced_chat_client(_streaming_client(clock, fail_after=1), run, "model-x")

        async def go():
            response = await traced.chat.completions.create(
                model="model-x", messages=MESSAGES, stream=True
            )
            async for _chunk_seen in response:
                pass

        with pytest.raises(ValueError):
            asyncio.run(go())

    [generation] = client.of_type("generation")
    assert generation["end"] is not None
    error = next(u for u in generation["updates"] if u.get("level") == "ERROR")
    assert error["status_message"] == "ValueError"
    # The message quotes the provider, so it never reaches the trace.
    assert "upstream reset" not in str(generation["updates"])


def test_finish_sets_the_root_answer_usage_and_online_scores():
    tracer, client, _clock = _tracer(trace_content=True)
    with tracer.run(
        run_id="run-5", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        run.record_tool("lesson.read", refused=False)
        run.record_tool("propose.add_block", refused=True)
        run.finish(
            output="Here is the lesson",
            status="ok",
            usage={"total_tokens": 12, "prompt_tokens": 10, "completion_tokens": 2},
            cost_usd=0.001,
            model="model-x",
            metadata={"engine": "tool_loop", "mode": "teach", "provider": "platform"},
            tool_budget=5,
        )

    root = client.of_type("agent")[0]
    finished = next(u for u in root["updates"] if "usage_details" in u)
    assert finished["model"] == "model-x"
    assert finished["cost_details"] == {"total": 0.001}
    # Langfuse reads usage and cost on generations only, so the run's totals sit in the root's
    # metadata too: a trace reader sees the tokens and the cost on the run itself.
    run_metadata = next(
        u["metadata"]
        for u in root["updates"]
        if "metadata" in u and "total_tokens" in u["metadata"]
    )
    assert run_metadata["total_tokens"] == 12
    assert run_metadata["total_cost_usd"] == 0.001
    assert run_metadata["model"] == "model-x"
    assert any(u.get("output") == {"text": "Here is the lesson"} for u in root["updates"])
    scores = {s["name"]: s["value"] for s in client.scores}
    assert scores == {
        "refusal": 1,
        "tool_correctness": 0.5,
        "trajectory": 1,
        "leak_check": 1,
    }
    assert all(s["trace_id"] == "trace-run-5" for s in client.scores)


def test_leak_check_fails_when_the_answer_carries_a_secret():
    tracer, client, _clock = _tracer()
    with tracer.run(
        run_id="run-6", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        run.finish(output=f"your key is {SECRET}", status="ok")

    scores = {s["name"]: s["value"] for s in client.scores}
    assert scores["leak_check"] == 0
    assert scores["refusal"] == 0
    assert "tool_correctness" not in scores


def test_a_failed_run_records_its_error_code_and_status():
    tracer, client, _clock = _tracer()
    with tracer.run(
        run_id="run-7", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        run.finish(status="error", error_code="budget_exhausted", metadata={"engine": "tool_loop"})

    root = client.of_type("agent")[0]
    assert any(u.get("level") == "ERROR" for u in root["updates"])
    assert any(u.get("status_message") == "budget_exhausted" for u in root["updates"])
    assert any(u.get("output") == {"error": "budget_exhausted"} for u in root["updates"])


def test_an_event_keeps_its_summary_hashed_unless_content_is_on():
    tracer, client, _clock = _tracer()
    with tracer.run(
        run_id="run-8", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        run.event(
            name="proposal_staged",
            input="Add a lesson on fractions",
            metadata={"kind": "propose.add_block", "status": "pending"},
        )
    [event] = client.events
    assert event["name"] == "proposal_staged"
    assert "fractions" not in str(event["input"])
    assert event["metadata"] == {"kind": "propose.add_block", "status": "pending"}

    tracer, client, _clock = _tracer(trace_content=True)
    with tracer.run(
        run_id="run-9", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        run.event(name="proposal_staged", input="Add a lesson on fractions")
    assert client.events[0]["input"] == "Add a lesson on fractions"


def test_a_plain_completion_is_one_generation_with_its_output():
    tracer, client, clock = _tracer()

    async def complete(prompt, system):
        clock.tick(2.0)
        return "A short answer."

    with tracer.run(
        run_id="run-10", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        wrapped = traced_completion(complete, run, "model-y")
        assert asyncio.run(wrapped("a question", "a system")) == "A short answer."

    [generation] = client.of_type("generation")
    assert generation["end"] - generation["start"] == pytest.approx(2.0)
    assert generation["kwargs"]["model"] == "model-y"
    assert any(u.get("output") for u in generation["updates"])


def test_a_stream_read_through_a_timeout_wrapper_still_closes_its_generation():
    """The loop reads each chunk in its own task (``asyncio.wait_for``). The generation is
    opened detached, so it ends correctly there and the run's context is left unchanged."""
    tracer, client, clock = _tracer()
    with tracer.run(
        run_id="run-11", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER, input="hi"
    ) as run:
        clock.tick(0.5)
        traced = traced_chat_client(_streaming_client(clock), run, "model-x")

        async def read_like_the_loop():
            response = await traced.chat.completions.create(
                model="model-x", messages=MESSAGES, stream=True
            )
            iterator = response.__aiter__()
            while True:
                try:
                    await asyncio.wait_for(iterator.__anext__(), 5)
                except StopAsyncIteration:
                    return

        asyncio.run(read_like_the_loop())
        # A tool span opened after the stream is read nests under the run, not the closed generation.
        with run.span(kind="tool_call", name="lesson.read"):
            clock.tick(0.1)

    [generation] = client.of_type("generation")
    assert generation["via"] == "detached"
    assert generation["end"] == pytest.approx(3.5)
    [tool] = [o for o in client.observations if o["kwargs"]["as_type"] == "tool"]
    assert tool["via"] == "current"
    assert tool["start"] == pytest.approx(3.5)
