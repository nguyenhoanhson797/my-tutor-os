"""A model that rejects any ``tools`` parameter still gives a chat answer, and says so once.

The fake client raises a bare 400 whenever ``tools`` is in the request, like the owner's endpoint
for a model that answers plain chat. No network and no real key.
"""

from __future__ import annotations

import asyncio
from typing import Any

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
from .test_sampling_fallback import BASE_URL, _status_error

MODEL = "gpt-6-luna"


class NoToolsClient(ScriptedClient):
    """Raises ``status`` when ``tools`` is sent (or on every call with ``always=True``)."""

    def __init__(self, turns, *, status: int = 400, always: bool = False) -> None:
        super().__init__(turns)
        inner_create = self.chat.completions.create
        self.attempts: list[dict[str, Any]] = []

        async def create(**kwargs: Any):
            self.attempts.append(dict(kwargs))
            if always or "tools" in kwargs or "tool_choice" in kwargs:
                raise _status_error(status)
            return await inner_create(**kwargs)

        self.chat.completions.create = create


@pytest.fixture(autouse=True)
def _fresh_memory():
    sampling.forget_rejections()
    yield
    sampling.forget_rejections()


def _run(monkeypatch, client, events):
    _stub_identity_and_course(monkeypatch)
    resolved = ResolvedTurn(
        provider="custom",
        model=MODEL,
        base_url=BASE_URL,
        api_key="sk-test",
        binding="custom",
        billing="byok",
    )
    monkeypatch.setattr(agent_loop, "resolve_turn", lambda session, actor, *_: resolved)
    monkeypatch.setattr("mytutoros.runtime.agentic.client.build_openai_client", lambda c: client)
    monkeypatch.setattr(
        "mytutoros.runtime.agentic.client.can_use_native_tool_calling", lambda **kwargs: True
    )
    return asyncio.run(
        agent_loop.run_platform_agent(
            TASK,
            [RecordingTool("lesson.read")],
            agent_loop.Budget(),
            session=object(),
            emit=lambda kind, payload: events.append((kind, payload)),
        )
    )


def _notes(events):
    return [p for kind, p in events if kind == "status" and p.get("code") == sampling.NO_TOOLS_CODE]


def test_a_model_that_rejects_tools_answers_in_chat_and_says_so_once(monkeypatch):
    client = NoToolsClient([FINAL_TURN])
    events: list[tuple[str, dict]] = []

    outcome = _run(monkeypatch, client, events)

    assert outcome.status == "ok"
    assert not outcome.code
    assert [("tools" in a) for a in client.attempts] == [True, False]
    assert "tool_choice" not in client.attempts[1]
    notes = _notes(events)
    assert len(notes) == 1
    assert "without" in notes[0]["text"]


def test_the_no_tools_shape_is_remembered_per_endpoint_and_model(monkeypatch):
    _run(monkeypatch, NoToolsClient([FINAL_TURN]), [])
    second = NoToolsClient([FINAL_TURN])
    events: list[tuple[str, dict]] = []

    outcome = _run(monkeypatch, second, events)

    assert outcome.status == "ok"
    assert [("tools" in a) for a in second.attempts] == [False]
    assert len(_notes(events)) == 1  # a new run is told once too
    key = sampling.endpoint_key(BASE_URL, MODEL)
    assert sampling.remembered_rejection(key, sampling.TOOLS)
    assert not sampling.remembered_rejection(
        sampling.endpoint_key(BASE_URL, "other"), sampling.TOOLS
    )


def test_a_model_that_takes_tools_is_untouched_and_silent(monkeypatch):
    client = ScriptedClient([FINAL_TURN])
    events: list[tuple[str, dict]] = []

    assert _run(monkeypatch, client, events).status == "ok"

    assert "tools" in client.requests[0]
    assert _notes(events) == []


@pytest.mark.parametrize("status", [401, 403, 429, 503])
def test_other_statuses_never_retry_without_tools(monkeypatch, status):
    client = NoToolsClient([FINAL_TURN], status=status)
    events: list[tuple[str, dict]] = []

    outcome = _run(monkeypatch, client, events)

    assert outcome.status == "error"
    assert len(client.attempts) == 1
    assert _notes(events) == []
    assert not sampling.remembered_rejection(sampling.endpoint_key(BASE_URL, MODEL), sampling.TOOLS)


def test_a_400_that_is_not_about_tools_is_not_remembered_and_stays_an_error(monkeypatch):
    client = NoToolsClient([FINAL_TURN], always=True)
    events: list[tuple[str, dict]] = []

    outcome = _run(monkeypatch, client, events)

    assert outcome.status == "error"
    assert outcome.events[-1]["status"] == "400"
    assert len(client.attempts) == 2  # with tools, then without, then the real error
    assert not sampling.remembered_rejection(sampling.endpoint_key(BASE_URL, MODEL), sampling.TOOLS)
    assert _notes(events) == []
