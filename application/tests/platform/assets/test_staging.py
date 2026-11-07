from datetime import timedelta
import json

import pytest
from sqlalchemy import select

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.assets.service import upload_asset
from mytutoros.platform.identity.models import utcnow
from mytutoros.platform.identity.service import create_session, resolve_actor, signup
from mytutoros.platform.operations.ledger import DeletionLedger
from mytutoros.platform.operations.staging import StagedObjects

pytestmark = pytest.mark.integration


def test_failed_upload_retains_explicit_subject_key_for_sweep(pg_session, tmp_path):
    user, tenant = signup(pg_session, "staging@example.test", "a valid long password", "Staging")
    auth, token = create_session(pg_session, user, tenant)
    actor = resolve_actor(pg_session, token)
    path = tmp_path / "staging"
    path.write_text("")
    staged = StagedObjects(path)
    pg_session.info["platform_staged_objects"] = staged

    class FailedStorage:
        def put(self, key, data, mime):
            self.key = key
            raise ConnectionError("simulated failed write")

        def delete(self, key):
            self.deleted = key

    storage = FailedStorage()
    with pytest.raises(ConnectionError):
        upload_asset(pg_session, actor, "test.txt", "text/plain", b"test", storage, 100)
    records = [json.loads(line) for line in path.read_text().splitlines()]
    assert records[0]["subject_id"] == str(user.id)
    assert records[0]["key"] == storage.key
    assert pg_session.scalar(select(Asset.id)) is None
    ledger_path = tmp_path / "ledger"
    ledger_path.write_text("")
    assert (
        staged.cleanup(storage, DeletionLedger(ledger_path), [], now=utcnow() + timedelta(days=2))
        == 1
    )
    assert storage.deleted == storage.key
