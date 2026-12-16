"""User sub-agent documents (item 77 slice A): validation, projections, limits, drift.

Runs against the planner's real PostgreSQL schema. Proves saves validate through the
shared AGENT.md validator and write projections from the parse in the same transaction,
that 10 stored / 6 enabled is enforced by the service, that listing and compiling always
re-parse ``source_text`` (a hand-edited projection or stale ``source_sha`` is ignored),
and that parses are cached by the document hash.
"""

import hashlib

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import subagents_service, user_skills
from mytutoros.platform.agent.models import AgentSubagent, ProviderProfile
from mytutoros.platform.errors import PlatformError

SAFE = frozenset({"outline.read", "lesson.read", "lesson.search"})


def doc(
    name="fact-check", *, description="Checks numeric claims.", skills=(), tools=("lesson.read",)
):
    skills_yaml = "[" + ", ".join(skills) + "]"
    tools_yaml = "[" + ", ".join(tools) + "]"
    return (
        "---\n"
        f"name: {name}\n"
        f"description: {description}\n"
        f"tools: {tools_yaml}\n"
        f"skills: {skills_yaml}\n"
        "modes: [chat, teach]\n"
        "budget: {steps: 4, tokens: 1000}\n"
        "---\n\n"
        "Check every numeric claim against the lesson.\n"
    )


def _refusal(fn):
    with pytest.raises(PlatformError) as refused:
        fn()
    return refused


def test_create_stores_the_document_and_its_projection(planner_db):
    session, actor, *_ = planner_db
    text = doc()

    row = subagents_service.create_subagent(session, actor, text, safe_tools=SAFE)

    assert row.source_text == text
    assert row.source_sha == hashlib.sha256(text.encode("utf-8")).hexdigest()
    assert row.name == "fact-check"
    assert row.description == "Checks numeric claims."
    assert row.tools == ["lesson.read"]
    assert row.skills == []
    assert row.modes == ["chat", "teach"]
    assert row.budget == {"steps": 4, "tokens": 1000}
    assert row.enabled is True

    views = subagents_service.list_subagents(session, actor, safe_tools=SAFE)
    assert [view["name"] for view in views] == ["fact-check"]
    assert views[0]["valid"] is True and views[0]["source_sha"] == row.source_sha


def test_create_refuses_documents_the_validator_refuses(planner_db):
    session, actor, *_ = planner_db
    unknown_field = doc().replace("modes:", "owner: attacker/x\nmodes:")
    refused = _refusal(
        lambda: subagents_service.create_subagent(session, actor, unknown_field, safe_tools=SAFE)
    )
    assert refused.value.details["fields"] == {"source_text": "invalid_agent_file"}
    assert "owner" in refused.value.message

    unknown_tool = doc(tools=("propose.add_block",))
    refused = _refusal(
        lambda: subagents_service.create_subagent(session, actor, unknown_tool, safe_tools=SAFE)
    )
    assert "propose.add_block" in refused.value.message

    refused = _refusal(
        lambda: subagents_service.create_subagent(session, actor, "x" * 16001, safe_tools=SAFE)
    )
    assert refused.value.details["fields"] == {"source_text": "too_long"}
    assert session.scalars(select(AgentSubagent)).all() == []


def test_duplicate_name_and_foreign_provider_are_refused(planner_db):
    session, actor, outsider, *_ = planner_db
    subagents_service.create_subagent(session, actor, doc(), safe_tools=SAFE)
    refused = _refusal(
        lambda: subagents_service.create_subagent(session, actor, doc(), safe_tools=SAFE)
    )
    assert refused.value.details["fields"] == {"name": "name_taken"}

    foreign = ProviderProfile(tenant_id=outsider.tenant_id, user_id=outsider.user_id, name="Theirs")
    session.add(foreign)
    session.flush()
    refused = _refusal(
        lambda: subagents_service.create_subagent(
            session, actor, doc("other-one"), provider_id=foreign.id, safe_tools=SAFE
        )
    )
    assert refused.value.code == "not_found"


