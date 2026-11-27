import socket
import struct
import time

from mytutoros.platform.assets.coursepkg import is_course_package
from mytutoros.platform.errors import PlatformError

# The types assets/service.py accepts today. The local scanner mirrors that list so the
# upload policy and the scan verdict cannot disagree about what is allowed. Every entry
# has an objective check below, so the explicit "unverifiable types" allowlist is empty.
ALLOWED_MIME_TYPES = frozenset(
    {
        "image/png",
        "image/jpeg",
        "application/pdf",
        "application/zip",
        "text/plain",
        "text/vtt",
        "video/mp4",
    }
)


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


class LocalScanner:
    """Format and size gate for a deployment that does not run ClamAV.

    This is not a malware scanner and must not be presented as one. It answers only
    "does this object look like the type it declares, within the configured size?":

    - the declared size must be between 1 and ``max_bytes`` and must equal the bytes the
      stream actually holds (one byte more than that is read to detect a longer object);
    - the declared MIME type must be in ``ALLOWED_MIME_TYPES``;
    - the leading bytes must match a known signature for that type, or decode as UTF-8
      for the two text types.

    ``application/zip`` is only the course-package container, so it is not a blanket ZIP
    allow: the archive must contain a ``manifest.json`` whose format marker is
    ``coursepkg`` (see ``assets.coursepkg``). That rule is deployment-independent because
    ``validate_upload`` calls the same helper on the S3/ClamAV path; ClamAV is a malware
    policy only and never changes the type decision. The import job still runs the full
    package validator, including checksums, paths and expansion limits, before a draft is
    made.

    Any doubt returns False, so the service marks the asset rejected. It never raises:
    a scanner outage must not turn into an approved asset.

    The platform upload policy currently refuses GIF, WEBP and OOXML. Their signatures
    are checked here anyway, so widening that policy only means adding the type to the
    allowlist; none of them is accepted today.
    """

    def __init__(self, *, max_bytes, allowed_mime_types=None):
        self.max_bytes = max_bytes
        self.allowed_mime_types = frozenset(
            ALLOWED_MIME_TYPES if allowed_mime_types is None else allowed_mime_types
        )

    def scan(self, stream, mime_type, size_bytes):
        if mime_type not in self.allowed_mime_types:
            return False
        if not isinstance(size_bytes, int) or not 0 < size_bytes <= self.max_bytes:
            return False
        # A stream may return fewer bytes than requested even when more remain (short
        # reads), so read until the object ends or size_bytes + 1 bytes are seen. The extra
        # byte keeps the "declared size must equal the object size" verdict.
        data = bytearray()
        remaining = size_bytes + 1
        try:
            while remaining > 0:
                chunk = stream.read(remaining)
                if not isinstance(chunk, (bytes, bytearray)):
                    return False
                if not chunk:
                    break
                data.extend(chunk)
                remaining -= len(chunk)
        except Exception:
            # Fail closed: a stream the scanner cannot read is never approved.
            return False
        if len(data) != size_bytes:
            return False
        return _matches(bytes(data), mime_type)


def _matches(data, mime_type):
    if mime_type == "text/plain":
        return _utf8(data)
    if mime_type == "text/vtt":
        body = data[3:] if data.startswith(b"\xef\xbb\xbf") else data
        if not body.startswith(b"WEBVTT"):
            return False
        return body[6:7] in {b"", b" ", b"\t", b"\n", b"\r"} and _utf8(body)
    if mime_type == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if mime_type == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if mime_type == "application/pdf":
        return data.startswith(b"%PDF-")
    if mime_type == "application/zip":
        return is_course_package(data)
    if mime_type == "video/mp4":
        return len(data) >= 12 and data[4:8] == b"ftyp"
    # Not accepted by the upload policy today; see the class docstring.
    if mime_type == "image/gif":
        return data.startswith((b"GIF87a", b"GIF89a"))
    if mime_type == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if mime_type in {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }:
        return data.startswith(b"PK\x03\x04")
    return False


def _utf8(data):
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True
