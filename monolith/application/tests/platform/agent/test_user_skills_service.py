"""Per-user skill cards (item 77 slice A): limits, reserved names, isolation.

Runs against the planner's real PostgreSQL schema. Proves the 20-per-user cap, that a
name may not shadow a built-in mode card, case-insensitive name uniqueness, the field
caps from the memo table, and that one user's cards are invisible to another.
"""

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import user_skills
from mytutoros.platform.agent.models import AgentSkill
from mytutoros.platform.errors import PlatformError


def _refusal(fn):
    with pytest.raises(PlatformError) as refused:
        fn()
    return refused


def test_create_list_update_delete_roundtrip(planner_db):
    session, actor, *_ = planner_db
    row = user_skills.create_skill(
        session, actor, name="house-style", description="Match the house voice.", body="Be plain."
    )
    assert row.enabled is True

    views = user_skills.list_skills(session, actor)
    assert [(view["name"], view["body"]) for view in views] == [("house-style", "Be plain.")]

    updated = user_skills.update_skill(session, actor, row.id, description="Plain. Always.")
    assert updated.description == "Plain. Always." and updated.body == "Be plain."
    toggled = user_skills.update_skill(session, actor, row.id, enabled=False)
    assert toggled.enabled is False

    user_skills.delete_skill(session, actor, row.id)
    assert user_skills.list_skills(session, actor) == []
    assert _refusal(lambda: user_skills.delete_skill(session, actor, row.id)).value.code == (
        "not_found"
    )


@pytest.mark.parametrize("reserved", ["grounded-answer", "hint-ladder", "mark-the-step"])
def test_builtin_mode_card_names_cannot_be_shadowed(planner_db, reserved):
    session, actor, *_ = planner_db
    refused = _refusal(
        lambda: user_skills.create_skill(
            session, actor, name=reserved, description="Shadow.", body="Body."
        )
    )
    assert refused.value.details["fields"] == {"name": "reserved"}


@pytest.mark.parametrize(
    "name,code",
    [
        ("", "required"),
        ("House-Style", "invalid"),
        ("a", "invalid"),
        ("-bad", "invalid"),
        ("a_b", "invalid"),
        ("a" * 41, "too_long"),
        ("9lives", "invalid"),
    ],
)
def test_invalid_names_are_refused(planner_db, name, code):
    session, actor, *_ = planner_db
    refused = _refusal(
        lambda: user_skills.create_skill(
            session, actor, name=name, description="Desc.", body="Body."
        )
    )
    assert refused.value.details["fields"] == {"name": code}


def test_field_caps_and_required_text(planner_db):
    session, actor, *_ = planner_db
    refused = _refusal(
        lambda: user_skills.create_skill(
            session, actor, name="ok-name", description="d" * 121, body="B"
        )
    )
    assert refused.value.details["fields"] == {"description": "too_long"}
    refused = _refusal(
        lambda: user_skills.create_skill(
            session, actor, name="ok-name", description="D", body="b" * 4001
        )
    )
    assert refused.value.details["fields"] == {"body": "too_long"}
    refused = _refusal(
        lambda: user_skills.create_skill(session, actor, name="ok-name", description="D", body="  ")
    )
    assert refused.value.details["fields"] == {"body": "required"}

    row = user_skills.create_skill(
        session, actor, name="ok-name", description="  spaced   out  ", body="Body."
    )
    assert row.description == "spaced out"


def test_duplicate_name_is_refused(planner_db):
    session, actor, *_ = planner_db
    user_skills.create_skill(session, actor, name="house-style", description="D", body="B")
    refused = _refusal(
        lambda: user_skills.create_skill(
            session, actor, name="house-style", description="D2", body="B2"
        )
    )
    assert refused.value.details["fields"] == {"name": "name_taken"}


def test_twenty_skills_per_user_is_the_cap(planner_db):
    session, actor, *_ = planner_db
    for index in range(20):
        user_skills.create_skill(
            session, actor, name=f"skill-{index:02d}", description="D", body="B"
        )
    refused = _refusal(
        lambda: user_skills.create_skill(session, actor, name="skill-20", description="D", body="B")
    )
    assert refused.value.details["fields"] == {"skills": "too_many"}
    assert len(session.scalars(select(AgentSkill)).all()) == 20


def test_another_users_skills_are_invisible_and_untouchable(planner_db):
    session, actor, outsider, *_ = planner_db
    mine = user_skills.create_skill(session, actor, name="mine-one", description="D", body="B")
    theirs = user_skills.create_skill(session, outsider, name="mine-one", description="D", body="B")

    assert [view["id"] for view in user_skills.list_skills(session, actor)] == [str(mine.id)]
    assert (
        _refusal(
            lambda: user_skills.update_skill(session, actor, theirs.id, body="Takeover.")
        ).value.code
        == "not_found"
    )
    assert _refusal(lambda: user_skills.delete_skill(session, actor, theirs.id)).value.code == (
        "not_found"
    )
    assert user_skills.skill_names(session, outsider) == {"mine-one"}
