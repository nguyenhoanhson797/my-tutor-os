"""Image processing utilities - URL download and format conversion.

Downloaded images are held to the same rules as ``web_fetch``: every redirect
hop is validated before it is contacted, the connect goes through the pinned
transport so a DNS answer cannot change after validation, the body is streamed
under a hard byte cap, and the MIME type is decided by the bytes rather than by
a server header, a URL substring or a default (audit #201, #365, #691, #692).
"""

import base64
import binascii
import logging
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

logger = logging.getLogger(__name__)

# Supported image MIME types
SUPPORTED_IMAGE_TYPES = {
    "image/jpeg": "jpeg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
}

# Maximum image size (10MB)
MAX_IMAGE_SIZE = 10 * 1024 * 1024

# Request timeout (seconds)
REQUEST_TIMEOUT = 30

#: Same redirect ceiling as ``web_fetch``: every hop is re-validated.
_MAX_REDIRECTS = 5
_REDIRECT_STATUSES = {301, 302, 303, 307, 308}


class ImageError(Exception):
    """Image processing error."""

    pass


def is_valid_image_url(url: str) -> bool:
    """Check if a URL is valid for images.

    Args:
        url: URL to check

    Returns:
        True if valid URL format
    """
    try:
        parsed = urlparse(url)
        return parsed.scheme in ("http", "https") and bool(parsed.netloc)
    except Exception:
        return False


def is_base64_image(data: str) -> bool:
    """Check if data is a base64 data URL of a *supported* image type.

    The allowlist matters: ``data:image/svg+xml`` is scriptable and the URL
    path refuses it, so the data-URL path must refuse it too (audit #692).

    Args:
        data: Data to check

    Returns:
        True if data:image/...;base64,... format with a supported subtype
    """
    if not isinstance(data, str) or not data.startswith("data:image/") or ";base64," not in data:
        return False
    header = data.split(",", 1)[0]
    mime = header[len("data:") :].split(";", 1)[0].strip().lower()
    return mime in SUPPORTED_IMAGE_TYPES


def sniff_image_mime(data: bytes) -> str | None:
    """Return the canonical MIME type of *data* from its magic bytes.

    Only the raster types this module's URL path accepts are recognised, so a
    payload cannot be labelled an image by a header, URL or default (audit
    #691). ``image/jpg`` is normalised to ``image/jpeg``.
    """
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _normalized_mime(value: str) -> str:
    mime = (value or "").split(";")[0].strip().lower()
    return "image/jpeg" if mime == "image/jpg" else mime


