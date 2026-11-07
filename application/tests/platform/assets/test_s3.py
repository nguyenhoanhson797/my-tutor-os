import os
from uuid import uuid4

import pytest

from mytutoros.platform.assets.storage import S3Storage
from mytutoros.platform.config import PlatformSettings

pytestmark = pytest.mark.integration


def test_real_s3_private_object_roundtrip():
    if not os.environ.get("PLATFORM_S3_ENDPOINT_URL"):
        pytest.skip("Explicit S3 endpoint required")
    storage = S3Storage(PlatformSettings())
    key = "foundation-check/" + uuid4().hex
    try:
        storage.put(key, b"platform private fixture", "text/plain")
        stream = storage.read(key)
        try:
            assert stream.read() == b"platform private fixture"
        finally:
            stream.close()
    finally:
        storage.delete(key)
