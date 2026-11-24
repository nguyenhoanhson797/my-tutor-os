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
    )

    session = request.getfixturevalue("planner_db")[0]
    for model in (
        AgentModelSettings,
        AgentPolicySettings,
        AgentSettingsAudit,
        AgentModelPrice,
    ):
        model.__table__.create(session.connection(), checkfirst=True)

