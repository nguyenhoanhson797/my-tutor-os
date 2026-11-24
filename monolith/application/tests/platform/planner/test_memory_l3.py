"""L3 memory: four categories, the user/noticed source, the noticed write path and the prompt read."""

from uuid import UUID, uuid4

from pydantic import ValidationError
import pytest
from sqlalchemy import func, select

from mytutoros.platform.agent.adapters import AgentContextAdapter
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.memory import service as memory
from mytutoros.platform.memory.guards import has_banned
from mytutoros.platform.memory.models import CATEGORIES, MemoryFact
from mytutoros.platform.planner.schemas import MemoryInput


def _evidence(count=1):
    return [{"kind": "attempt", "id": str(uuid4())} for _ in range(count)]


def _noticed(session, actor, text="Prefers runnable examples", **overrides):
    values = {
        "category": "preferences",
        "text": text,
        "evidence": _evidence(),
        "confidence": 0.8,
    }
    values.update(overrides)
    return memory.record_noticed(session, actor, **values)


def _stated(session, actor, text="I am a beginner", category="profile"):
    return memory.create_memory(
        session, actor, {"text": text, "category": category, "user_confirmed": True}
    )


def _count(session):
    return session.scalar(select(func.count()).select_from(MemoryFact))


def test_the_four_categories_are_the_l3_categories():
    assert CATEGORIES == ("profile", "preferences", "scope", "recent")


def test_memory_input_accepts_the_four_categories_and_rejects_legacy_ones():
    for category in CATEGORIES:
        data = MemoryInput(text="x", category=category, user_confirmed=True)
        assert data.category == category
    for legacy in ("preference", "user_fact", "temporary"):
        with pytest.raises(ValidationError):
            MemoryInput(text="x", category=legacy, user_confirmed=True)
    assert MemoryInput(text="x", user_confirmed=True).category == "preferences"


def test_create_memory_stores_a_you_said_fact(planner_db):
    session, actor, *_ = planner_db
    row = _stated(session, actor)
    assert row["source"] == "user"
    assert row["user_confirmed"] is True
    assert row["provenance"]["source"] == "user"


def test_record_noticed_stores_an_unconfirmed_noticed_fact_with_evidence(planner_db):
    session, actor, *_ = planner_db
    evidence = _evidence(2)
    row = _noticed(session, actor, evidence=evidence, confidence=0.6)
    assert row["source"] == "noticed"
    assert row["user_confirmed"] is False
    assert row["confidence"] == 0.6
    assert row["provenance"]["evidence"] == evidence
    assert row["provenance"]["rule_version"] == "consolidator-v1"
    stored = session.get(MemoryFact, UUID(row["id"]))
    assert stored.user_id == actor.user_id and stored.tenant_id == actor.tenant_id


def test_record_noticed_does_nothing_when_personalization_is_off(planner_db):
    session, actor, *_ = planner_db
    memory.preferences(session, actor, False)
    assert _noticed(session, actor) is None
    assert _count(session) == 0


def test_record_noticed_skips_a_duplicate_of_any_fact(planner_db):
    session, actor, *_ = planner_db
    _stated(session, actor, "I prefer worked examples", "preferences")
    assert _noticed(session, actor, "  i PREFER   worked examples ") is None
    first = _noticed(session, actor, "Misses decorator questions", category="recent")
    assert first is not None
    assert _noticed(session, actor, "misses decorator questions", category="recent") is None
    assert _count(session) == 2


def test_record_noticed_rejects_banned_phrases(planner_db):
    session, actor, *_ = planner_db
    assert _noticed(session, actor, "Is truly passionate about decorators") is None
    assert _noticed(session, actor, 'Wrote "always" in their note') is not None
    assert _count(session) == 1


@pytest.mark.parametrize(
    "overrides",
    [
        {"category": "preference"},
        {"text": ""},
        {"text": "x" * 2001},
        {"evidence": []},
        {"evidence": _evidence(11)},
        {"evidence": [{"kind": "attempt", "id": "not-a-uuid"}]},
        {"evidence": [{"kind": "rumor", "id": str(uuid4())}]},
        {"confidence": 0},
        {"confidence": 1.5},
    ],
)
def test_record_noticed_rejects_bad_input(planner_db, overrides):
    session, actor, *_ = planner_db
    with pytest.raises(PlatformError) as error:
        _noticed(session, actor, **overrides)
    assert error.value.code == "validation_error"
    assert _count(session) == 0


