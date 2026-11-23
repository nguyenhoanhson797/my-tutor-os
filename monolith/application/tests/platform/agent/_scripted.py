"""Scripted OpenAI-compatible client for agent loop tests.

Each model turn is a ``TOOL`` label plus native tool-call deltas, or ``FINISH``.
"""

from __future__ import annotations

import asyncio
import copy
import json
from types import SimpleNamespace
from typing import Any


def text(content: str) -> SimpleNamespace:
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=content, tool_calls=None))]
    )


def tool_delta(name: str, args: dict[str, Any], call_id: str) -> SimpleNamespace:
    function = SimpleNamespace(name=name, arguments=json.dumps(args))
    tool_call = SimpleNamespace(index=0, id=call_id, function=function, extra_content=None)
    return SimpleNamespace(
        choices=[SimpleNamespace(delta=SimpleNamespace(content=None, tool_calls=[tool_call]))]
    )


def tool_turn(name: str, args: dict[str, Any], call_id: str) -> list[SimpleNamespace]:
    return [text("``TOOL``\n"), tool_delta(name, args, call_id)]


def with_usage(chunks: list[SimpleNamespace], total_tokens: int) -> list[SimpleNamespace]:
    chunks[-1].usage = SimpleNamespace(
        prompt_tokens=total_tokens, completion_tokens=0, total_tokens=total_tokens
    )
    return chunks


FINAL_TURN = [text("``FINISH``\ndone")]


async def _stream(chunks: list[SimpleNamespace]):
    for chunk in chunks:
        yield chunk


class ScriptedClient:
    def __init__(self, turns: list[list[SimpleNamespace]], *, delay: float = 0.0) -> None:
        self._turns = list(turns)
        self._delay = delay
        self.messages: list[list[dict[str, Any]]] = []
        self.requests: list[dict[str, Any]] = []

        class _Completions:
            def __init__(self, parent: ScriptedClient) -> None:
                self.parent = parent

            async def create(self, **kwargs: Any):
                # Record what this call saw. The loop owns the tool-schema list and rewrites it in
                # place on a mode switch, so a stored reference would show a later state.
                self.parent.requests.append(copy.deepcopy(kwargs))
                self.parent.messages.append(copy.deepcopy(list(kwargs.get("messages") or [])))
                if self.parent._delay:
                    await asyncio.sleep(self.parent._delay)
                if not self.parent._turns:
                    raise RuntimeError("scripted client exhausted")
                return _stream(self.parent._turns.pop(0))

        class _Chat:
            def __init__(self, parent: ScriptedClient) -> None:
                self.completions = _Completions(parent)

        self.chat = _Chat(self)