def test_stored_and_enabled_limits_are_enforced(planner_db):
    session, actor, *_ = planner_db
    for index in range(6):
        subagents_service.create_subagent(
            session, actor, doc(f"agent-{index:02d}"), safe_tools=SAFE
        )

    refused = _refusal(
        lambda: subagents_service.create_subagent(session, actor, doc("agent-06"), safe_tools=SAFE)
    )
    assert refused.value.details["fields"] == {"subagents": "too_many_enabled"}

    subagents_service.create_subagent(
        session, actor, doc("agent-06"), enabled=False, safe_tools=SAFE
    )
    refused = _refusal(
        lambda: subagents_service.update_subagent(
            session, actor, "agent-06", enabled=True, safe_tools=SAFE
        )
    )
    assert refused.value.details["fields"] == {"subagents": "too_many_enabled"}

    for index in range(7, 10):
        subagents_service.create_subagent(
            session, actor, doc(f"agent-{index:02d}"), enabled=False, safe_tools=SAFE
        )
    refused = _refusal(
        lambda: subagents_service.create_subagent(
            session, actor, doc("agent-10"), enabled=False, safe_tools=SAFE
        )
    )
    assert refused.value.details["fields"] == {"subagents": "too_many"}

    subagents_service.update_subagent(session, actor, "agent-00", enabled=False, safe_tools=SAFE)
    row = subagents_service.update_subagent(
        session, actor, "agent-06", enabled=True, safe_tools=SAFE
    )
    assert row.enabled is True


def test_skills_must_exist_in_the_users_library(planner_db):
    session, actor, *_ = planner_db
    text = doc(skills=("house-style",))
    refused = _refusal(
        lambda: subagents_service.create_subagent(session, actor, text, safe_tools=SAFE)
    )
    assert refused.value.details["fields"] == {"skills": "unknown_skill"}

    user_skills.create_skill(
        session, actor, name="house-style", description="Match the house voice.", body="Be plain."
    )
    row = subagents_service.create_subagent(session, actor, text, safe_tools=SAFE)
    assert row.skills == ["house-style"]


def test_update_revalidates_reprojects_and_can_rename(planner_db):
    session, actor, *_ = planner_db
    subagents_service.create_subagent(session, actor, doc(), safe_tools=SAFE)
    subagents_service.create_subagent(session, actor, doc("second-one"), safe_tools=SAFE)

    row = subagents_service.update_subagent(
        session,
        actor,
        "fact-check",
        source_text=doc("renamed-one", description="New job."),
        safe_tools=SAFE,
    )
    assert row.name == "renamed-one" and row.description == "New job."

    refused = _refusal(
        lambda: subagents_service.update_subagent(
            session, actor, "renamed-one", source_text=doc("second-one"), safe_tools=SAFE
        )
    )
    assert refused.value.details["fields"] == {"name": "name_taken"}


def test_a_hand_edited_projection_is_ignored_because_source_reparses(planner_db):
    session, actor, *_ = planner_db
    row = subagents_service.create_subagent(session, actor, doc(), safe_tools=SAFE)
    # Drift: projection columns and the stored hash edited behind the service's back.
    row.description = "Forged description."
    row.tools = ["propose.add_block"]
    row.source_sha = "f" * 64
    session.flush()

    views = subagents_service.list_subagents(session, actor, safe_tools=SAFE)
    assert views[0]["description"] == "Checks numeric claims."
    assert views[0]["tools"] == ["lesson.read"]

    definition = subagents_service.compiled_definition(row, safe_tools=SAFE)
    assert definition.description == "Checks numeric claims."


def test_parses_are_cached_by_source_sha(planner_db):
    session, actor, *_ = planner_db
    row = subagents_service.create_subagent(session, actor, doc(), safe_tools=SAFE)

    first = subagents_service.compiled_definition(row, safe_tools=SAFE)
    assert subagents_service.compiled_definition(row, safe_tools=SAFE) is first
    assert subagents_service.parse_document(row.source_text, safe_tools=SAFE) is first

    # New source text is a new hash: a new parse, never the stale cached definition.
    row.source_text = doc(description="Changed job.")
    row.source_sha = subagents_service.source_sha(row.source_text)
    session.flush()
    changed = subagents_service.compiled_definition(row, safe_tools=SAFE)
    assert changed is not first and changed.description == "Changed job."


def test_delete_isolation_and_not_found(planner_db):
    session, actor, outsider, *_ = planner_db
    subagents_service.create_subagent(session, actor, doc(), safe_tools=SAFE)
    subagents_service.create_subagent(session, outsider, doc("theirs-one"), safe_tools=SAFE)

    refused = _refusal(lambda: subagents_service.get_subagent(session, actor, "theirs-one"))
    assert refused.value.code == "not_found"
    assert subagents_service.list_subagents(session, outsider, safe_tools=SAFE)[0]["name"] == (
        "theirs-one"
    )

    subagents_service.delete_subagent(session, actor, "fact-check")
    assert session.scalars(select(AgentSubagent)).all()[0].name == "theirs-one"
    refused = _refusal(lambda: subagents_service.delete_subagent(session, actor, "fact-check"))
    assert refused.value.code == "not_found"