def test_record_noticed_stops_at_the_cap(planner_db):
    session, actor, *_ = planner_db
    _stated(session, actor, "I am a beginner")
    for index in range(memory.MAX_NOTICED):
        assert _noticed(session, actor, f"Noticed fact {index}") is not None
    assert _noticed(session, actor, "One more noticed fact") is None
    assert _stated(session, actor, "A user fact is never capped")["source"] == "user"


def test_conflict_fact_references_the_user_fact_and_leaves_it_unchanged(planner_db):
    session, actor, outsider, *_ = planner_db
    user_fact = _stated(session, actor, "I am a beginner")
    conflict = _noticed(
        session,
        actor,
        "You said beginner, but your quiz results look intermediate",
        category="profile",
        conflicts_with=UUID(user_fact["id"]),
    )
    assert conflict["provenance"]["conflicts_with"] == user_fact["id"]
    unchanged = session.get(MemoryFact, UUID(user_fact["id"]))
    assert (unchanged.text, unchanged.source, unchanged.revision) == ("I am a beginner", "user", 1)
    foreign = _stated(session, outsider, "Someone else's fact")
    with pytest.raises(PlatformError) as error:
        _noticed(session, actor, "Another", conflicts_with=UUID(foreign["id"]))
    assert error.value.code == "not_found"


def test_correct_memory_turns_a_noticed_fact_into_you_said(planner_db):
    session, actor, *_ = planner_db
    row = _noticed(session, actor)
    corrected = memory.correct_memory(
        session,
        actor,
        UUID(row["id"]),
        row["revision"],
        {"text": "Prefers runnable examples", "category": "preferences", "user_confirmed": True},
    )
    assert corrected["source"] == "user"
    assert corrected["user_confirmed"] is True
    assert corrected["revision"] == row["revision"] + 1


def test_remember_stated_saves_a_you_said_fact_with_task_provenance(planner_db):
    session, actor, *_ = planner_db
    task_id = uuid4()
    row = memory.remember_stated(
        session, actor, category="preferences", text="I like worked examples", task_id=task_id
    )
    assert row["source"] == "user" and row["user_confirmed"] is True
    assert row["provenance"]["task_id"] == str(task_id)
    assert (
        memory.remember_stated(
            session, actor, category="preferences", text="i like  worked examples", task_id=task_id
        )
        is None
    )
    memory.preferences(session, actor, False)
    assert (
        memory.remember_stated(
            session, actor, category="profile", text="I write TypeScript", task_id=task_id
        )
        is None
    )
    assert _count(session) == 1


def test_prompt_facts_returns_user_and_noticed_facts_only_when_on(planner_db):
    session, actor, outsider, *_ = planner_db
    _stated(session, actor, "I write TypeScript daily")
    _noticed(session, actor)
    _stated(session, outsider, "Someone else's fact")
    facts = memory.prompt_facts(session, actor)
    assert {(item["text"], item["source"]) for item in facts} == {
        ("I write TypeScript daily", "user"),
        ("Prefers runnable examples", "noticed"),
    }
    assert set(facts[0]) == {"text", "category", "source"}
    assert len(memory.prompt_facts(session, actor, limit=1)) == 1
    memory.preferences(session, actor, False)
    assert memory.prompt_facts(session, actor) == []


def test_tutor_context_uses_recalled_facts(planner_db):
    session, actor, _, enrollment, lesson, *_ = planner_db
    _noticed(session, actor)
    inputs = {
        "prompt": "Explain this with runnable examples",
        "enrollment_id": str(enrollment),
        "lesson_id": str(lesson),
    }
    context, _ = AgentContextAdapter().build(session, actor, "tutor", inputs)
    assert [(x["text"], x["source"]) for x in context["memory"]] == [
        ("Prefers runnable examples", "noticed")
    ]
    # A turn that has nothing to do with the fact recalls nothing.
    unrelated = {**inputs, "prompt": "Explain this"}
    context, _ = AgentContextAdapter().build(session, actor, "tutor", unrelated)
    assert context["memory"] == []
    memory.preferences(session, actor, False)
    context, _ = AgentContextAdapter().build(session, actor, "tutor", inputs)
    assert context["memory"] == []


def test_export_items_carry_the_source(planner_db):
    session, actor, *_ = planner_db
    _stated(session, actor)
    _noticed(session, actor)
    items = memory.export_memory(session, actor)["items"]
    assert sorted(item["source"] for item in items) == ["noticed", "user"]


def test_has_banned_ignores_quoted_phrases():
    assert has_banned("They are truly gifted")
    assert not has_banned('They called it "truly" useful')
    assert not has_banned("They prefer worked examples")
