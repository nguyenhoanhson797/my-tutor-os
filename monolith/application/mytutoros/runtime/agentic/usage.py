"""Token-usage accumulator shared across LLM calls within a single turn."""

from __future__ import annotations

import logging
from typing import Any

from mytutoros.services.llm.usage_frame import usage_breakdown

logger = logging.getLogger(__name__)


class UsageTracker:
    """Accumulate prompt/completion tokens across many streaming LLM calls.

    Two ingestion paths:

    * :meth:`add_from_response` — read OpenAI ``CompletionUsage`` (or the
      streaming ``usage`` chunk) when the provider returns it.
    * :meth:`add_estimated` — fall back to a coarse ``chars / 3.5`` estimate
      for providers that don't emit ``usage`` (used by chat's answer-now path).

    Construct with ``model=<name>`` so :meth:`summary` can resolve a
    ``total_cost_usd`` via the pricing table in ``mytutoros.logging.stats``.
    """

    def __init__(self, *, model: str | None = None) -> None:
        self.prompt_tokens: int = 0
        self.completion_tokens: int = 0
        self.total_tokens: int = 0
        self.calls: int = 0
        self.model: str | None = model
        # Prompt-cache counters, a subset of ``prompt_tokens``; zero when the provider reports none.
        self.cache_read_tokens: int = 0
        self.cache_creation_tokens: int = 0
        # Per-agent split, keyed ``main:<mode>`` / ``sub:<slug>``. Empty on the legacy paths,
        # which keep the exact usage-map shape they had before item 77 slice C.
        self.by_agent: dict[str, dict[str, Any]] = {}
        self._agent_models: dict[str, str] = {}

    def _record_agent(
        self, agent_key: str | None, model: str | None, counts: dict[str, int]
    ) -> None:
        if not agent_key:
            return
        entry = self.by_agent.setdefault(
            agent_key,
            {
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "total_tokens": 0,
                "total_calls": 0,
                "cache_read_tokens": 0,
                "cache_creation_tokens": 0,
            },
        )
        entry["prompt_tokens"] += int(counts.get("prompt_tokens") or 0)
        entry["completion_tokens"] += int(counts.get("completion_tokens") or 0)
        entry["total_tokens"] += int(counts.get("total_tokens") or 0)
        entry["cache_read_tokens"] += int(counts.get("cache_read_tokens") or 0)
        entry["cache_creation_tokens"] += int(counts.get("cache_creation_tokens") or 0)
        entry["total_calls"] += 1
        if model:
            self._agent_models[agent_key] = model

    def add_from_response(
        self,
        response_or_usage: Any,
        *,
        agent_key: str | None = None,
        model: str | None = None,
    ) -> None:
        counts = usage_breakdown(getattr(response_or_usage, "usage", None) or response_or_usage)
        if not counts:
            return
        self.cache_read_tokens += counts.get("cache_read_input_tokens", 0)
        self.cache_creation_tokens += counts.get("cache_creation_input_tokens", 0)
        self.prompt_tokens += counts["prompt_tokens"]
        self.completion_tokens += counts["completion_tokens"]
        self.total_tokens += counts["total_tokens"]
        self.calls += 1
        # One line per model call that reported usage, so cached-token hits are visible in the
        # run's logs. An estimated or absent frame never reaches here, so it logs nothing.
        logger.debug(
            "step usage: model=%s prompt_tokens=%d completion_tokens=%d cached_read_tokens=%d "
            "cache_creation_tokens=%d call_total_tokens=%d run_total_tokens=%d",
            model or self.model,
            counts["prompt_tokens"],
            counts["completion_tokens"],
            counts.get("cache_read_input_tokens", 0),
            counts.get("cache_creation_input_tokens", 0),
            counts["total_tokens"],
            self.total_tokens,
        )
        self._record_agent(
            agent_key,
            model,
            {
                "prompt_tokens": counts["prompt_tokens"],
                "completion_tokens": counts["completion_tokens"],
                "total_tokens": counts["total_tokens"],
                "cache_read_tokens": counts.get("cache_read_input_tokens", 0),
                "cache_creation_tokens": counts.get("cache_creation_input_tokens", 0),
            },
        )

    def add_estimated(
        self,
        *,
        input_chars: int,
        output_chars: int,
        agent_key: str | None = None,
        model: str | None = None,
    ) -> None:
        est_input = int(input_chars / 3.5)
        est_output = int(output_chars / 3.5)
        self.prompt_tokens += est_input
        self.completion_tokens += est_output
        self.total_tokens += est_input + est_output
        self.calls += 1
        self._record_agent(
            agent_key,
            model,
            {
                "prompt_tokens": est_input,
                "completion_tokens": est_output,
                "total_tokens": est_input + est_output,
            },
        )

    def add_usage(
        self,
        *,
        agent_name: str = "",
        stage: str = "",
        model: str = "",
        system_prompt: str = "",
        user_prompt: str = "",
        response_text: str = "",
    ) -> None:
        """Adapter for :class:`~mytutoros.agents.base_agent.BaseAgent`.

        ``BaseAgent._track_tokens`` looks for an external tracker exposing
        ``add_usage(...)``; this method lets a :class:`UsageTracker` be
        passed as the ``token_tracker`` constructor argument so a
        capability pipeline can aggregate cost across all of its
        BaseAgent-derived sub-agents in one place.

        We fall back to a character-based estimate because BaseAgent
        only hands us the prompt/response text (the raw provider usage
        object is not available at that layer).
        """
        if model and not self.model:
            self.model = model
        input_chars = len(system_prompt or "") + len(user_prompt or "")
        output_chars = len(response_text or "")
        if input_chars or output_chars:
            self.add_estimated(input_chars=input_chars, output_chars=output_chars)

    def summary(self) -> dict[str, Any] | None:
        if self.calls == 0:
            return None
        cost_usd = usd_for(
            self.model,
            prompt_tokens=self.prompt_tokens,
            completion_tokens=self.completion_tokens,
        )
        summary = {
            "total_cost_usd": cost_usd,
            "total_tokens": self.total_tokens,
            "total_calls": self.calls,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
        }
        if self.cache_read_tokens:
            summary["cache_read_tokens"] = self.cache_read_tokens
        if self.cache_creation_tokens:
            summary["cache_creation_tokens"] = self.cache_creation_tokens
        if self.by_agent:
            agents: dict[str, dict[str, Any]] = {}
            total_cost = 0.0
            for key, data in sorted(self.by_agent.items()):
                cost = usd_for(
                    self._agent_models.get(key) or self.model,
                    prompt_tokens=data["prompt_tokens"],
                    completion_tokens=data["completion_tokens"],
                )
                entry = {
                    "total_cost_usd": cost,
                    "total_tokens": data["total_tokens"],
                    "total_calls": data["total_calls"],
                    "prompt_tokens": data["prompt_tokens"],
                    "completion_tokens": data["completion_tokens"],
                }
                if data.get("cache_read_tokens"):
                    entry["cache_read_tokens"] = data["cache_read_tokens"]
                if data.get("cache_creation_tokens"):
                    entry["cache_creation_tokens"] = data["cache_creation_tokens"]
                agents[key] = entry
                total_cost += cost
            summary["by_agent"] = agents
            # With a per-agent split the run total is the sum of its parts, so the
            # breakdown always reconciles with the row's usage map.
            summary["total_cost_usd"] = total_cost
        return summary


