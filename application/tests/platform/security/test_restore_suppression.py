from uuid import uuid4

import pytest

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import create_session, resolve_actor, signup
from mytutoros.platform.operations.ledger import DeletionLedger


@pytest.mark.integration
def test_external_ledger_suppresses_restored_active_user(pg_session, tmp_path):
    user, tenant = signup(pg_session, "restore@example.test", "a valid long password", "Restored")
    auth, token = create_session(pg_session, user, tenant)
    path = tmp_path / "ledger"
    path.write_text("")
    ledger = DeletionLedger(path)
    ledger.append(user.id)
    pg_session.info["deletion_ledger"] = ledger
    with pytest.raises(PlatformError) as suppressed:
        resolve_actor(pg_session, token)
    assert suppressed.value.code == "unauthenticated"
