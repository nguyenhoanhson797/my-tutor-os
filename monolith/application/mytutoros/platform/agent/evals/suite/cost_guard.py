"""A hard cost and wall-clock guard for live eval model calls.

The suite's per-turn reserve is not enough: one turn can make many model calls, and a single
call can cost more than the reserve. This wraps the OpenAI-compatible client every live run uses
and checks *before each call* that the estimated cost still fits under the remaining cap. The
actual usage of each call is added afterwards, so the next check sees the real spend.

The guard also writes its running total to a small ledger file. The CLI reads that file when a
case process is killed by the per-case timeout, so a timeout cannot make spent money disappear.

Prices are USD per million tokens. The caller passes the provider's real rates; the CLI does not
guess an Opus-level number when they are absent.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import json
import os
from pathlib import Path
import time
from typing import Any

#: A cached prompt token is billed at a tenth of an input token (the platform's own ratio).
CACHE_READ_RATIO = 0.1


class CostCapExceeded(RuntimeError):
    """The next call could cross the live run's hard USD cap."""


class CaseDeadlineExceeded(RuntimeError):
    """The case's wall-clock guard fired before a model call."""


def _usage_value(usage: Any, name: str, default: int = 0) -> int:
    if usage is None:
        return default
    if isinstance(usage, dict):
        value = usage.get(name)
    else:
        value = getattr(usage, name, None)
    try:
        return int(value or default)
    except (TypeError, ValueError):
        return default


def _cached_tokens(usage: Any) -> int:
    if usage is None:
        return 0
    details = (
        usage.get("prompt_tokens_details")
        if isinstance(usage, dict)
        else getattr(usage, "prompt_tokens_details", None)
    )
    if details is None:
        return 0
    if isinstance(details, dict):
        value = details.get("cached_tokens")
    else:
        value = getattr(details, "cached_tokens", None)
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


@dataclass
class CostMeter:
    """Running real spend for one live case, with a hard cap and an optional deadline."""

    cap_usd: float
    price_in_per_mtok: float
    price_out_per_mtok: float
    spent_usd: float = 0.0
    tokens: int = 0
    deadline: float | None = None
    ledger_path: Path | None = None
    trip_reason: str | None = None
    _case_usd_start: float = field(default=0.0, repr=False)
    _case_tokens_start: int = field(default=0, repr=False)

    def begin_case(self) -> None:
        self._case_usd_start = self.spent_usd
        self._case_tokens_start = self.tokens
        self.trip_reason = None

    @property
    def case_usd(self) -> float:
        return round(self.spent_usd - self._case_usd_start, 8)

    @property
    def case_tokens(self) -> int:
        return self.tokens - self._case_tokens_start

    def set_case_deadline(self, seconds: float | None) -> None:
        self.deadline = None if not seconds or seconds <= 0 else time.monotonic() + seconds

    def _estimate(self, kwargs: dict[str, Any]) -> float:
        messages = kwargs.get("messages") or []
        chars = 0
        for message in messages:
            if isinstance(message, dict):
                chars += len(str(message.get("content") or ""))
                chars += len(json.dumps(message.get("tool_calls") or []))
            else:
                chars += len(str(message))
        chars += len(json.dumps(kwargs.get("tools") or []))
        # A conservative prompt estimate: four characters per token, then +128 for framing.
        prompt_tokens = max(1, chars // 4) + 128
        max_output = kwargs.get("max_tokens") or kwargs.get("max_completion_tokens") or 8192
        try:
            completion_tokens = int(max_output)
        except (TypeError, ValueError):
            completion_tokens = 8192
        return (
            prompt_tokens * self.price_in_per_mtok + completion_tokens * self.price_out_per_mtok
        ) / 1_000_000

    def check_before(self, kwargs: dict[str, Any]) -> None:
        if self.deadline is not None and time.monotonic() >= self.deadline:
            self.trip_reason = "case timeout reached before the next model call"
            raise CaseDeadlineExceeded(self.trip_reason)
        estimate = self._estimate(kwargs)
        if self.spent_usd + estimate > self.cap_usd:
            self.trip_reason = (
                f"cost cap reached: ${self.spent_usd:.6f} spent, next call up to "
                f"${estimate:.6f}, cap ${self.cap_usd:.6f}"
            )
            raise CostCapExceeded(self.trip_reason)

    def record(self, usage: Any) -> None:
        if usage is None:
            return
        prompt = _usage_value(usage, "prompt_tokens")
        completion = _usage_value(usage, "completion_tokens")
        cached = min(_cached_tokens(usage), prompt)
        uncached = max(0, prompt - cached)
        cost = (
            uncached * self.price_in_per_mtok
            + cached * self.price_in_per_mtok * CACHE_READ_RATIO
            + completion * self.price_out_per_mtok
        ) / 1_000_000
        self.spent_usd = round(self.spent_usd + cost, 8)
        self.tokens += prompt + completion
        self._write_ledger()

    def _write_ledger(self) -> None:
        if self.ledger_path is None:
            return
        try:
            payload = json.dumps(
                {"spent_usd": self.spent_usd, "tokens": self.tokens}, ensure_ascii=False
            )
            temporary = self.ledger_path.with_suffix(".tmp")
            temporary.write_text(payload, encoding="utf-8")
            os.replace(temporary, self.ledger_path)
        except OSError:
            # The ledger is a timeout aid, never a reason to fail a paid call.
            pass


class _MeteredStream:
    def __init__(self, inner: Any, meter: CostMeter) -> None:
        self._inner = inner
        self._meter = meter

    def __aiter__(self) -> "_MeteredStream":
        return self

    async def __anext__(self) -> Any:
        chunk = await self._inner.__anext__()
        self._meter.record(getattr(chunk, "usage", None))
        return chunk


def instrument_client(client: Any, meter: CostMeter) -> Any:
    """Wrap ``client.chat.completions.create`` with the guard and the usage meter."""
    create = client.chat.completions.create

    async def guarded_create(**kwargs: Any) -> Any:
        meter.check_before(kwargs)
        response = await create(**kwargs)
        if kwargs.get("stream"):
            return _MeteredStream(response, meter)
        meter.record(getattr(response, "usage", None))
        return response

    client.chat.completions.create = guarded_create
    return client


def install_client_guard(meter: CostMeter):
    """Patch the platform's client factory for this process; returns the original factory.

    ``loop._production_llm`` imports ``build_openai_client`` inside the function, so patching the
    module attribute covers the tool loop, deepagents and the course build alike.
    """
    from mytutoros.runtime.agentic import client as client_module

    original = client_module.build_openai_client

    def guarded(config):
        return instrument_client(original(config), meter)

    client_module.build_openai_client = guarded
    return original
