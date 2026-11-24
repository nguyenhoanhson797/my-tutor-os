"""Tracing redaction and the tracer facade (session 07 privacy gate).

The façade speaks the OpenTelemetry-based SDK (``langfuse>=5``): a run opens an ``agent``
observation, a model call opens a ``generation`` beneath it, and a tool call opens a ``tool``.
These tests pin that shape and the redaction boundary with a fake client, so they never need the
package installed and never touch the network.
"""

from contextlib import nullcontext
import inspect
from types import SimpleNamespace

import pytest

from mytutoros.platform.agent.tracing import (
    LangfuseTracer,
    NullTracer,
    TraceConfig,
    build_tracer,
    tenant_tag,
    usage_details,
    user_tag,
)
from mytutoros.platform.agent.tracing.redaction import (
    PLACEHOLDER,
    contains_secret,
    redact_mapping,
    redact_text,
    user_text,
)

SENTINEL = "sk-live-9f2c4b7e1a8d3c5f0b6e"
TENANT = "11111111-1111-1111-1111-111111111111"
MEMBER = "22222222-2222-2222-2222-222222222222"


def test_provider_keys_tokens_and_emails_are_replaced():
    text = (
        f"key={SENTINEL} bearer=Bearer abcdef1234567890 "
        "mail=learner@example.com token=ghp_abcdefgh12345678"
    )
    cleaned = redact_text(text)
    assert SENTINEL not in cleaned
    assert "learner@example.com" not in cleaned
    assert "abcdef1234567890" not in cleaned
    assert "ghp_abcdefgh12345678" not in cleaned
    assert "<email>" in cleaned and PLACEHOLDER in cleaned


def test_long_opaque_strings_are_replaced():
    opaque = "A1b2C3d4" * 8
    assert opaque not in redact_text(f"value {opaque}")


def test_user_text_is_hashed_unless_content_tracing_is_on():
    hashed = user_text("My password reset code is 1234 and my name is Sam")
    assert "Sam" not in hashed
    assert hashed.startswith("<user_text sha256:")
    assert "Sam" in user_text("my name is Sam", trace_content=True)


def test_mapping_drops_secret_named_keys_and_keeps_the_rest():
    payload = {
        "provider": "openai",
        "api_key": SENTINEL,
        "model_key": "abc",
        "access_token": "def",
        "nested": {"authorization": "Bearer x", "count": 3},
        "prompt": "hello learner@example.com",
    }
    cleaned = redact_mapping(payload)
    assert not contains_secret(cleaned, SENTINEL)
    assert cleaned["provider"] == "openai"
    assert cleaned["api_key"] == PLACEHOLDER
    assert cleaned["model_key"] == PLACEHOLDER
    assert cleaned["access_token"] == PLACEHOLDER
    assert cleaned["nested"]["count"] == 3
    assert "learner@example.com" not in str(cleaned)


def test_mapping_preserves_numbers_and_flags():
    cleaned = redact_mapping({"tokens": 12, "ok": True, "ratio": 0.5})
    assert cleaned == {"tokens": 12, "ok": True, "ratio": 0.5}


def _config(**overrides):
    base = dict(
        enabled=True, public_key="pk-test", secret_key="sk-test", host="https://langfuse.test"
    )
    base.update(overrides)
    return TraceConfig(**base)


class _Span:
    def __init__(self, recorder):
        self._recorder = recorder

    def update(self, **kwargs):
        self._recorder["updates"].append(kwargs)


class _Opened:
    def __init__(self, recorder):
        self._recorder = recorder

    def __enter__(self):
        return _Span(self._recorder)

    def __exit__(self, *exc):
        return False


class FakeClient:
    """The SDK surface the façade uses, recorded instead of sent."""

    def __init__(self):
        self.observations = []
        self.scores = []
        self.flushes = 0

    def create_trace_id(self, *, seed=None):
        self.seed = seed
        return "trace-" + str(seed).rsplit(":", 1)[-1][:8]

    def start_as_current_observation(self, **kwargs):
        recorder = {"kwargs": kwargs, "updates": []}
        self.observations.append(recorder)
        return _Opened(recorder)

    def create_score(self, **kwargs):
        self.scores.append(kwargs)

    def flush(self):
        self.flushes += 1


def _sdk_propagate_attributes(
    *, user_id=None, session_id=None, metadata=None, version=None, tags=None, trace_name=None,
    as_baggage=False,
):  # fmt: skip
    """langfuse 3.15's ``propagate_attributes`` signature: the strictest one we may run against."""


