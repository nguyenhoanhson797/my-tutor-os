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
