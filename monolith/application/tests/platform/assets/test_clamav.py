import io
import socketserver
import struct
import threading

import pytest

from mytutoros.platform.errors import PlatformError


@pytest.mark.parametrize(
    "reply,expected",
    [
        (b"stream: OK\0", True),
        (b"stream: Eicar-Test-Signature FOUND\0", False),
        (b"stream: size limit ERROR\0", None),
        (b"garbage\0", None),
        (b"stream: OK", None),
    ],
)
def test_clamd_instream_protocol_accepts_only_complete_clean_response(reply, expected):
    from mytutoros.platform.assets.scanner import ClamAVScanner

    observed = {}

    class Handler(socketserver.BaseRequestHandler):
        def handle(self):
            def read_exact(size):
                result = b""
                while len(result) < size:
                    chunk = self.request.recv(size - len(result))
                    if not chunk:
                        raise EOFError()
                    result += chunk
                return result

            observed["command"] = read_exact(10)
            data = b""
            while size := struct.unpack("!I", read_exact(4))[0]:
                data += read_exact(size)
            observed["data"] = data
            self.request.sendall(reply)

    with socketserver.TCPServer(("127.0.0.1", 0), Handler) as server:
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        scanner = ClamAVScanner("127.0.0.1", server.server_address[1], timeout=1)
        try:
            if expected is None:
                with pytest.raises(PlatformError) as failure:
                    scanner.scan(io.BytesIO(b"known bytes"), "text/plain", 11)
                assert failure.value.code == "service_unavailable"
            else:
                assert scanner.scan(io.BytesIO(b"known bytes"), "text/plain", 11) is expected
            assert observed == {"command": b"zINSTREAM\0", "data": b"known bytes"}
        finally:
            server.shutdown()
            worker.join()


def test_missing_clamd_configuration_never_returns_clean():
    from mytutoros.platform.assets.scanner import ClamAVScanner

    with pytest.raises(PlatformError):
        ClamAVScanner(None, None).scan(io.BytesIO(b"test"), "text/plain", 4)