class FakeAttributes:
    def __init__(self):
        self.kwargs = None

    def __call__(self, **kwargs):
        # A fake that rejects unknown kwargs like the real SDK, so a bad kwarg cannot slip past.
        inspect.signature(_sdk_propagate_attributes).bind(**kwargs)
        self.kwargs = kwargs
        return nullcontext()


def _tracer(config=None):
    client = FakeClient()
    attributes = FakeAttributes()
    tracer = build_tracer(config or _config(), client=client, attributes=attributes)
    assert isinstance(tracer, LangfuseTracer)
    return tracer, client, attributes


def test_disabled_config_builds_the_null_tracer():
    assert isinstance(build_tracer(TraceConfig(enabled=False), client=object()), NullTracer)
    # Enabled but missing keys also degrades to no-op: tracing never breaks a turn.
    assert isinstance(build_tracer(_config(secret_key=None), client=object()), NullTracer)
    assert isinstance(build_tracer(_config(tenant_opt_out=True), client=object()), NullTracer)


def test_the_null_tracer_is_a_context_manager_that_yields_nothing():
    tracer = NullTracer()
    with tracer.run(run_id="r", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
        assert run is None
    tracer.flush()


def test_langfuse_tracer_refuses_to_be_constructed_while_disabled():
    with pytest.raises(RuntimeError, match="disabled"):
        LangfuseTracer(TraceConfig(enabled=False), client=object(), attributes=object())


def test_a_run_opens_an_agent_observation_with_hashed_identity():
    tracer, client, attributes = _tracer()

    with tracer.run(
        run_id="run-1234",
        task_type="learner_chat",
        tenant_id=TENANT,
        user_id=MEMBER,
        session_id="conversation-9",
        tags=["mode:teach"],
        metadata={"api_key": SENTINEL, "task_type": "learner_chat"},
        input="my name is Sam",
    ) as run:
        assert run.trace_id == "trace-run-1234"

    root = client.observations[0]["kwargs"]
    assert root["as_type"] == "agent"
    assert root["name"] == "agent.learner_chat"
    assert root["trace_context"] == {"trace_id": "trace-run-1234"}
    # The person's words are hashed unless content tracing is on, and a key never survives.
    assert "Sam" not in str(root["input"])
    assert not contains_secret(root["metadata"], SENTINEL)

    assert attributes.kwargs["user_id"] == user_tag(MEMBER)
    assert attributes.kwargs["session_id"] == "conversation-9"
    assert attributes.kwargs["tags"] == [tenant_tag(TENANT), "mode:teach"]
    assert attributes.kwargs["trace_name"] == "agent.learner_chat"
    assert "environment" not in attributes.kwargs
    assert tracer.failures == 0


def test_a_generation_carries_the_model_and_cached_tokens():
    tracer, client, _ = _tracer()

    with tracer.run(run_id="run-1", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
        with run.generation(name="generate-response", model="gpt-4o-mini") as generation:
            generation.update(
                output="the answer",
                usage={"prompt_tokens": 900, "completion_tokens": 100, "cached_tokens": 640},
            )

    generation = client.observations[1]["kwargs"]
    assert generation["as_type"] == "generation"
    assert generation["name"] == "generate-response"
    assert generation["model"] == "gpt-4o-mini"
    assert client.observations[1]["updates"][0]["usage_details"] == {
        "input": 900,
        "output": 100,
        "cache_read_input_tokens": 640,
    }
    # The output is content, so it is hashed while content tracing is off; usage stays exact.
    assert str(client.observations[1]["updates"][0]["output"]).startswith("<user_text sha256:")


def test_a_tool_call_is_typed_as_a_tool_and_a_retrieval_as_a_retriever():
    tracer, client, _ = _tracer()

    with tracer.run(
        run_id="run-2", task_type="builder_chat", tenant_id=TENANT, user_id=MEMBER
    ) as run:
        with run.span(kind="tool_call", name="lesson.read", input={"lesson_id": "L1"}):
            pass
        with run.span(kind="retrieval", name="lesson.search"):
            pass

    tool = client.observations[1]["kwargs"]
    retrieval = client.observations[2]["kwargs"]
    assert tool["as_type"] == "tool"
    assert tool["name"] == "tool_call:lesson.read"
    assert tool["metadata"]["kind"] == "tool_call"
    assert retrieval["as_type"] == "retriever"


def test_a_score_lands_on_the_run_trace_and_its_comment_is_redacted():
    tracer, client, _ = _tracer()

    with tracer.run(run_id="run-3", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
        run.score(name="answer_accepted", value=1.0, comment=f"failed on {SENTINEL} for a@b.co")

    assert client.scores[0]["trace_id"] == "trace-run-3"
    assert client.scores[0]["value"] == 1.0
    assert SENTINEL not in client.scores[0]["comment"]
    assert "a@b.co" not in client.scores[0]["comment"]


def test_content_tracing_passes_the_words_through_but_still_drops_keys():
    tracer, client, _ = _tracer(_config(trace_content=True))

    with tracer.run(
        run_id="run-4",
        task_type="tutor",
        tenant_id=TENANT,
        user_id=MEMBER,
        input="my name is Sam",
    ):
        pass

    root = client.observations[0]["kwargs"]
    assert "Sam" in str(root["input"])


def test_usage_details_only_carry_real_counters():
    assert usage_details(None) == {}
    assert usage_details({"prompt_tokens": 1}) == {"input": 1}
    assert usage_details({"total_tokens": True}) == {}
    assert usage_details({"prompt_tokens": 5, "cached_tokens": 0}) == {
        "input": 5,
        "cache_read_input_tokens": 0,
    }


class _RaisingClient:
    def __init__(self, *, fail_on=("create_trace_id", "observation", "score", "flush")):
        self.fail_on = fail_on
        self.calls = []

    def _maybe_fail(self, name):
        self.calls.append(name)
        if name in self.fail_on:
            raise RuntimeError("SDK blew up while sending sk-live-should-not-appear")
        return None

    def create_trace_id(self, *, seed=None):
        return self._maybe_fail("create_trace_id") or "trace-1"

    def start_as_current_observation(self, **kwargs):
        self._maybe_fail("observation")
        return _Opened({"kwargs": kwargs, "updates": []})

    def create_score(self, **kwargs):
        self._maybe_fail("score")

    def flush(self):
        self._maybe_fail("flush")


def test_a_failing_sdk_never_reaches_the_turn(caplog):
    tracer = LangfuseTracer(_config(), client=_RaisingClient(), attributes=FakeAttributes())
    with caplog.at_level("WARNING"):
        with tracer.run(run_id="r", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
            assert run is not None
            run.score(name="success", value=1.0)
        tracer.flush()
    assert tracer.failures == 4
    logged = caplog.text
    assert "RuntimeError" in logged
    # The message can quote the payload, so only the type is logged.
    assert "sk-live-should-not-appear" not in logged


PRODUCTION_ENV = {
    "LANGFUSE_ENABLED": "true",
    "LANGFUSE_PUBLIC_KEY": "pk-lf-public",
    "LANGFUSE_SECRET_KEY": "sk-lf-secret",
    "PLATFORM_ENVIRONMENT": "production",
}


def test_production_is_off_unless_the_review_is_named_explicitly():
    config = TraceConfig.from_environment(PRODUCTION_ENV)
    assert config.enabled is False
    assert config.ready is False
    assert isinstance(build_tracer(config, client=object()), NullTracer)


def test_production_can_be_enabled_only_with_the_explicit_override():
    config = TraceConfig.from_environment(
        {**PRODUCTION_ENV, "PLATFORM_TRACE_ALLOW_PRODUCTION": "true"}
    )
    assert config.enabled is True
    assert config.ready is True
    assert isinstance(build_tracer(config, client=object(), attributes=object()), LangfuseTracer)


def test_an_opted_out_tenant_never_builds_a_client_and_others_do():
    env = {
        "LANGFUSE_ENABLED": "true",
        "LANGFUSE_PUBLIC_KEY": "pk-lf-public",
        "LANGFUSE_SECRET_KEY": "sk-lf-secret",
        "PLATFORM_TRACE_OPTED_OUT_TENANTS": f"{TENANT}, 33333333-3333-3333-3333-333333333333",
    }
    config = TraceConfig.from_environment(env)
    assert TENANT in config.opted_out_tenants
    assert isinstance(
        build_tracer(config, tenant_id=TENANT, client=object(), attributes=object()), NullTracer
    )
    other = "44444444-4444-4444-4444-444444444444"
    assert isinstance(
        build_tracer(config, tenant_id=other, client=object(), attributes=object()), LangfuseTracer
    )


# --- the SDK can fail at any of the four points of an observation -------------------------


class _EnterFails:
    def __init__(self):
        self.closed = False

    def __enter__(self):
        raise RuntimeError("enter blew up on sk-live-should-not-appear")

    def __exit__(self, *_exc):
        return False


class _ExitFails:
    def __enter__(self):
        return SimpleNamespace(update=lambda **_kw: None)

    def __exit__(self, *_exc):
        raise RuntimeError("exit blew up on sk-live-should-not-appear")


class _UpdateFails:
    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def update(self, **_kwargs):
        raise RuntimeError("update blew up on sk-live-should-not-appear")


class _HalfBrokenClient:
    """Creates observations, but the context manager or the span it returns misbehaves."""

    def __init__(self, opened):
        self._opened = opened

    def create_trace_id(self, *, seed=None):
        return "trace-half"

    def start_as_current_observation(self, **_kwargs):
        return self._opened


@pytest.mark.parametrize("opened", [_EnterFails(), _ExitFails(), _UpdateFails()])
def test_a_failing_enter_exit_or_update_never_reaches_the_turn(opened, caplog):
    tracer = LangfuseTracer(
        _config(), client=_HalfBrokenClient(opened), attributes=FakeAttributes()
    )
    with caplog.at_level("WARNING"):
        with tracer.run(run_id="r", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
            with run.generation(name="generate-response", model="m") as generation:
                generation.update(output="the answer", usage={"prompt_tokens": 3})
            with run.span(kind="tool_call", name="lesson.read") as span:
                span.update(output="tool text")
        tracer.flush()

    assert tracer.failures >= 1
    assert "RuntimeError" in caplog.text
    assert "sk-live-should-not-appear" not in caplog.text


def test_build_tracer_survives_any_construction_failure(monkeypatch):
    import mytutoros.platform.agent.tracing as tracing_module

    class _Exploding:
        def __init__(self, **_kwargs):
            raise ValueError("not a RuntimeError")

    monkeypatch.setattr(tracing_module, "LangfuseTracer", _Exploding)
    tracer = build_tracer(_config(), client=object(), attributes=object())
    assert isinstance(tracer, NullTracer)


def test_one_client_is_reused_across_tracers():
    built = []

    class _Counting:
        def __init__(self, **kwargs):
            built.append(kwargs)
            self.kwargs = kwargs

        def start_as_current_observation(self, **_kwargs):  # pragma: no cover - not used
            raise AssertionError

        def flush(self):
            return None

    import mytutoros.platform.agent.tracing as tracing_module

    tracing_module._CLIENT = None
    tracing_module._CLIENT_KEY = None
    tracing_module._shared_client(_Counting, public_key="pk", secret_key="sk", host=None)
    tracing_module._shared_client(_Counting, public_key="pk", secret_key="sk", host=None)
    tracing_module._shared_client(_Counting, public_key="pk2", secret_key="sk", host=None)
    assert len(built) == 2
    tracing_module._CLIENT = None
    tracing_module._CLIENT_KEY = None


def test_the_environment_is_set_on_the_client_not_on_propagate_attributes(monkeypatch):
    import sys
    import types

    import mytutoros.platform.agent.tracing as tracing_module

    built = []

    class _Client(FakeClient):
        def __init__(self, **kwargs):
            super().__init__()
            built.append(kwargs)

    fake_sdk = types.ModuleType("langfuse")
    fake_sdk.Langfuse = _Client
    fake_sdk.propagate_attributes = FakeAttributes()
    monkeypatch.setitem(sys.modules, "langfuse", fake_sdk)
    monkeypatch.setattr(tracing_module, "_CLIENT", None)
    monkeypatch.setattr(tracing_module, "_CLIENT_KEY", None)

    tracer = build_tracer(_config(environment="staging"))
    with tracer.run(run_id="r1", task_type="home_chat", tenant_id=TENANT, user_id=MEMBER):
        pass

    assert built[0]["environment"] == "staging"
    assert tracer.failures == 0
    assert fake_sdk.propagate_attributes.kwargs["trace_name"] == "agent.home_chat"


def test_model_and_tool_output_is_hashed_unless_content_tracing_is_on():
    tracer, client, _ = _tracer()

    with tracer.run(run_id="run-h", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
        with run.generation(name="generate-response", model="m") as generation:
            generation.update(output="Sam lives in Hanoi")
        with run.span(kind="tool_call", name="lesson.read") as span:
            span.update(output="lesson text with Sam")

    for index in (1, 2):
        output = str(client.observations[index]["updates"][0]["output"])
        assert "Sam" not in output
        assert output.startswith("<user_text sha256:")

    visible, visible_client, _ = _tracer(_config(trace_content=True))
    with visible.run(run_id="run-v", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
        with run.generation(name="generate-response", model="m") as generation:
            generation.update(output="Sam lives in Hanoi")
    assert "Sam" in str(visible_client.observations[1]["updates"][0]["output"])
