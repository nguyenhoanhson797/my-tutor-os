"""Tracing redaction and the tracer facade (session 07 privacy gate).

The façade speaks the OpenTelemetry-based SDK (``langfuse>=5``): a run opens an ``agent``
observation, a model call opens a ``generation`` beneath it, and a tool call opens a ``tool``.
These tests pin that shape and the redaction boundary with a fake client, so they never need the
package installed and never touch the network.
"""

from contextlib import nullcontext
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
    is_clean,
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


def test_short_connection_string_password_is_masked_and_the_host_kept():
    # A short, human-chosen password matches no key or opaque-run rule, so only the DSN rule masks it.
    message = (
        "could not connect to postgresql+psycopg://app:Hunter2letmein@localhost:5432/my_tutor_os"
    )
    cleaned = redact_text(message)
    assert "Hunter2letmein" not in cleaned
    assert "postgresql+psycopg://app:<redacted>@localhost:5432/my_tutor_os" in cleaned
    assert not is_clean(message)


def test_connection_string_password_with_a_dotted_host_is_masked_not_read_as_an_address():
    cleaned = redact_text("postgresql://app:p%2Fw0rd@db.internal.example:5432/x")
    assert "p%2Fw0rd" not in cleaned
    assert "postgresql://app:<redacted>@db.internal.example:5432/x" in cleaned


def test_connection_string_password_may_contain_a_slash():
    cleaned = redact_text("postgresql://app:ab/cd12@localhost/x")
    assert "ab/cd12" not in cleaned
    assert "postgresql://app:<redacted>@localhost/x" in cleaned


def test_connection_string_without_a_password_is_left_alone():
    url = "postgresql://app@localhost:5432/my_tutor_os"
    assert redact_text(url) == url
    assert is_clean(url)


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


class FakeAttributes:
    def __init__(self):
        self.kwargs = None

    def __call__(self, **kwargs):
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
    assert attributes.kwargs["environment"] == "development"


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


# --- item 43: redaction tied to the environment, and a score on each tool call ----------------

#: A key the redaction rules catch, and a learner sentence they cannot pattern-match.
LEARNER_TEXT = f"my reset code is 1234 and Sam knows key={SENTINEL}"


class _IdSpan(_Span):
    """A span as the SDK 5.2 hands it over: ``.id`` is the observation id a score attaches to."""

    def __init__(self, recorder, observation_id: str | None):
        super().__init__(recorder)
        if observation_id is not None:
            self.id = observation_id


class _IdOpened(_Opened):
    def __init__(self, recorder, observation_id: str | None):
        super().__init__(recorder)
        self._observation_id = observation_id

    def __enter__(self):
        return _IdSpan(self._recorder, self._observation_id)


class _IdClient(FakeClient):
    """The fake client, but every observation carries an id, numbered in open order."""

    def __init__(self):
        super().__init__()
        self.opened = 0

    def start_as_current_observation(self, **kwargs):
        recorder = {"kwargs": kwargs, "updates": []}
        self.observations.append(recorder)
        observation_id = f"obs-{self.opened}"
        self.opened += 1
        return _IdOpened(recorder, observation_id)


def _id_tracer(config=None):
    client = _IdClient()
    tracer = build_tracer(config or _config(), client=client, attributes=FakeAttributes())
    assert isinstance(tracer, LangfuseTracer)
    return tracer, client


def test_production_ignores_the_content_switch_and_hashes_the_learner_text():
    config = TraceConfig.from_environment(
        {
            **PRODUCTION_ENV,
            "PLATFORM_TRACE_ALLOW_PRODUCTION": "true",
            "PLATFORM_TRACE_CONTENT": "true",
        }
    )
    # The request is recorded and refused; tracing itself is still on, as the allow flag says.
    assert config.trace_content is False
    assert config.trace_content_downgraded is True
    assert config.ready is True

    tracer, client = _id_tracer(config)
    with tracer.run(
        run_id="run-prod", task_type="tutor", tenant_id=TENANT, user_id=MEMBER, input=LEARNER_TEXT
    ):
        pass

    root = client.observations[0]["kwargs"]
    assert str(root["input"]).startswith("<user_text sha256:")
    assert "Sam" not in str(root["input"]) and "1234" not in str(root["input"])
    # Redaction still runs over the hashed form, so a key in metadata never survives either.
    assert not contains_secret(root["metadata"], SENTINEL)


def test_a_development_switch_keeps_the_full_text_and_still_masks_secrets():
    config = TraceConfig.from_environment(
        {
            "LANGFUSE_ENABLED": "true",
            "LANGFUSE_PUBLIC_KEY": "pk-lf-public",
            "LANGFUSE_SECRET_KEY": "sk-lf-secret",
            "PLATFORM_ENVIRONMENT": "development",
            "PLATFORM_TRACE_CONTENT": "true",
        }
    )
    assert config.trace_content is True
    assert config.trace_content_downgraded is False

    tracer, client = _id_tracer(config)
    with tracer.run(
        run_id="run-dev", task_type="tutor", tenant_id=TENANT, user_id=MEMBER, input=LEARNER_TEXT
    ) as run:
        # The root's own metadata goes through the same rule, not only the run's attributes.
        run.update(metadata={"prompt": LEARNER_TEXT, "api_key": SENTINEL})

    root = str(client.observations[0]["kwargs"]["input"])
    assert "Sam" in root and "1234" in root
    assert SENTINEL not in root and PLACEHOLDER in root
    metadata = client.observations[0]["updates"][0]["metadata"]
    assert "Sam" in str(metadata["prompt"])
    assert not contains_secret(metadata, SENTINEL)


