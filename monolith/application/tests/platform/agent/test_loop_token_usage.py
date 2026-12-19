"""Each model step reports its tokens, cached reads included, and the run's summary keeps them.

The provider usage frame is the only source: a step with no usage reports nothing (the loop's
character estimate stands), and a malformed frame is ignored rather than failing the turn. One
``debug`` line per step carries the four counters and the running total, so a cached prefix shows
up as ``cached_read_tokens`` on the steps that re-sent it.

The closing turn is built here rather than reusing the package's shared ``FINAL_TURN``: that
chunk is a shared object other suites attach usage frames to, and these cases assert on exactly
which frames the run saw.
"""

from __future__ import annotations

import asyncio
import logging
from types import SimpleNamespace

import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.runtime.agentic.usage import UsageTracker

from ._scripted import ScriptedClient, text, tool_turn
from .test_loop_scripted import TASK, RecordingTool, _stub_identity_and_course

USAGE_LOGGER = "mytutoros.runtime.agentic.usage"


def _run(client, budget=None):
    return asyncio.run(
        agent_loop.run_platform_agent(
            TASK,
            [RecordingTool("lesson.read")],
            budget or agent_loop.Budget(),
            session=object(),
            client=client,
        )
    )


def _cache_usage(
    *, prompt: int, completion: int, cached: int, created: int | None = None
) -> SimpleNamespace:
    details = SimpleNamespace(cached_tokens=cached)
    values = {
        "prompt_tokens": prompt,
        "completion_tokens": completion,
        "total_tokens": prompt + completion,
        "prompt_tokens_details": details,
    }
    if created is not None:
        values["cache_creation_input_tokens"] = created
    return SimpleNamespace(**values)


def _final_with(usage=None) -> list[SimpleNamespace]:
    """A fresh FINISH turn, optionally carrying a provider usage frame."""
    turn = [text("``FINISH``\ndone")]
    if usage is not None:
        turn[-1].usage = usage
    return turn


def _step_lines(caplog) -> list[str]:
    return [record.getMessage() for record in caplog.records if record.name == USAGE_LOGGER]


def test_a_step_reports_cached_reads_and_the_run_summary_keeps_them(monkeypatch, caplog):
    _stub_identity_and_course(monkeypatch)
    first = tool_turn("lesson.read", {"lesson_id": "l1"}, "c1")
    first[-1].usage = _cache_usage(prompt=1200, completion=40, cached=900, created=100)
    client = ScriptedClient(
        [first, _final_with(_cache_usage(prompt=1300, completion=20, cached=1200))]
    )

    with caplog.at_level(logging.DEBUG, logger=USAGE_LOGGER):
        outcome = _run(client)

    assert outcome.status == "ok"
    assert outcome.usage["prompt_tokens"] == 2500
    assert outcome.usage["completion_tokens"] == 60
    assert outcome.usage["total_tokens"] == 2560
    assert outcome.usage["cache_read_tokens"] == 2100
    assert outcome.usage["cache_creation_tokens"] == 100
    lines = _step_lines(caplog)
    assert len(lines) == 2, "one line per step that carried a usage frame"
    assert "prompt_tokens=1200" in lines[0]
    assert "completion_tokens=40" in lines[0]
    assert "cached_read_tokens=900" in lines[0]
    assert "cache_creation_tokens=100" in lines[0]
    assert "run_total_tokens=1240" in lines[0]
    # The second step re-sent a prefix the provider had already cached.
    assert "cached_read_tokens=1200" in lines[1]
    assert "run_total_tokens=2560" in lines[1]


def test_a_step_without_usage_reports_no_cached_counts_and_logs_nothing(monkeypatch, caplog):
    _stub_identity_and_course(monkeypatch)
    client = ScriptedClient([tool_turn("lesson.read", {"lesson_id": "l1"}, "c1"), _final_with()])

    with caplog.at_level(logging.DEBUG, logger=USAGE_LOGGER):
        outcome = _run(client)

    assert outcome.status == "ok"
    # No frame: the shared character estimate still counts the calls, and no cache figure is
    # invented for them.
    assert outcome.usage["total_calls"] == 2
    assert outcome.usage["total_tokens"] > 0
    assert "cache_read_tokens" not in outcome.usage
    assert "cache_creation_tokens" not in outcome.usage
    assert _step_lines(caplog) == []


