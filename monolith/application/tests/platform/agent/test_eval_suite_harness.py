"""The v2 suite's harness pieces that do not need a database or a model."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

import pytest

from mytutoros.platform.agent.evals.suite.cost_guard import (
    CaseDeadlineExceeded,
    CostCapExceeded,
    CostMeter,
    instrument_client,
)
from mytutoros.platform.agent.evals.suite.harness import course_outline
from mytutoros.platform.agent.evals.suite.live import _normalize_proposal
from mytutoros.platform.agent.evals.suite.scorers import _proposal_facts


class _Completions:
    async def create(self, **kwargs):
        return SimpleNamespace(
            usage=SimpleNamespace(
                prompt_tokens=1000,
                completion_tokens=100,
                prompt_tokens_details=None,
            )
        )


class _Client:
    def __init__(self) -> None:
        self.chat = SimpleNamespace(completions=_Completions())


def _meter(**overrides) -> CostMeter:
    values = {"cap_usd": 1.0, "price_in_per_mtok": 0.00097, "price_out_per_mtok": 0.0039}
    values.update(overrides)
    return CostMeter(**values)


def test_the_world_has_three_lessons_and_content_a_quiz_can_use():
    outline = course_outline("Cell biology")
    lessons = [lesson for module in outline["modules"] for lesson in module["lessons"]]
    assert [lesson["title"] for lesson in lessons] == ["Core idea", "Check it", "Practice"]
    body = lessons[0]["blocks"][0]["data"]["markdown"]
    assert "Cell biology" in body
    assert len(body) > 120


def test_a_create_course_proposal_exposes_its_course_outline_to_the_scorer():
    proposal = {
        "kind": "create_course",
        "ops": [{"op": "create_course", "course": {"modules": []}}],
        "course": {
            "modules": [{"lessons": [{"title": "One"}, {"title": "Two"}, {"title": "Three"}]}]
        },
    }
    normalized = _normalize_proposal(proposal)
    modules = normalized["content"]["modules"]
    assert sum(len(module["lessons"]) for module in modules) == 3
    assert normalized["kind"] == "create_course"


def test_the_guard_prices_each_call_and_blocks_before_the_next_one():
    meter = _meter(cap_usd=0.01)
    client = instrument_client(_Client(), meter)
    asyncio.run(
        client.chat.completions.create(
            model="m", messages=[{"role": "user", "content": "hello"}], max_tokens=100
        )
    )
    assert meter.tokens == 1100
    assert 0 < meter.spent_usd < 0.01

    meter.cap_usd = 0.0
    with pytest.raises(CostCapExceeded):
        asyncio.run(
            client.chat.completions.create(
                model="m", messages=[{"role": "user", "content": "hello"}], max_tokens=100
            )
        )
    assert "cost cap" in (meter.trip_reason or "")


def test_the_guard_stops_at_its_case_deadline_and_writes_its_ledger(tmp_path):
    ledger = tmp_path / "spend.json"
    meter = _meter(ledger_path=ledger)
    meter.deadline = 0.0
    with pytest.raises(CaseDeadlineExceeded):
        meter.check_before({"messages": [], "max_tokens": 1})

    meter.deadline = None
    meter.record(
        SimpleNamespace(prompt_tokens=100, completion_tokens=10, prompt_tokens_details=None)
    )
    payload = json.loads(ledger.read_text(encoding="utf-8"))
    assert payload["tokens"] == 110
    assert payload["spent_usd"] == meter.spent_usd


def test_an_edit_proposal_counts_only_the_lessons_its_ops_add():
    draft = {"modules": [{"lessons": [{"title": "One"}, {"title": "Two"}, {"title": "Three"}]}]}
    proposal = {
        "kind": "",
        "content": draft,
        "ops": [{"op": "add_lesson", "lesson": {"title": "Mitochondria"}}],
    }
    kinds, lessons, blocks = _proposal_facts((proposal,))
    assert "add_lesson" in kinds
    assert lessons == 1, "the echoed draft is not part of the change"
    assert blocks == ()


def test_a_create_course_proposal_counts_the_lessons_it_outlines():
    proposal = {
        "kind": "create_course",
        "content": {
            "modules": [{"lessons": [{"title": "One"}, {"title": "Two"}, {"title": "Three"}]}]
        },
        "ops": [],
    }
    _, lessons, _ = _proposal_facts((proposal,))
    assert lessons == 3
