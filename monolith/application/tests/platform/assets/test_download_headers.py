"""The asset download response is always an attachment and is never MIME-sniffed."""

import io
from types import SimpleNamespace
from uuid import uuid4

from mytutoros.platform.assets import router as asset_router


class StubStorage:
    def read(self, key):
        assert key == "quarantine/tenant/asset"
        return io.BytesIO(b"payload")


def test_download_is_an_attachment_and_never_sniffed(monkeypatch):
    asset = SimpleNamespace(object_key="quarantine/tenant/asset", mime_type="text/plain")
    monkeypatch.setattr(
        asset_router, "get_asset", lambda session, actor, asset_id: asset, raising=True
    )
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(storage=StubStorage())))

    response = asset_router.content(uuid4(), request, object(), object())

    assert response.headers["content-disposition"] == "attachment"
    assert response.headers["x-content-type-options"] == "nosniff"
