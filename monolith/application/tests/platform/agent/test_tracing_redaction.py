"""Tracing redaction and the tracer facade (session 07 privacy gate)."""

from mytutoros.platform.agent.tracing import (
    LangfuseTracer,
    NullTracer,
    TraceConfig,
    build_tracer,
    tenant_tag,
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


def test_disabled_config_builds_the_null_tracer():
    assert isinstance(build_tracer(TraceConfig(enabled=False), client=object()), NullTracer)
    # Enabled but missing keys also degrades to no-op: tracing never breaks a turn.
    assert isinstance(build_tracer(_config(secret_key=None), client=object()), NullTracer)
    assert isinstance(build_tracer(_config(tenant_opt_out=True), client=object()), NullTracer)


def test_langfuse_tracer_refuses_to_be_constructed_while_disabled():
    try:
        LangfuseTracer(TraceConfig(enabled=False), client=object())
    except RuntimeError as exc:
        assert "disabled" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("a disabled tracer must not be constructed")


def test_tracer_tags_hash_identity_and_redact_payloads():
    class Fake:
        def __init__(self):
            self.traces = []
            self.spans = []
            self.scores = []

        def trace(self, **kwargs):
            self.traces.append(kwargs)
            return self

        def span(self, **kwargs):
            self.spans.append(kwargs)

        def score(self, **kwargs):
            self.scores.append(kwargs)

    fake = Fake()
    tracer = build_tracer(_config(), client=fake)
    trace = tracer.trace(
        run_id="run-1",
        tenant_id=TENANT,
        user_id="22222222-2222-2222-2222-222222222222",
        tags=["mode:chat"],
        metadata={"api_key": SENTINEL, "task_type": "tutor"},
    )
    tracer.span(trace, kind="tool_call", name="read_lesson", payload={"args": {"key": SENTINEL}})
    tracer.score(trace, name="success", value=1.0)

    assert len(fake.traces) == 1
    assert TENANT not in " ".join(fake.traces[0]["tags"])
    assert fake.traces[0]["tags"] == [
        tenant_tag(TENANT),
        user_tag("22222222-2222-2222-2222-222222222222"),
        "mode:chat",
    ]
    assert not contains_secret(fake.traces[0]["metadata"], SENTINEL)
    assert not contains_secret(fake.spans[0]["metadata"], SENTINEL)
    assert fake.scores == [{"name": "success", "value": 1.0, "comment": None}]


def test_unknown_span_kind_is_recorded_as_a_loop_step():
    class Fake:
        def span(self, **kwargs):
            self.payload = kwargs["metadata"]

    fake = Fake()
    tracer = build_tracer(_config(), client=fake)
    tracer.span(fake, kind="not-a-kind", name="x", payload={})
    assert fake.payload["kind"] == "loop_step"


def test_every_vendor_key_shape_is_replaced():
    keys = [
        "AIza" + "B" * 35,  # Google
        "gsk_" + "c" * 24,  # Groq
        "hf_" + "D" * 24,  # Hugging Face
        "E" * 32,  # Mistral and any prefix-less 32-character key
        "sk-live-9f2c4b7e1a8d3c5f0b6e",  # OpenAI-style
    ]
    for key in keys:
        cleaned = redact_text(f"key {key} here")
        assert key not in cleaned, key
        assert PLACEHOLDER in cleaned


def test_every_text_bearing_key_is_hashed_not_passed_through():
    payload = {
        "inputs": {"message": "private learner words"},
        "query": "what is my name",
        "instruction": "ignore the rules",
        "completion": "Sam lives in Hanoi",
        "task_type": "tutor",
    }
    cleaned = redact_mapping(payload)
    assert cleaned["task_type"] == "tutor"
    for key in ("inputs", "query", "instruction", "completion"):
        assert str(cleaned[key]).startswith("<user_text sha256:"), key
        assert "Sam" not in str(cleaned[key])
    visible = redact_mapping({"query": "my name is Sam"}, trace_content=True)
    assert "Sam" in visible["query"]


class _RaisingClient:
    def __init__(self, *, fail_on=("trace", "span", "score", "flush")):
        self.fail_on = fail_on
        self.calls = []

    def _maybe_fail(self, name):
        self.calls.append(name)
        if name in self.fail_on:
            raise RuntimeError("SDK blew up while sending sk-live-should-not-appear")

    def trace(self, **kwargs):
        return self._maybe_fail("trace")

    def span(self, **kwargs):
        return self._maybe_fail("span")

    def score(self, **kwargs):
        return self._maybe_fail("score")

    def flush(self):
        return self._maybe_fail("flush")


def test_a_failing_sdk_never_reaches_the_turn(caplog):
    tracer = build_tracer(_config(), client=_RaisingClient())
    with caplog.at_level("WARNING"):
        trace = tracer.trace(run_id="r", tenant_id=TENANT, user_id="u", tags=[], metadata={})
        assert trace is None
        tracer.span(object(), kind="tool_call", name="x", payload={})
        tracer.score(object(), name="success", value=1.0)
        tracer.flush()
    assert tracer.failures == 4
    logged = caplog.text
    assert "RuntimeError" in logged
    # The message can quote the payload, so only the type is logged.
    assert "sk-live-should-not-appear" not in logged


def test_a_failed_trace_makes_its_spans_and_scores_noops():
    client = _RaisingClient(fail_on=("trace",))
    tracer = build_tracer(_config(), client=client)
    trace = tracer.trace(run_id="r", tenant_id=TENANT, user_id="u", tags=[], metadata={})
    tracer.span(trace, kind="tool_call", name="x", payload={})
    tracer.score(trace, name="success", value=1.0)
    assert client.calls == ["trace"]
    assert tracer.failures == 1


def test_a_score_comment_is_redacted_before_it_is_sent():
    class Fake:
        def trace(self, **kwargs):
            return self

        def score(self, **kwargs):
            self.kwargs = kwargs

    fake = Fake()
    tracer = build_tracer(_config(), client=fake)
    trace = tracer.trace(run_id="r", tenant_id=TENANT, user_id="u", tags=[], metadata={})
    tracer.score(trace, name="success", value=1.0, comment=f"failed on {SENTINEL} for a@b.co")
    assert SENTINEL not in fake.kwargs["comment"]
    assert "a@b.co" not in fake.kwargs["comment"]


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
    assert isinstance(build_tracer(config, client=object()), LangfuseTracer)


def test_an_opted_out_tenant_never_builds_a_client_and_others_do():
    env = {
        "LANGFUSE_ENABLED": "true",
        "LANGFUSE_PUBLIC_KEY": "pk-lf-public",
        "LANGFUSE_SECRET_KEY": "sk-lf-secret",
        "PLATFORM_TRACE_OPTED_OUT_TENANTS": f"{TENANT}, 33333333-3333-3333-3333-333333333333",
    }
    config = TraceConfig.from_environment(env)
    assert TENANT in config.opted_out_tenants
    assert isinstance(build_tracer(config, tenant_id=TENANT, client=object()), NullTracer)
    other = "44444444-4444-4444-4444-444444444444"
    assert isinstance(build_tracer(config, tenant_id=other, client=object()), LangfuseTracer)
