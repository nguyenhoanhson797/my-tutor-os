import io
import os
import socket

import pytest

from mytutoros.platform.assets.scanner import ClamAVScanner
from mytutoros.platform.errors import PlatformError


@pytest.mark.integration
def test_unreachable_clamd_returns_unavailable():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        with pytest.raises(PlatformError) as error:
            ClamAVScanner("127.0.0.1", port, timeout=0.2).scan(
                io.BytesIO(b"clean"), "text/plain", 5
            )
        assert error.value.status_code == 503


@pytest.mark.integration
def test_real_clamav_clean_and_eicar():
    if os.environ.get("PLATFORM_TEST_CLAMAV_READY") != "true":
        pytest.skip("Runtime must confirm healthy real ClamAV service")
    scanner = ClamAVScanner(
        os.environ.get("PLATFORM_CLAMAV_HOST"), os.environ.get("PLATFORM_CLAMAV_PORT")
    )
    clean = b"Clean educational fixture."
    eicar = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
    assert scanner.scan(io.BytesIO(clean), "text/plain", len(clean)) is True
    assert scanner.scan(io.BytesIO(eicar), "text/plain", len(eicar)) is False