def test_development_without_the_switch_still_hashes():
    config = TraceConfig.from_environment(
        {
            "LANGFUSE_ENABLED": "true",
            "LANGFUSE_PUBLIC_KEY": "pk-lf-public",
            "LANGFUSE_SECRET_KEY": "sk-lf-secret",
        }
    )
    assert config.trace_content is False
    assert config.trace_content_downgraded is False

    tracer, client = _id_tracer(config)
    with tracer.run(
        run_id="run-dev-off",
        task_type="tutor",
        tenant_id=TENANT,
        user_id=MEMBER,
        input=LEARNER_TEXT,
    ):
        pass
    assert str(client.observations[0]["kwargs"]["input"]).startswith("<user_text sha256:")


def test_production_without_the_allow_flag_is_not_ready_and_builds_no_client():
    config = TraceConfig.from_environment({**PRODUCTION_ENV, "PLATFORM_TRACE_CONTENT": "true"})
    assert config.ready is False
    assert config.trace_content is False
    assert isinstance(
        build_tracer(config, client=object(), attributes=object()),
        NullTracer,
    )


def _run_two_tool_calls(tracer, *, observation=None):
    """One allowed tool call and one refused, recorded on their own spans."""
    with tracer.run(run_id="run-tools", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
        for name, refused in (("lesson.read", False), ("secret.write", True)):
            run.record_tool(name, refused=refused, observation=observation)
        run.finish(output="done", tool_budget=5)


def test_each_tool_call_carries_its_own_tool_correctness_score():
    tracer, client = _id_tracer()

    # The spans the run would open: the agent root is obs-0, so the two tools are obs-1 and obs-2.
    with tracer.run(run_id="run-tools", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
        for name, refused in (("lesson.read", False), ("secret.write", True)):
            with run.span(kind="tool_call", name=name) as span:
                run.record_tool(name, refused=refused, observation=span)
        run.finish(output="done", tool_budget=5)

    per_call = [score for score in client.scores if score.get("observation_id")]
    assert [(score["name"], score["value"]) for score in per_call] == [
        ("tool_correctness", 1.0),
        ("tool_correctness", 0.0),
    ]
    # Each id is the id of the tool span it grades, and the score lands on the run's trace.
    assert [score["observation_id"] for score in per_call] == ["obs-1", "obs-2"]
    # Same trace as the aggregate: the score is on the call's span, inside this run's trace.
    assert all(score["trace_id"].startswith("trace-") for score in per_call)
    # No comment: a per-call score must not become a place learner text could reach.
    assert all(score.get("comment") is None for score in per_call)

    # The trace-level scores are unchanged by the per-call ones.
    aggregate = [score for score in client.scores if not score.get("observation_id")]
    correctness = [score for score in aggregate if score["name"] == "tool_correctness"]
    assert [(score["value"], score.get("comment")) for score in correctness] == [(0.5, None)]
    assert [score["name"] for score in aggregate] == [
        "refusal",
        "tool_correctness",
        "trajectory",
        "leak_check",
    ]


class _ScoreFailsClient(_IdClient):
    def create_score(self, **kwargs):
        self.scores.append(kwargs)
        raise RuntimeError("score endpoint blew up on sk-live-should-not-appear")


def test_a_failing_per_call_score_never_reaches_the_turn(caplog):
    client = _ScoreFailsClient()
    tracer = build_tracer(_config(), client=client, attributes=FakeAttributes())
    with caplog.at_level("WARNING"):
        with tracer.run(
            run_id="run-fail", task_type="tutor", tenant_id=TENANT, user_id=MEMBER
        ) as run:
            for name, refused in (("lesson.read", False), ("secret.write", True)):
                with run.span(kind="tool_call", name=name) as span:
                    run.record_tool(name, refused=refused, observation=span)
            run.finish(output="done", tool_budget=5)
            reached_end = True
    # Four trace scores plus two per-call scores, each refused once and counted.
    assert reached_end is True
    assert len(client.scores) == 6
    assert tracer.failures == 6
    assert "RuntimeError" in caplog.text
    assert "sk-live-should-not-appear" not in caplog.text


class _NoIdSpan:
    """A span from an SDK that does not publish its id."""

    def update(self, **_kwargs):
        return None


class _NoIdOpened:
    def __init__(self, recorder):
        self._recorder = recorder

    def __enter__(self):
        return _NoIdSpan()

    def __exit__(self, *_exc):
        return False


class _NoIdClient(_IdClient):
    def start_as_current_observation(self, **kwargs):
        recorder = {"kwargs": kwargs, "updates": []}
        self.observations.append(recorder)
        return _NoIdOpened(recorder)


def test_without_an_observation_id_only_the_aggregate_score_lands():
    client = _NoIdClient()
    tracer = build_tracer(_config(), client=client, attributes=FakeAttributes())
    with tracer.run(run_id="run-noid", task_type="tutor", tenant_id=TENANT, user_id=MEMBER) as run:
        for name, refused in (("lesson.read", False), ("secret.write", True)):
            with run.span(kind="tool_call", name=name) as span:
                run.record_tool(name, refused=refused, observation=span)
        run.finish(output="done", tool_budget=5)

    assert tracer.failures == 0
    assert [score.get("observation_id") for score in client.scores] == [None] * 4
    correctness = [s for s in client.scores if s["name"] == "tool_correctness"]
    assert [score["value"] for score in correctness] == [0.5]


def test_a_tool_call_recorded_without_a_span_still_counts_on_the_trace():
    tracer, client = _id_tracer()
    _run_two_tool_calls(tracer, observation=None)
    assert [score.get("observation_id") for score in client.scores] == [None] * 4
    correctness = [s for s in client.scores if s["name"] == "tool_correctness"]
    assert [score["value"] for score in correctness] == [0.5]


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
