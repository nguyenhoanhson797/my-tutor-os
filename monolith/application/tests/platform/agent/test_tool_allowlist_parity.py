"""Every tool a task type is allowed to use must actually be built for that task type.

The defect this exists for: ``PLATFORM_TOOL_ALLOWLIST`` grants ``quiz.present`` and
``quiz.grade`` in chat, both tool classes exist, and ``build_agent_tools`` looks them up in a
factory map and silently ``continue``s on a miss. The model is told it may present a quiz and is
never given the tool; nothing fails, nothing logs. A grant with no factory is a red build here.

The "built somewhere else" set is read from the code (``BUILD_TOOL_NAMES``), not typed in: the
course-build tools belong to the lesson agents, not to ``build_agent_tools``.
"""

import importlib.util
from pathlib import Path

import pytest

from mytutoros.platform.agent.events import EVENT_TYPES
from mytutoros.platform.agent.loop import PLATFORM_TOOL_ALLOWLIST, reachable_tools
from mytutoros.platform.agent.tools.a2ui_tools import A2UI_TOOL_NAMES
from mytutoros.platform.agent.tools.builder import build_agent_tools
from mytutoros.platform.agent.tools.course_build_tools import BUILD_TOOL_NAMES

APPLICATION = Path(__file__).resolve().parents[3]


def _migration(name: str):
    """Load a migration module by file: its name starts with a digit, so it is not importable."""
    path = APPLICATION / "platform_migrations" / "versions" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(f"migration_{name}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_every_granted_tool_is_built_for_its_task_type():
    # ``ui.render`` is granted in chat but mounted only while PLATFORM_AGENT_A2UI_ENABLED is
    # true; test_a2ui_surface.py proves the tool builds when the flag is on.
    missing = []
    for task_type in sorted(PLATFORM_TOOL_ALLOWLIST):
        allowed = reachable_tools(task_type)
        built = {tool.name for tool in build_agent_tools(task_type, context={})}
        for name in sorted(allowed - built - BUILD_TOOL_NAMES - A2UI_TOOL_NAMES):
            missing.append(f"{name} (granted for {task_type})")
    assert not missing, "granted but never built: " + ", ".join(missing)


@pytest.mark.parametrize("task_type", ["learner_chat", "home_chat"])
def test_chat_modes_receive_the_quiz_card_tools(task_type):
    built = {tool.name for tool in build_agent_tools(task_type, context={})}
    assert "quiz.present" in built, f"{task_type} must be able to present a quiz card"
    assert "quiz.grade" in built, f"{task_type} must be able to grade the answers it sent back"


def test_quiz_event_types_come_from_the_migration_not_a_second_list():
    migration = _migration("0031_agent_quiz")
    declared = set(migration.NEW_TYPES)
    assert declared == {"quiz", "quiz_result"}, "sanity: 0031 introduces exactly these two"
    missing = sorted(declared - set(EVENT_TYPES))
    assert not missing, f"the app refuses event types the database allows: {missing}"


def test_the_database_check_allows_what_the_app_accepts():
    # The newest migration that rewrites the type CHECK is the database's source of truth; the
    # app must not accept a type it refuses, nor refuse one it allows.
    from mytutoros.platform.agent.events import INTERNAL_EVENT_TYPES

    latest = _migration("0033_agent_run_events")
    allowed_by_db = set(latest.PREVIOUS_TYPES) | set(latest.NEW_TYPES)
    assert set(EVENT_TYPES) == allowed_by_db, (
        "EVENT_TYPES and the migration chain disagree: "
        f"app-only={sorted(set(EVENT_TYPES) - allowed_by_db)} "
        f"db-only={sorted(allowed_by_db - set(EVENT_TYPES))}"
    )
    assert INTERNAL_EVENT_TYPES <= set(EVENT_TYPES)
