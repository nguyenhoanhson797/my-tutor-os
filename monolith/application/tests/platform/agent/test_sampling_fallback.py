"""A provider that rejects optional sampling parameters must not end the learner's turn.

The fake OpenAI client raises ``openai.BadRequestError`` whenever ``temperature`` is in the
request, like the owner's BYOK gateway. No network and no real key.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

import httpx
import openai
import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import sampling
from mytutoros.platform.agent.turn_credentials import ResolvedTurn

from .test_loop_scripted import (
    FINAL_TURN,
    TASK,
    RecordingTool,
    ScriptedClient,
    _stub_identity_and_course,
)

SECRET_KEY = "sk-never-leak-this-key"
BODY_ECHO = "echoed-private-lesson-text"
BASE_URL = "https://gateway.invalid/v1"
MODEL = "claude-haiku-5-5"


def _status_error(status: int) -> openai.APIStatusError:
    request = httpx.Request("POST", f"{BASE_URL}/chat/completions")
    response = httpx.Response(status, request=request, json={"error": {"message": BODY_ECHO}})
    cls = {
        400: openai.BadRequestError,
        401: openai.AuthenticationError,
        429: openai.RateLimitError,
    }.get(status, openai.APIStatusError)
    return cls(BODY_ECHO, response=response, body={"error": BODY_ECHO})


class RejectingClient(ScriptedClient):
    """Raises ``status`` when ``temperature`` is sent (or on every call with ``always=True``)."""

    def __init__(self, turns, *, status: int = 400, always: bool = False) -> None:
        super().__init__(turns)
        inner_create = self.chat.completions.create
        self.attempts: list[dict[str, Any]] = []

        async def create(**kwargs: Any):
            self.attempts.append(dict(kwargs))
            if always or "temperature" in kwargs:
                raise _status_error(status)
            return await inner_create(**kwargs)

        self.chat.completions.create = create


def _resolved(billing: str | None) -> ResolvedTurn:
    return ResolvedTurn(
        provider="custom",
        model=MODEL,
        base_url=BASE_URL,
        api_key=SECRET_KEY,
        binding="openai",
        billing=billing,
    )


@pytest.fixture(autouse=True)
def _fresh_memory():
    sampling.forget_rejections()
    yield
    sampling.forget_rejections()


def _run(monkeypatch, client, billing):
    _stub_identity_and_course(monkeypatch)
    monkeypatch.setattr(agent_loop, "resolve_turn", lambda session, actor, *_: _resolved(billing))
    monkeypatch.setattr("mytutoros.runtime.agentic.client.build_openai_client", lambda c: client)
    monkeypatch.setattr(
        "mytutoros.runtime.agentic.client.can_use_native_tool_calling", lambda **kwargs: True
    )
    return asyncio.run(
        agent_loop.run_platform_agent(
            TASK, [RecordingTool("lesson.read")], agent_loop.Budget(), session=object()
        )
    )


def test_byok_turn_sends_no_temperature_and_succeeds(monkeypatch):
    client = RejectingClient([FINAL_TURN])

    outcome = _run(monkeypatch, client, "byok")

    assert outcome.status == "ok"
    assert len(client.attempts) == 1
    assert "temperature" not in client.attempts[0]


def test_platform_turn_keeps_temperature_but_retries_once_after_a_400(monkeypatch):
    client = RejectingClient([FINAL_TURN])

    outcome = _run(monkeypatch, client, None)

    assert outcome.status == "ok"
    assert [("temperature" in a) for a in client.attempts] == [True, False]
    assert client.attempts[0]["temperature"] == 0.2


def test_the_rejected_shape_is_remembered_per_endpoint_and_model(monkeypatch):
    _run(monkeypatch, RejectingClient([FINAL_TURN]), None)
    second = RejectingClient([FINAL_TURN])

    outcome = _run(monkeypatch, second, None)

    assert outcome.status == "ok"
    assert [("temperature" in a) for a in second.attempts] == [False]
    assert sampling.remembered_rejection(sampling.endpoint_key(BASE_URL, MODEL))
    assert not sampling.remembered_rejection(sampling.endpoint_key(BASE_URL, "other-model"))


def test_a_400_that_is_not_about_sampling_is_not_remembered(monkeypatch):
    client = RejectingClient([FINAL_TURN], always=True)

    outcome = _run(monkeypatch, client, None)

    assert outcome.status == "error"
    # Without sampling, then without the cache markers, then without tools, then the real error.
    assert len(client.attempts) == 4
    assert outcome.events[-1]["status"] == "400"
    assert not sampling.remembered_rejection(sampling.endpoint_key(BASE_URL, MODEL))


@pytest.mark.parametrize(
    ("status", "expected"), [(401, "401"), (403, "403"), (429, "429"), (503, "5xx")]
)
def test_other_statuses_do_not_retry_and_report_the_status_class(monkeypatch, status, expected):
    client = RejectingClient([FINAL_TURN], status=status)

    outcome = _run(monkeypatch, client, None)

    assert outcome.status == "error"
    assert outcome.code == "provider_unavailable"
    assert len(client.attempts) == 1
    event = outcome.events[-1]
    assert event["reason"] == "provider_rejected_request"
    assert event["status"] == expected


def test_neither_key_nor_provider_body_reaches_events_or_logs(monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    client = RejectingClient([FINAL_TURN], status=401, always=True)

    outcome = _run(monkeypatch, client, "byok")

    seen = json.dumps(outcome.events, default=str) + repr(outcome) + caplog.text
    assert SECRET_KEY not in seen
    assert BODY_ECHO not in seen
    assert outcome.events[-1]["status"] == "401"


def test_a_failure_that_is_not_an_http_status_has_no_reason(monkeypatch):
    outcome = _run(monkeypatch, ScriptedClient([]), None)  # exhausted: raises RuntimeError

    assert outcome.code == "provider_unavailable"
    assert outcome.events == []


def test_the_refusal_event_shape():
    assert sampling.provider_refusal_event(_status_error(400)) == {
        "type": "error",
        "code": "provider_unavailable",
        "reason": "provider_rejected_request",
        "status": "400",
    }
    assert sampling.provider_refusal_event(RuntimeError("x")) is None


@pytest.mark.parametrize(("billing", "sends_temperature"), [("byok", False), (None, True)])
def test_auxiliary_completion_sends_no_temperature_to_a_byok_endpoint(billing, sends_temperature):
    from mytutoros.platform.agent.gateway import provider_settings_for
    from mytutoros.platform.agent.provider import make_completion

    sent: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        message = {"role": "assistant", "content": "hello"}
        return httpx.Response(
            200,
            json={
                "id": "x",
                "object": "chat.completion",
                "created": 0,
                "model": MODEL,
                "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
            },
        )

    settings = provider_settings_for(_resolved(billing))
    complete = make_completion(settings, transport=httpx.MockTransport(handler))

    assert asyncio.run(complete("hi", "be brief")) == "hello"
    assert ("temperature" in sent[0]) is sends_temperature
    assert SECRET_KEY not in repr(settings)
