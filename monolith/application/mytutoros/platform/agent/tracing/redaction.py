"""Redaction for traces, logs and eval reports.

Anything that leaves the process for an observability backend passes through here first. The
rule is subtractive: a value is replaced by a placeholder unless it is known to be safe. That
covers provider keys, bearer tokens, session cookies, emails and long opaque strings, plus any
mapping key that names a secret.

User text is the one thing that cannot be pattern-matched. It is truncated, and hashed unless an
admin has explicitly enabled content tracing, so a trace never carries a learner's words by
default (review: session 07 privacy, and the BYOK sentinel rule).
"""

import hashlib
import re

PLACEHOLDER = "<redacted>"
EMAIL = "<email>"
CUT = "<truncated>"
SECRET_KEY_NAMES = frozenset(
    {
        "api_key",
        "apikey",
        "authorization",
        "cookie",
        "csrf",
        "csrf_token",
        "key",
        "password",
        "secret",
        "token",
    }
)
# Provider keys and bearer tokens: a known prefix followed by a long run of token characters.
_KEY_PATTERNS = (
    re.compile(r"\b(sk|pk|rk|api|key)[-_][A-Za-z0-9_-]{8,}\b"),
    re.compile(r"\bBearer\s+[A-Za-z0-9._-]{8,}", re.IGNORECASE),
    re.compile(r"\b(?:gh[pousr]_|xox[abprs]-)[A-Za-z0-9-]{8,}\b"),
)
_EMAIL_PATTERN = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_OPAQUE = re.compile(r"\b[A-Za-z0-9_-]{40,}\b")

DEFAULT_TEXT_LIMIT = 500


def redact_text(value, *, limit=DEFAULT_TEXT_LIMIT):
    """Replace secrets and emails in one string, then bound its length."""
    if value is None:
        return None
    text = str(value)
    text = _EMAIL_PATTERN.sub(EMAIL, text)
    for pattern in _KEY_PATTERNS:
        text = pattern.sub(PLACEHOLDER, text)
    text = _OPAQUE.sub(PLACEHOLDER, text)
    if len(text) > limit:
        text = text[:limit] + " " + CUT
    return text


def user_text(value, *, trace_content=False, limit=DEFAULT_TEXT_LIMIT):
    """Learner text: truncated, and hashed unless content tracing was explicitly enabled."""
    if value is None:
        return None
    text = str(value)
    if trace_content:
        return redact_text(text, limit=limit)
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
    return f"<user_text sha256:{digest} chars:{len(text)}>"


def redact_mapping(value, *, trace_content=False, limit=DEFAULT_TEXT_LIMIT):
    """Recursively redact a JSON-like value. Secret-named keys are dropped whatever they hold."""
    if isinstance(value, dict):
        cleaned = {}
        for key, item in value.items():
            name = str(key).strip().lower()
            if name in SECRET_KEY_NAMES or name.endswith("_key") or name.endswith("_token"):
                cleaned[str(key)] = PLACEHOLDER
            elif name in {"text", "content", "prompt", "message", "answer"}:
                cleaned[str(key)] = user_text(item, trace_content=trace_content, limit=limit)
            else:
                cleaned[str(key)] = redact_mapping(item, trace_content=trace_content, limit=limit)
        return cleaned
    if isinstance(value, (list, tuple)):
        return [redact_mapping(item, trace_content=trace_content, limit=limit) for item in value]
    if isinstance(value, str):
        return redact_text(value, limit=limit)
    return value


def contains_secret(value, secret):
    """Test helper and a last-line guard: does this payload still carry the exact secret?"""
    if not secret:
        return False
    if isinstance(value, dict):
        return any(contains_secret(item, secret) for item in value.values())
    if isinstance(value, (list, tuple)):
        return any(contains_secret(item, secret) for item in value)
    return secret in str(value)
