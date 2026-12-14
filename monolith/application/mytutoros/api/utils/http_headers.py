"""Shared HTTP header builders.

Small, boring, and easy to get wrong in ways that only show up for non-English
users — so they live in one place rather than once per router.
"""

from __future__ import annotations

from urllib.parse import quote


def content_disposition(filename: str, *, disposition: str = "inline") -> str:
    """Build a Content-Disposition header that survives non-ASCII filenames.

    HTTP/1.1 headers are latin-1, so dropping a Chinese / accented filename
    straight into ``filename="..."`` blows up with UnicodeEncodeError. RFC
    6266 / RFC 5987 cover this: emit ``filename*=UTF-8''<percent-encoded>``
    plus an ASCII fallback on ``filename=`` for legacy clients.
    """
    ascii_fallback = filename.encode("ascii", errors="replace").decode("ascii")
    # Quotes / backslashes break the simple-quoted-string form; collapse them.
    ascii_fallback = ascii_fallback.replace('"', "_").replace("\\", "_")
    encoded = quote(filename, safe="")
    return f"{disposition}; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded}"


# User-supplied bytes must never execute in the application origin, whether
# they are previewed inline or downloaded (audit #54): ``sandbox`` drops the
# origin's privileges on direct navigation and ``default-src 'none'`` denies
# subresource loads from the response itself, while ``nosniff`` stops MIME
# sniffing from upgrading a text upload into HTML. Neither header stops a
# legitimate preview fetch by the app's own JS.
USER_FILE_CONTENT_SECURITY_POLICY = "sandbox; default-src 'none'"


def user_file_headers(extra: dict[str, str] | None = None) -> dict[str, str]:
    """Headers for a response that streams a user-supplied file."""
    headers = {
        "Content-Security-Policy": USER_FILE_CONTENT_SECURITY_POLICY,
        "X-Content-Type-Options": "nosniff",
    }
    if extra:
        headers.update(extra)
    return headers


__all__ = ["content_disposition", "user_file_headers", "USER_FILE_CONTENT_SECURITY_POLICY"]
