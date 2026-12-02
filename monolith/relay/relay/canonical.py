"""Canonical request body, HMAC-SHA256 signing and strict body parsing.

The signature is over the canonical JSON body, not over the raw bytes on the
wire: both sides serialise the fields with sorted keys, compact separators and
UTF-8. Whitespace or key order sent by a client therefore cannot change the
signed value, and duplicate keys are refused instead of silently collapsed.

Six fields are required. ``base_url`` is optional: when a client sends it, the
relay renders the link-bearing bodies the SMTP path sends, and the signature
covers it too. A client that omits it gets the historical token-only bodies, so
an updated relay keeps serving an old client unchanged.
"""

import hashlib
import hmac
import json
import re
from collections.abc import Mapping
from urllib.parse import urlsplit

SIGNATURE_HEADER = "X-Relay-Signature"
SIGNATURE_PREFIX = "sha256="
REQUIRED_FIELDS = ("install_id", "template", "to", "token", "nonce", "issued_at")
OPTIONAL_FIELDS = ("base_url",)
MAX_FIELD_LENGTHS = {
    "install_id": 100,
    "template": 40,
    "to": 254,
    "token": 1024,
    "nonce": 200,
    "base_url": 200,
}
_SAFE_INSTALL = re.compile(r"[A-Za-z0-9._-]+\Z", re.ASCII)
_SAFE_TOKEN = re.compile(r"[A-Za-z0-9_-]+\Z", re.ASCII)


class InvalidBody(ValueError):
    """The request body is not the documented canonical payload."""


def canonical_body(fields: Mapping[str, object]) -> bytes:
    """The exact bytes that are signed. The six required fields, plus
    ``base_url`` exactly when the client sent one."""
    names = REQUIRED_FIELDS + (("base_url",) if "base_url" in fields else ())
    payload = {name: fields[name] for name in names}
    return json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")


def sign_body(body: bytes, secret: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
    return SIGNATURE_PREFIX + digest


def signature_matches(body: bytes, secret: str, provided: str | None) -> bool:
    """Constant-time comparison of the whole header value."""
    if not provided:
        return False
    expected = sign_body(body, secret)
    return hmac.compare_digest(
        expected.encode("utf-8"), provided.strip().encode("utf-8")
    )


def _no_duplicate_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise InvalidBody("duplicate key")
        result[key] = value
    return result


def _reject_constant(_value: str) -> object:
    raise InvalidBody("non-finite number")


def _require_text(data: Mapping[str, object], name: str) -> str:
    value = data[name]
    if not isinstance(value, str) or not value:
        raise InvalidBody(f"{name} must be a non-empty string")
    if len(value) > MAX_FIELD_LENGTHS[name]:
        raise InvalidBody(f"{name} is too long")
    return value


def _validate_base_url(value: str) -> str:
    """An absolute http(s) origin the relay may put into a mail body.

    No credentials, no query, no fragment, no whitespace: the caller may only
    say *where its own app lives*, never add content beyond that URL.
    """
    if any(character in value for character in "\r\n\t "):
        raise InvalidBody("base_url must not carry whitespace")
    try:
        parts = urlsplit(value)
    except ValueError as exc:
        raise InvalidBody("base_url must be an absolute http(s) URL") from exc
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise InvalidBody("base_url must be an absolute http(s) URL")
    if parts.username or parts.password:
        raise InvalidBody("base_url must not carry credentials")
    if parts.query or parts.fragment:
        raise InvalidBody("base_url must not carry a query or fragment")
    return value


def parse_body(raw: bytes) -> dict[str, object]:
    """Parse and validate the exact payload shape; never returns extra fields."""
    if not raw:
        raise InvalidBody("empty body")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise InvalidBody("body must be UTF-8") from exc
    try:
        data = json.loads(
            text,
            object_pairs_hook=_no_duplicate_keys,
            parse_constant=_reject_constant,
        )
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise InvalidBody("body must be a JSON object") from exc
    if not isinstance(data, dict):
        raise InvalidBody("body must be a JSON object")
    if set(data) != set(REQUIRED_FIELDS) and set(data) != set(REQUIRED_FIELDS) | set(
        OPTIONAL_FIELDS
    ):
        raise InvalidBody("body must hold exactly the documented fields")

    install_id = _require_text(data, "install_id")
    template = _require_text(data, "template")
    to = _require_text(data, "to")
    token = _require_text(data, "token")
    nonce = _require_text(data, "nonce")
    if not _SAFE_INSTALL.match(install_id):
        raise InvalidBody("install_id has invalid characters")
    if not _SAFE_TOKEN.match(token):
        raise InvalidBody("token has invalid characters")
    issued_at = data["issued_at"]
    if type(issued_at) is not int:
        raise InvalidBody("issued_at must be an integer")
    fields: dict[str, object] = {
        "install_id": install_id,
        "template": template,
        "to": to,
        "token": token,
        "nonce": nonce,
        "issued_at": issued_at,
    }
    if "base_url" in data:
        fields["base_url"] = _validate_base_url(_require_text(data, "base_url"))
    return fields
