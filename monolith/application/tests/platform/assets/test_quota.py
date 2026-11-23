"""Per-account upload quota.

A verified account may hold a bounded number of bytes, and a request that would exceed it
is refused before the object reaches storage. Personal tenants are scoped per user;
organization tenants are scoped to the workspace, matching `list_assets`.
"""

import io

from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.assets.service import (
    remaining_bytes,
    stored_bytes,
    upload_asset,
)
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import create_session, resolve_actor, signup
from mytutoros.platform.operations.staging import StagedObjects

pytestmark = pytest.mark.integration


class MemoryStorage:
    def __init__(self):
        self.objects = {}

    def put(self, key, data, mime):
        self.objects[key] = bytes(data)

    def read(self, key):
        return io.BytesIO(self.objects[key])

    def delete(self, key):
        self.objects.pop(key, None)


def _actor(pg_session, tmp_path, email="quota@example.test"):
    user, tenant = signup(pg_session, email, "a valid long password", "Quota")
    _, token = create_session(pg_session, user, tenant)
    actor = resolve_actor(pg_session, token)
    staging = tmp_path / "staging"
    staging.write_text("")
    pg_session.info["platform_staged_objects"] = StagedObjects(staging)
    return actor


def test_the_quota_counts_bytes_and_refuses_the_upload_that_would_exceed_it(pg_session, tmp_path):
    actor = _actor(pg_session, tmp_path)
    storage = MemoryStorage()

    upload_asset(
        pg_session, actor, "first.txt", "text/plain", b"x" * 100, storage, 1024, quota_bytes=150
    )
    assert stored_bytes(pg_session, actor) == 100
    assert remaining_bytes(pg_session, actor, 150) == 50

    with pytest.raises(PlatformError) as refused:
        upload_asset(
            pg_session,
            actor,
            "second.txt",
            "text/plain",
            b"y" * 100,
            storage,
            1024,
            quota_bytes=150,
        )
    assert refused.value.code == "validation_error"
    assert "quota" in refused.value.message.lower()
    # The refused upload never reached object storage.
    assert len(storage.objects) == 1


def test_without_a_quota_uploads_are_unbounded(pg_session, tmp_path):
    actor = _actor(pg_session, tmp_path, "noquota@example.test")
    storage = MemoryStorage()

    upload_asset(pg_session, actor, "big.txt", "text/plain", b"z" * 2048, storage, 4096)
    assert remaining_bytes(pg_session, actor, 0) is None
    assert stored_bytes(pg_session, actor) == 2048


def test_upload_is_rate_limited_per_account(learner_http):
    app = learner_http.app()
    app.state.settings.uploads_per_minute = 1
    app.state.storage = MemoryStorage()
    headers = {"Content-Type": "text/plain", "X-Filename": "note.txt"}

    with TestClient(app) as client:
        signed_in = learner_http.account(client, learner_http.email())
        first = client.post("/api/v1/assets", content=b"hello", headers={**signed_in, **headers})
        assert first.status_code == 201, first.text
        second = client.post("/api/v1/assets", content=b"hello", headers={**signed_in, **headers})
        assert second.status_code == 429, second.text
