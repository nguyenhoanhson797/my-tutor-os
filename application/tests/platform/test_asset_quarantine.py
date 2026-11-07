"""Asset quarantine when the scanner is unreachable.

Checked against the existing assets service on 2026-10-31: no code change was needed.
An unreachable clamd raises service_unavailable, scan_asset only changes status after a
complete scan result, and get_asset and asset_view refuse anything that is not approved.
"""

import io
import socket

import pytest

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.assets.scanner import ClamAVScanner
from mytutoros.platform.assets.service import asset_view, get_asset, scan_asset, upload_asset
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


def _closed_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def test_upload_stays_quarantined_while_scanner_is_unreachable(pg_session, tmp_path):
    user, tenant = signup(pg_session, "quarantine@example.test", "a valid long password", "Q")
    _, token = create_session(pg_session, user, tenant)
    actor = resolve_actor(pg_session, token)
    staging_path = tmp_path / "staging"
    staging_path.write_text("")
    pg_session.info["platform_staged_objects"] = StagedObjects(staging_path)
    storage = MemoryStorage()
    asset = upload_asset(
        pg_session, actor, "notes.txt", "text/plain", b"hello world", storage, 1024
    )
    assert asset.status == "quarantined"

    with pytest.raises(PlatformError) as hidden:
        get_asset(pg_session, actor, asset.id)
    assert hidden.value.status_code == 404
    with pytest.raises(PlatformError) as no_url:
        asset_view(pg_session, actor, asset.id)
    assert no_url.value.status_code == 404

    scanner = ClamAVScanner("127.0.0.1", _closed_port(), timeout=1)
    with pytest.raises(PlatformError) as unavailable:
        scan_asset(pg_session, asset.id, storage, scanner)
    assert unavailable.value.code == "service_unavailable"
    pg_session.expire_all()
    assert pg_session.get(Asset, asset.id).status == "quarantined"