def usd_for(model: str | None, *, prompt_tokens: int, completion_tokens: int) -> float:
    """What these token counts cost at ``model``'s rate: the one formula the run total uses.

    A trace prices each model call with it, so the calls add up to the run's ``total_cost_usd``.
    No model means no price, as in :meth:`UsageTracker.summary`.
    """
    if not model:
        return 0.0
    # Local import keeps ``core.agentic`` import-light at module load.
    from mytutoros.logging.stats.llm_stats import get_pricing

    pricing = get_pricing(model)
    return (prompt_tokens / 1000.0) * pricing.get("input", 0.0) + (
        completion_tokens / 1000.0
    ) * pricing.get("output", 0.0)


def message_content_chars(message: dict[str, Any]) -> int:
    """Best-effort character count of one chat message, for usage estimates."""
    content = message.get("content")
    if isinstance(content, str):
        return len(content)
    if isinstance(content, list):
        total = 0
        for part in content:
            if isinstance(part, dict):
                total += len(str(part.get("text") or ""))
            elif isinstance(part, str):
                total += len(part)
        return total
    if content is None:
        return 0
    return len(str(content))


def record_streamed_usage(
    tracker: UsageTracker | None,
    usage_frame: Any,
    *,
    input_chars: int = 0,
    output_chars: int = 0,
    agent_key: str | None = None,
    model: str | None = None,
) -> None:
    """Record one completed stream's usage exactly once.

    Providers (esp. Gemini's OpenAI-compat API) may attach ``usage`` to more
    than one stream chunk — callers keep only the *latest* frame and hand it
    here after the stream ends, so ``total_calls``/tokens are never inflated
    N× for a single completion. When no frame arrived, falls back to the
    coarse char-based estimate (pass zero chars to skip the fallback).
    Accounting must never break a completed stream, so failures are
    swallowed and debug-logged.
    """
    if tracker is None:
        return
    try:
        if usage_frame is not None:
            tracker.add_from_response(usage_frame, agent_key=agent_key, model=model)
        elif input_chars or output_chars:
            tracker.add_estimated(
                input_chars=input_chars,
                output_chars=output_chars,
                agent_key=agent_key,
                model=model,
            )
    except Exception:
        logger.debug("stream usage recording failed", exc_info=True)
