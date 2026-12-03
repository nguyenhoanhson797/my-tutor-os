import importlib.util
import os

import pytest

from mytutoros.platform.operations.ledger import DeletionLedger
from tests.platform.planner.conftest import (
    planner_db,  # noqa: F401  (registers fixture for this package)
)


@pytest.fixture(autouse=True)
def agent_ledger(request, tmp_path):
    if "planner_db" in request.fixturenames:
        session = request.getfixturevalue("planner_db")[0]
        path = tmp_path / "ledger.jsonl"
        path.write_text("", encoding="utf-8")
        session.info["deletion_ledger"] = DeletionLedger(path)


@pytest.fixture(autouse=True)
def agent_settings_tables(request):
    """The migrations that add BYOK tables are not in the small planner schema.

    ``start_task`` now reads the winning key layer, so a plan-and-agent test needs those tables to
    exist even when it stores no key. ``checkfirst`` keeps it idempotent across a reused schema.
    """
    if "planner_db" not in request.fixturenames:
        return
    from mytutoros.platform.agent.models import (
        AgentModelPrice,
        AgentModelSettings,
        AgentPolicySettings,
        AgentSettingsAudit,
        AgentWorkspaceSkill,
        ProviderProfile,
    )

    session = request.getfixturevalue("planner_db")[0]
    # The settings row's tutor choice references the profile table, so it is created first.
    for model in (
        ProviderProfile,
        AgentModelSettings,
        AgentPolicySettings,
        AgentSettingsAudit,
        AgentModelPrice,
        AgentWorkspaceSkill,
    ):
        model.__table__.create(session.connection(), checkfirst=True)


def pytest_collection_modifyitems(config, items):
    """Skip a test that needs an optional engine package this environment does not have.

    ``langgraph`` and ``deepagents`` are pinned in ``requirements/platform.txt`` (and the lock), so
    the image and the CI lane always install them. A developer venv that predates them would
    otherwise fail with ``ModuleNotFoundError`` for a reason that is not a bug. Under CI the skip
    is off, so a lane that lost the package fails loudly instead of quietly running nothing.
    """
    if os.environ.get("CI"):
        return
    for item in items:
        for mark in item.iter_markers("requires_package"):
            name = mark.args[0]
            if importlib.util.find_spec(name) is None:
                item.add_marker(
                    pytest.mark.skip(
                        reason=f"optional package {name!r} is not installed "
                        "(pinned in requirements/platform.txt; CI installs it and does not skip)"
                    )
                )
