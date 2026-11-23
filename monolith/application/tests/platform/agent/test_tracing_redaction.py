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
