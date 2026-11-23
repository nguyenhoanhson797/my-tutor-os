"""Sealed storage for provider keys (BYOK review gate S1-S4).

One AES-256-GCM secret — the key-encryption key (KEK) — comes from the environment and never
from the database or a file in git. Every write uses a fresh 12-byte nonce and binds the
ciphertext to its row through additional authenticated data (AAD), so a ciphertext copied from
one row into another fails to decrypt instead of returning someone else's key.

Stored format: ``v1.`` + base64(nonce || ciphertext || tag). The version prefix exists so the
format can change without guessing at the old rows.

Nothing in this module logs, formats or raises a secret. Error messages name the problem and
never the value.
"""

import base64
import binascii
import os
import secrets

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

VERSION = "v1"
VERSION_PREFIX = VERSION + "."
NONCE_BYTES = 12
KEY_BYTES = 32
ENV_NAME = "PLATFORM_AGENT_KEY_ENCRYPTION_KEY"
LAST4_CHARS = 4
MIN_KEY_CHARS = 8


class KeyVaultError(RuntimeError):
    """The vault is unusable or a sealed value cannot be opened. Carries no secret."""


def load_kek(environ=None):
    """Decode the KEK from the environment; refuse anything that is not 32 bytes.

    Startup calls this, so a deployment without a usable KEK cannot write a key in plaintext or
    fall back to a development default.
    """
    source = os.environ if environ is None else environ
    raw = (source.get(ENV_NAME) or "").strip()
    if not raw:
        raise KeyVaultError(f"{ENV_NAME} is not set")
    try:
        key = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
    except (ValueError, binascii.Error):
        raise KeyVaultError(f"{ENV_NAME} must be base64url or base64") from None
    if len(key) != KEY_BYTES:
        raise KeyVaultError(f"{ENV_NAME} must decode to exactly {KEY_BYTES} bytes")
    return key


def generation(tenant_id, scope_id, provider):
    """AAD for one row: tenant, the row's owner (user or workspace) and the provider name."""
    parts = (str(tenant_id), str(scope_id), str(provider).strip().lower())
    for part in parts:
        if not part or "|" in part:
            raise KeyVaultError("AAD parts must be non-empty and must not contain '|'")
    return "|".join(parts).encode("utf-8")


def seal(kek, plaintext, *, aad):
    """Encrypt a key for storage. Returns the versioned, base64 sealed value."""
    if not plaintext or not plaintext.strip():
        raise KeyVaultError("an empty key cannot be sealed")
    if len(kek) != KEY_BYTES:
        raise KeyVaultError("the key-encryption key must be 32 bytes")
    nonce = secrets.token_bytes(NONCE_BYTES)
    sealed = AESGCM(kek).encrypt(nonce, plaintext.strip().encode("utf-8"), aad)
    return VERSION_PREFIX + base64.b64encode(nonce + sealed).decode("ascii")


def open_sealed(kek, sealed, *, aad):
    """Decrypt a stored key. Any tamper, wrong row or wrong KEK raises KeyVaultError."""
    if not isinstance(sealed, str) or not sealed.startswith(VERSION_PREFIX):
        raise KeyVaultError("sealed value has an unknown format")
    if len(kek) != KEY_BYTES:
        raise KeyVaultError("the key-encryption key must be 32 bytes")
    try:
        raw = base64.b64decode(sealed[len(VERSION_PREFIX) :], validate=True)
    except (ValueError, binascii.Error):
        raise KeyVaultError("sealed value is not valid base64") from None
    if len(raw) <= NONCE_BYTES:
        raise KeyVaultError("sealed value is truncated")
    try:
        plaintext = AESGCM(kek).decrypt(raw[:NONCE_BYTES], raw[NONCE_BYTES:], aad)
    except InvalidTag:
        raise KeyVaultError("sealed value failed authentication") from None
    try:
        return plaintext.decode("utf-8")
    except UnicodeDecodeError:
        raise KeyVaultError("sealed value is not text") from None


def last4(key):
    """The only key-derived value any response or log may carry."""
    cleaned = (key or "").strip()
    if len(cleaned) < MIN_KEY_CHARS:
        raise KeyVaultError("a provider key is too short to identify")
    return cleaned[-LAST4_CHARS:]
