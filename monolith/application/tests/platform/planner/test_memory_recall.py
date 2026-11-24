"""Memory recall: only the facts relevant to this turn enter the prompt, bounded and per-user."""

from uuid import UUID

from mytutoros.platform.memory import service as memory


def _stated(session, actor, text, category="profile"):
    return memory.create_memory(
        session, actor, {"text": text, "category": category, "user_confirmed": True}
    )


def test_recall_returns_only_the_matching_facts(planner_db):
    session, actor, *_ = planner_db
    _stated(session, actor, "I write TypeScript every day")
    _stated(session, actor, "My exam is in June")

    facts = memory.recall_facts(session, actor, "typescript")

    assert [fact["text"] for fact in facts] == ["I write TypeScript every day"]


def test_recall_is_empty_when_nothing_matches(planner_db):
    session, actor, *_ = planner_db
    _stated(session, actor, "I write TypeScript every day")

    assert memory.recall_facts(session, actor, "photosynthesis") == []


def test_recall_never_returns_another_users_facts(planner_db):
    session, actor, outsider, *_ = planner_db
    _stated(session, outsider, "I write TypeScript every day")

    assert memory.recall_facts(session, actor, "typescript") == []


def test_recall_respects_the_personalization_switch(planner_db):
    session, actor, *_ = planner_db
    _stated(session, actor, "I write TypeScript every day")
    memory.preferences(session, actor, False)

    assert memory.recall_facts(session, actor, "typescript") == []


def test_recall_is_bounded_in_count_and_characters(planner_db):
    session, actor, *_ = planner_db
    for index in range(12):
        _stated(session, actor, f"algebra fact number {index} " + "detail " * 20)

    facts = memory.recall_facts(session, actor, "algebra")

    assert 0 < len(facts) <= memory.RECALL_LIMIT
    assert sum(len(fact["text"]) for fact in facts) <= memory.RECALL_CHARS


def test_forget_removes_the_fact_from_recall_and_the_prompt(planner_db):
    session, actor, *_ = planner_db
    row = _stated(session, actor, "I write TypeScript every day")

    memory.delete_memory(session, actor, UUID(str(row["id"])))

    assert memory.recall_facts(session, actor, "typescript") == []
    assert memory.prompt_facts(session, actor) == []