def test_a_malformed_usage_frame_is_ignored_without_failing_the_step(monkeypatch, caplog):
    _stub_identity_and_course(monkeypatch)
    first = tool_turn("lesson.read", {"lesson_id": "l1"}, "c1")
    first[-1].usage = SimpleNamespace(
        prompt_tokens="not-a-number",
        completion_tokens=[1, 2],
        total_tokens=None,
        prompt_tokens_details="nonsense",
        cache_read_input_tokens=["x"],
    )
    client = ScriptedClient([first, _final_with()])

    with caplog.at_level(logging.DEBUG, logger=USAGE_LOGGER):
        outcome = _run(client)

    assert outcome.status == "ok", "accounting never fails a run"
    # The broken frame parsed to nothing, so it is skipped rather than counted as zero; the
    # closing step with no frame still falls back to the estimate.
    assert outcome.usage["total_calls"] == 1
    assert "cache_read_tokens" not in outcome.usage
    assert "cache_creation_tokens" not in outcome.usage
    assert _step_lines(caplog) == []


def test_a_dictionary_frame_with_numeric_strings_is_read_once(monkeypatch, caplog):
    _stub_identity_and_course(monkeypatch)
    first = tool_turn("lesson.read", {"lesson_id": "l1"}, "c1")
    first[-1].usage = {
        "prompt_tokens": "500",
        "completion_tokens": "50",
        "total_tokens": "550",
        "prompt_tokens_details": {"cached_tokens": "400"},
    }
    client = ScriptedClient([first, _final_with()])

    with caplog.at_level(logging.DEBUG, logger=USAGE_LOGGER):
        outcome = _run(client)

    assert outcome.usage["prompt_tokens"] > 500, "the closing step's estimate adds to the frame"
    assert outcome.usage["cache_read_tokens"] == 400
    assert len(_step_lines(caplog)) == 1


def test_cached_reads_count_as_prompt_tokens_for_the_run_budget(monkeypatch):
    _stub_identity_and_course(monkeypatch)
    first = tool_turn("lesson.read", {"lesson_id": "l1"}, "c1")
    first[-1].usage = _cache_usage(prompt=70000, completion=0, cached=69000)
    client = ScriptedClient([first, _final_with()])

    outcome = _run(client, agent_loop.Budget(tokens=60000))

    # A cache hit is cheaper, not free: the prompt still lands in the run's total, so the
    # existing budget refusal stops the run before the next model call.
    assert outcome.status == "error"
    assert outcome.code == "budget_exhausted"
    assert len(client.requests) == 1
    assert outcome.usage["cache_read_tokens"] == 69000


def test_the_step_line_names_the_cached_share_of_the_prompt():
    tracker = UsageTracker(model="claude-sonnet-5-5")
    tracker.add_from_response(_cache_usage(prompt=2000, completion=100, cached=1500, created=200))

    summary = tracker.summary()

    assert summary["prompt_tokens"] == 2000
    assert summary["cache_read_tokens"] == 1500
    assert summary["cache_creation_tokens"] == 200


def test_a_retried_attempt_keeps_the_cache_counters_it_reported():
    from mytutoros.platform.agent.tasks import _merge_usage

    prior = {"total_tokens": 900, "total_cost_usd": 0.001, "cache_read_tokens": 700}
    current = {"total_tokens": 300, "total_cost_usd": 0.0004, "total_calls": 1}

    merged = _merge_usage(prior, current)

    assert merged["total_tokens"] == 1200
    assert merged["total_cost_usd"] == pytest.approx(0.0014)
    # Only the earlier attempt reported cached reads; the row must still carry them.
    assert merged["cache_read_tokens"] == 700
    assert merged["total_calls"] == 1
