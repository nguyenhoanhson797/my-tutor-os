import socket
import struct
import time

from mytutoros.platform.errors import PlatformError


class ClamAVScanner:
    """Bounded clamd INSTREAM transport. Only a complete OK response is clean."""

    def __init__(self, host, port, *, timeout=30, max_bytes=25 * 1024 * 1024):
        self.host, self.port = host, port
        self.timeout, self.max_bytes = timeout, max_bytes

    def scan(self, stream, mime_type, size_bytes):
        if not self.host or not self.port:
            raise PlatformError("service_unavailable", "ClamAV is not configured")
        if not 0 < size_bytes <= self.max_bytes:
            raise PlatformError("validation_error", "Invalid scan size")
        deadline = time.monotonic() + self.timeout

        def remaining():
            value = deadline - time.monotonic()
            if value <= 0:
                raise TimeoutError()
            return value

        try:
            with socket.create_connection(
                (self.host, int(self.port)), timeout=remaining()
            ) as connection:
                connection.sendall(b"zINSTREAM\0")
                total = 0
                while chunk := stream.read(65536):
                    total += len(chunk)
                    if total > size_bytes or total > self.max_bytes:
                        raise ValueError("Unexpected stream size")
                    connection.settimeout(remaining())
                    connection.sendall(struct.pack("!I", len(chunk)) + chunk)
                if total != size_bytes:
                    raise ValueError("Unexpected stream size")
                connection.sendall(struct.pack("!I", 0))
                response = bytearray()
                while b"\0" not in response:
                    connection.settimeout(remaining())
                    chunk = connection.recv(1024)
                    if not chunk or len(response) + len(chunk) > 4096:
                        raise ValueError("Invalid clamd response")
                    response.extend(chunk)
                if response == b"stream: OK\0":
                    return True
                if (
                    response.startswith(b"stream: ")
                    and response.endswith(b" FOUND\0")
                    and response.count(b"\0") == 1
                ):
                    return False
                raise ValueError("ClamAV did not complete scan")
        except (OSError, ValueError, TypeError) as exc:
            raise PlatformError("service_unavailable", "ClamAV scan unavailable") from exc