async def fetch_image_from_url(
    url: str,
    *,
    client_factory: Any = None,
    host_validator: Any = None,
) -> tuple[bytes, str]:
    """Download image from URL.

    ``client_factory`` accepts a ``timeout`` keyword and returns an
    ``httpx.AsyncClient``-compatible context manager; ``host_validator`` is a
    ``(host: str) -> bool`` that returns ``True`` iff the host is refused.
    Both default to the production behaviour: the pinned transport connects to
    the address that was checked, and every redirect hop is validated before
    it is contacted (audit #365). Tests inject stubs to bypass DNS or network
    I/O.

    Args:
        url: Image URL

    Returns:
        (image bytes, MIME type)

    Raises:
        ImageError: If download fails or format unsupported
    """
    if not is_valid_image_url(url):
        raise ImageError(f"Invalid image URL: {url}")

    logger.info(f"Fetching image from URL: {url[:100]}...")

    factory = client_factory or _default_client_factory
    validator = host_validator or _is_disallowed_host
    current_url = url
    try:
        async with factory(timeout=REQUEST_TIMEOUT) as client:
            # Redirects are followed by hand so every hop is validated before
            # it is contacted; ``follow_redirects=True`` would connect first
            # and only let us inspect the final URL.
            for hop in range(_MAX_REDIRECTS + 1):
                parsed = urlparse(current_url)
                host = (parsed.hostname or "").strip()
                if parsed.scheme not in ("http", "https") or not host:
                    raise ImageError("Redirect target is not a valid image URL")
                if validator(host):
                    if hop:
                        raise ImageError(f"Redirect to private/loopback host blocked: {host}")
                    raise ImageError(f"Refusing to fetch private/loopback host: {host}")
                async with client.stream("GET", current_url, follow_redirects=False) as response:
                    location = response.headers.get("location", "")
                    if response.status_code in _REDIRECT_STATUSES and location:
                        if hop >= _MAX_REDIRECTS:
                            raise ImageError("Too many image redirects")
                        current_url = urljoin(current_url, location)
                        continue
                    if response.status_code >= 400:
                        raise ImageError(f"Failed to download image: HTTP {response.status_code}")

                    # Advisory header only: a declared oversize body is refused
                    # before reading, and the streamed read below is the real
                    # bound (audit #201).
                    declared_length = response.headers.get("content-length", "").strip()
                    if declared_length.isdigit() and int(declared_length) > MAX_IMAGE_SIZE:
                        raise ImageError(
                            f"Image too large: {int(declared_length) / 1024 / 1024:.1f}MB "
                            f"(max {MAX_IMAGE_SIZE / 1024 / 1024:.0f}MB)"
                        )

                    content = await _bounded_image_read(response)
                    if len(content) > MAX_IMAGE_SIZE:
                        raise ImageError(
                            f"Image too large: {len(content) / 1024 / 1024:.1f}MB "
                            f"(max {MAX_IMAGE_SIZE / 1024 / 1024:.0f}MB)"
                        )

                    # The bytes decide the type; only a declared type that
                    # names the same supported raster type is accepted, so a
                    # missing or mismatching header can no longer label
                    # arbitrary content as an image (audit #691).
                    sniffed = sniff_image_mime(content)
                    if sniffed is None:
                        raise ImageError("Downloaded content is not a supported image")
                    declared = _normalized_mime(response.headers.get("content-type", ""))
                    if declared not in SUPPORTED_IMAGE_TYPES:
                        raise ImageError(
                            f"Unsupported or missing image format: {declared or '(missing)'}"
                        )
                    if declared != sniffed:
                        raise ImageError(
                            f"Image content-type {declared} does not match its bytes ({sniffed})"
                        )

                    logger.info(
                        f"Image fetched successfully: {len(content)} bytes, type: {sniffed}"
                    )
                    return content, sniffed
            raise ImageError("Too many image redirects")  # pragma: no cover - loop returns

    except httpx.TimeoutException:
        raise ImageError(f"Image download timeout ({REQUEST_TIMEOUT}s)")
    except httpx.RequestError as e:
        raise ImageError(f"Failed to download image: {e!s}")


def _default_client_factory(*, timeout: float) -> httpx.AsyncClient:
    # Audit #365/#358: the host validator resolves and discards its answers,
    # so a client that then connects by hostname resolves a second time with
    # no revalidation. The pinned transport removes that second lookup: it
    # resolves once per request, requires every answer to pass the same
    # address policy, and dials the judged address with the original host kept
    # in Host/SNI.
    from mytutoros.services.llm.pinned_transport import pinned_transport

    return httpx.AsyncClient(
        timeout=timeout,
        max_redirects=_MAX_REDIRECTS,
        transport=pinned_transport(httpx.AsyncClient, blocked=_is_disallowed_ip),
    )


def _is_disallowed_host(host: str) -> bool:
    """Fail-fast pre-check for private / loopback / link-local image hosts.

    Handles raw IP literals and DNS names; every resolved address must be
    public. The connect itself is pinned by :py:func:`_default_client_factory`,
    so the discarded answers here cannot be swapped later (audit #365).
    """
    from mytutoros.tools.web_fetch import _is_disallowed_host as disallowed

    return disallowed(host)


def _is_disallowed_ip(ip: Any) -> bool:
    from mytutoros.tools.web_fetch import _is_disallowed_ip as disallowed

    return disallowed(ip)


async def _bounded_image_read(response: httpx.Response) -> bytes:
    """Stream-read at most ``MAX_IMAGE_SIZE`` bytes, aborting on overflow."""
    data = bytearray()
    async for chunk in response.aiter_bytes():
        data.extend(chunk)
        if len(data) > MAX_IMAGE_SIZE:
            return bytes(data)
    return bytes(data)


