"""Two caps on the protocol repair: how long the correction is, and how many rounds may use it.

A repair round re-sends the whole history, so a model that keeps breaking the protocol used to pay
for the same correction until the iteration budget ran out. The loop now spends at most
``MAX_PROTOCOL_REPAIRS`` rounds and then finalizes through the host's own finish path; the
correction text is clipped to a short instruction.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any

import pytest

from mytutoros.runtime.agentic.loop import (
    MAX_PROTOCOL_REPAIRS,
    REPAIR_MESSAGE_MAX_CHARS,
    LabelProtocol,
    _bounded_repair_message,
    run_agentic_loop,
)
from mytutoros.runtime.agentic.tool_dispatch import DispatchOutcome
from mytutoros.runtime.stream_bus import StreamBus

PROTOCOL = LabelProtocol(
    allowed=("THINK", "FINISH"),
    terminal=frozenset({"FINISH"}),
    intermediate=frozenset({"THINK"}),
    final=frozenset({"FINISH"}),
    tool_label=None,
)


def _chunk(content: str) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=content, tool_calls=None))]
    )


async def _stream(chunks):
    for chunk in chunks:
        yield chunk


class ScriptedClient:
    def __init__(self, turns: list[list[str]]) -> None:
        self._turns = list(turns)
        self.calls: list[list[dict[str, Any]]] = []

        class _Completions:
            def __init__(self, parent: ScriptedClient) -> None:
                self.parent = parent

            async def create(self, **kwargs: Any):
                self.parent.calls.append(list(kwargs.get("messages") or []))
                if not self.parent._turns:
                    raise RuntimeError("scripted client exhausted")
                return _stream([_chunk(text) for text in self.parent._turns.pop(0)])

        self.chat = SimpleNamespace(completions=_Completions(self))


class Host:
    """A host whose finish path reports that it could not finish."""

    def __init__(
        self, *, repair_text: str = "Reply again with one label on the first line."
    ) -> None:
        self.finalize_calls = 0
        self.repair_text = repair_text

    async def guard_context_window(self, messages: list[dict[str, Any]]) -> None:
        return None

    def build_iteration_trace_meta(self, iteration: int):
        return ({"iter": iteration}, {"iter": iteration, "final": True})

    async def dispatch_tools(self, *, iteration, tool_calls):
        return DispatchOutcome()

    async def resolve_pause(self, dispatch) -> bool:
        return False

    async def emit_terminator(self, payload) -> None:
        return None

    async def emit_final(self, text: str, final_meta: dict[str, Any]) -> None:
        return None

    def assistant_message_with_tool_calls(self, *, content, tool_calls):
        return {"role": "assistant", "content": content, "tool_calls": tool_calls}

    def protocol_retry_notice(self) -> str:
        return "The reply did not start with a valid label. Retrying."

    def protocol_repair_message(self, violation: str) -> str:
        return self.repair_text

    async def force_finalize(self, *, messages, start_iteration):
        self.finalize_calls += 1
        return ("", False, 0)


def _run(client, host, *, max_iterations: int = 20):
    return asyncio.run(
        run_agentic_loop(
            initial_messages=[
                {"role": "system", "content": "rules"},
                {"role": "user", "content": "go"},
            ],
            protocol=PROTOCOL,
            client=client,
            model="x",
            completion_kwargs={},
            binding=None,
            tool_schemas=None,
            stream=StreamBus(),
            source="test",
            stage="test",
            max_iterations=max_iterations,
            host=host,
        )
    )


def test_repairs_stop_at_the_cap_and_the_host_finalizes():
    # Every round is unlabeled, so every round would be a repair round without a cap.
    client = ScriptedClient([["no label here"]] * 10)
    host = Host()

    outcome = _run(client, host)

    assert len(client.calls) == MAX_PROTOCOL_REPAIRS + 1, "the last round is not corrected again"
    assert host.finalize_calls == 1
    assert outcome.completed is False, "the host's finish path is what decides the run ends"


def test_one_repair_is_still_spent_before_the_cap_finalizes():
    client = ScriptedClient([["no label here"]] * 10)
    host = Host()

    _run(client, host)

    # One unlabeled draft is kept as assistant context, and one correction is injected, before
    # the next round; the cap then stops any further correct-and-retry.
    second_request = client.calls[1]
    assert any(
        message.get("role") == "user" and "one label" in message["content"]
        for message in second_request
    )
    # The final round carries both corrections (one per allowed repair) and no more.
    corrections = [
        message
        for message in client.calls[-1]
        if message.get("role") == "user" and "one label" in message["content"]
    ]
    assert len(corrections) == MAX_PROTOCOL_REPAIRS


def test_a_good_run_spends_no_repair():
    client = ScriptedClient([["``FINISH``\ndone"]])
    host = Host()

    outcome = _run(client, host)

    assert outcome.completed is True
    assert outcome.final_label == "FINISH"
    assert host.finalize_calls == 0


def test_the_correction_message_stays_short():
    long_text = "Reply again. " + ("Start with exactly one label on the first line. " * 40)
    client = ScriptedClient([["no label here"], ["``FINISH``\ndone"]])
    host = Host(repair_text=long_text)

    _run(client, host)

    corrections = [
        message["content"]
        for message in client.calls[1]
        if message.get("role") == "user" and message["content"] != "go"
    ]
    assert len(corrections) == 1
    assert len(corrections[0]) <= REPAIR_MESSAGE_MAX_CHARS + len(" ...")
    assert corrections[0].startswith("Reply again.")


@pytest.mark.parametrize(
    "text",
    [
        "short",
        "  padded  ",
        "word " * 200,
        "x" * (REPAIR_MESSAGE_MAX_CHARS + 50),
    ],
)
def test_the_bounded_message_never_exceeds_the_cap(text):
    bounded = _bounded_repair_message(text)

    assert len(bounded) <= REPAIR_MESSAGE_MAX_CHARS + len(" ...")
    assert bounded == bounded.strip()