def guess_image_type_from_url(url: str) -> str:
    """Infer image type from URL.

    Retained for callers that only need a display hint. Acceptance never uses
    this: the MIME type of downloaded content comes from its magic bytes
    (audit #691).

    Args:
        url: Image URL

    Returns:
        Inferred MIME type
    """
    url_lower = url.lower()

    if ".png" in url_lower:
        return "image/png"
    elif ".jpg" in url_lower or ".jpeg" in url_lower:
        return "image/jpeg"
    elif ".gif" in url_lower:
        return "image/gif"
    elif ".webp" in url_lower:
        return "image/webp"
    else:
        # Default to JPEG
        return "image/jpeg"


def image_bytes_to_base64(content: bytes, mime_type: str) -> str:
    """Convert image bytes to base64 data URL.

    Args:
        content: Image binary data
        mime_type: MIME type

    Returns:
        data:image/...;base64,... format string
    """
    b64_data = base64.b64encode(content).decode("utf-8")
    result = f"data:{mime_type};base64,{b64_data}"

    logger.debug(f"image_bytes_to_base64: input={len(content)} bytes, output={len(b64_data)} chars")

    return result


def _validate_base64_image(data: str) -> tuple[bytes, str]:
    """Decode and validate a base64 data URL under the URL path's rules.

    The same supported-type allowlist, decoded-size cap and magic-byte check
    apply to supplied base64 as to downloaded images (audit #692). Returns the
    decoded bytes and their canonical type.
    """
    header, _, payload = data.partition(",")
    mime = _normalized_mime(header[len("data:") :].split(";", 1)[0])
    if mime not in SUPPORTED_IMAGE_TYPES:
        raise ImageError(f"Unsupported image format: {mime or '(missing)'}")
    # Reject oversize payloads before decoding: base64 is 4/3 of the bytes.
    if len(payload) > (MAX_IMAGE_SIZE // 3 + 1) * 4:
        raise ImageError(f"Image too large (max {MAX_IMAGE_SIZE / 1024 / 1024:.0f}MB)")
    try:
        decoded = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError):
        raise ImageError("Invalid base64 image payload")
    if len(decoded) > MAX_IMAGE_SIZE:
        raise ImageError(f"Image too large: {len(decoded) / 1024 / 1024:.1f}MB")
    sniffed = sniff_image_mime(decoded)
    if sniffed is None:
        raise ImageError("Base64 content is not a supported image")
    if sniffed != mime:
        raise ImageError(f"Declared type {mime} does not match the image bytes ({sniffed})")
    return decoded, sniffed


async def url_to_base64(url: str) -> str:
    """Convert image URL to base64 data URL.

    Args:
        url: Image URL

    Returns:
        data:image/...;base64,... format string

    Raises:
        ImageError: If download or conversion fails
    """
    content, mime_type = await fetch_image_from_url(url)
    return image_bytes_to_base64(content, mime_type)


async def resolve_image_input(
    image_base64: str | None = None,
    image_url: str | None = None,
) -> str | None:
    """Resolve image input to base64 format.

    Prioritizes image_base64, falls back to downloading from image_url.

    Args:
        image_base64: Base64 format image data
        image_url: Image URL

    Returns:
        Base64 format image data, or None if no image

    Raises:
        ImageError: If URL download or conversion fails, or a supplied base64
            payload is unsupported, oversized, or not the type it declares
            (audit #692)
    """
    logger.debug(
        f"resolve_image_input: base64={'yes' if image_base64 else 'no'}, url={image_url or 'none'}"
    )

    # Prefer base64
    if image_base64:
        if is_base64_image(image_base64):
            _validate_base64_image(image_base64)
            logger.debug("Using provided base64 image")
            return image_base64
        else:
            logger.error("Invalid base64 image format")
            raise ImageError("Invalid base64 image format, should be data:image/...;base64,...")

    # Try to download from URL
    if image_url:
        logger.debug("Downloading image from URL")
        result = await url_to_base64(image_url)
        logger.debug(f"Download complete, base64 length: {len(result)}")
        return result

    logger.debug("No image provided")
    return None
