"""First-run install registration, with every secret sealed at rest.

A public installer cannot ship with an install id and secret listed in
``RELAY_INSTALLS``. An installed app instead generates its own pair once and
POSTs it to ``/v1/installs/register``; the relay keeps
``install_id -> sealed secret`` in a JSON file (``RELAY_STATE_PATH``) and never
stores a usable secret there.

Sealing is AES-GCM with a 32-byte key derived by HKDF-SHA256 from
``RELAY_REGISTRY_KEY``. The per-file random salt is stored beside the entries,
and the install id is the AES-GCM associated data, so an entry cannot be moved
to another install id.

Fail closed:

- ``RELAY_STATE_PATH`` set but unreadable, corrupt, or sealed with another key
  -> ``ConfigError`` at startup (the variable is named, never a value);
- ``RELAY_STATE_PATH`` without ``RELAY_REGISTRY_KEY`` (or the reverse) ->
  ``ConfigError`` at startup;
- a state file that cannot be written -> ``RegistryError``, and the in-memory
  entry is rolled back so memory and disk never disagree.
"""

from __future__ import annotations

import base64
import hmac
import json
import logging
import os
import re
import secrets
import tempfile
import threading
from pathlib import Path

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .config import ConfigError

REGISTRATION_FIELDS = ("install_id", "install_secret")
# Mirrors canonical.py: the install id becomes the signed field on every send.
INSTALL_ID_PATTERN = re.compile(r"[A-Za-z0-9._-]{8,100}\Z", re.ASCII)
INSTALL_SECRET_PATTERN = re.compile(r"[A-Za-z0-9_-]{32,256}\Z", re.ASCII)
STATE_VERSION = 1
SALT_BYTES = 16
NONCE_BYTES = 12
KEY_BYTES = 32
HKDF_INFO = b"relay-install-secret-v1"
FILE_MODE = 0o600
DIR_MODE = 0o700

CREATED = "created"
DUPLICATE = "duplicate"
CONFLICT = "conflict"
FULL = "full"
LOGGER_NAME = "relay.registry"


class InvalidRegistration(ValueError):
    """The registration body is not exactly the two documented fields."""


class RegistryError(RuntimeError):
    """The registry could not persist or read an entry at run time."""


def parse_registration(raw: bytes) -> tuple[str, str]:
    """Parse the exact two-field body; never returns extra fields."""
    if not raw:
        raise InvalidRegistration("empty body")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise InvalidRegistration("body must be UTF-8") from exc

    def _no_duplicates(pairs: list[tuple[str, object]]) -> dict[str, object]:
        seen: dict[str, object] = {}
        for key, value in pairs:
            if key in seen:
                raise InvalidRegistration("duplicate key")
            seen[key] = value
        return seen

    def _reject_constant(_value: str) -> object:
        raise InvalidRegistration("non-finite number")

    try:
        data = json.loads(
            text, object_pairs_hook=_no_duplicates, parse_constant=_reject_constant
        )
    except json.JSONDecodeError as exc:
        raise InvalidRegistration("body must be a JSON object") from exc
    if not isinstance(data, dict):
        raise InvalidRegistration("body must be a JSON object")
    if set(data) != set(REGISTRATION_FIELDS):
        raise InvalidRegistration("body must hold exactly the documented fields")

    install_id = data["install_id"]
    install_secret = data["install_secret"]
    if not isinstance(install_id, str) or not INSTALL_ID_PATTERN.match(install_id):
        raise InvalidRegistration("install_id is malformed")
    if not isinstance(install_secret, str) or not INSTALL_SECRET_PATTERN.match(
        install_secret
    ):
        raise InvalidRegistration("install_secret is malformed")
    return install_id, install_secret


def _b64encode(value: bytes) -> str:
    return base64.b64encode(value).decode("ascii")


def _b64decode(value: object) -> bytes:
    if not isinstance(value, str) or not value:
        raise ValueError("not base64 text")
    return base64.b64decode(value.encode("ascii"), validate=True)


class InstallRegistry:
    """``install_id -> sealed secret`` persisted to one JSON file."""

    def __init__(self, path: str | Path, registry_key: str, max_installs: int = 1000):
        if not registry_key:
            raise ConfigError("RELAY_REGISTRY_KEY is required for install registration")
        self.path = Path(path)
        self.max_installs = max_installs
        self._key_material = registry_key.encode("utf-8")
        self._lock = threading.Lock()
        self._log = logging.getLogger(LOGGER_NAME)
        self._entries: dict[str, str] = {}
        self._salt = secrets.token_bytes(SALT_BYTES)
        self._key = self._derive_key()
        self._load()

    @classmethod
    def from_settings(cls, settings) -> InstallRegistry | None:
        if not settings.state_path:
            return None
        return cls(
            settings.state_path, settings.registry_key, settings.registry_max_installs
        )

    def _derive_key(self) -> bytes:
        return HKDF(
            algorithm=hashes.SHA256(),
            length=KEY_BYTES,
            salt=self._salt,
            info=HKDF_INFO,
        ).derive(self._key_material)

    def _seal(self, install_id: str, secret: str) -> str:
        nonce = os.urandom(NONCE_BYTES)
        ciphertext = AESGCM(self._key).encrypt(
            nonce, secret.encode("utf-8"), install_id.encode("utf-8")
        )
        return _b64encode(nonce + ciphertext)

    def _open(self, install_id: str, sealed: str) -> str:
        blob = _b64decode(sealed)
        if len(blob) <= NONCE_BYTES:
            raise ValueError("sealed secret is too short")
        plaintext = AESGCM(self._key).decrypt(
            blob[:NONCE_BYTES], blob[NONCE_BYTES:], install_id.encode("utf-8")
        )
        return plaintext.decode("utf-8")

    def _fail(self, reason: str) -> None:
        """One operational line, then refuse to start. Never the file contents."""
        self._log.error(
            "mail_relay registry: state file %s %s; refusing to start",
            self.path,
            reason,
        )
        raise ConfigError(
            f"RELAY_STATE_PATH cannot be used: {reason} (see the log)"
        ) from None

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            raw = self.path.read_bytes()
        except OSError:
            self._fail("is unreadable")
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            # Deliberately not chained: a parser exception can carry document
            # text, and the file holds sealed secrets.
            self._fail("is not valid JSON")
        if not isinstance(data, dict):
            self._fail("is not a JSON object")
        if data.get("version") != STATE_VERSION:
            self._fail("has an unsupported version")
        try:
            salt = _b64decode(data.get("salt"))
        except (ValueError, UnicodeDecodeError):
            self._fail("has a missing or invalid salt")
        if len(salt) < 8:
            self._fail("has a missing or invalid salt")
        installs = data.get("installs")
        if not isinstance(installs, dict):
            self._fail("has a missing or invalid installs map")
        entries: dict[str, str] = {}
        for install_id, sealed in installs.items():
            if not isinstance(install_id, str) or not isinstance(sealed, str):
                self._fail("has an install entry that is not text")
            entries[install_id] = sealed

        self._salt = salt
        self._key = self._derive_key()
        # Prove the whole file opens with this key now, not on the first send:
        # a rotated RELAY_REGISTRY_KEY must fail closed at startup.
        for install_id, sealed in entries.items():
            try:
                self._open(install_id, sealed)
            except (InvalidTag, ValueError, UnicodeDecodeError):
                # The id is not secret, but it is never logged in clear either.
                self._fail("cannot be opened with RELAY_REGISTRY_KEY")
        self._entries = entries

    def _write(self) -> None:
        payload = json.dumps(
            {
                "version": STATE_VERSION,
                "salt": _b64encode(self._salt),
                "installs": dict(sorted(self._entries.items())),
            },
            sort_keys=True,
            separators=(",", ":"),
        )
        directory = self.path.parent
        directory.mkdir(parents=True, exist_ok=True, mode=DIR_MODE)
        fd, temporary = tempfile.mkstemp(
            dir=directory, prefix=".relay-registry-", suffix=".tmp"
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(payload)
                handle.flush()
                os.fsync(handle.fileno())
            os.chmod(temporary, FILE_MODE)
            os.replace(temporary, self.path)
        except OSError:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise
        # Make the rename itself durable where the platform allows it.
        try:
            descriptor = os.open(directory, os.O_RDONLY)
        except OSError:
            return
        try:
            os.fsync(descriptor)
        except OSError:
            pass
        finally:
            os.close(descriptor)

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)

    def get(self, install_id: str) -> str | None:
        with self._lock:
            sealed = self._entries.get(install_id)
            if sealed is None:
                return None
            try:
                return self._open(install_id, sealed)
            except (InvalidTag, ValueError, UnicodeDecodeError):
                # The file changed under us after load; treat it as unknown
                # rather than answering with a half-trusted value.
                return None

    def classify(self, install_id: str, secret: str) -> str:
        """``created`` for a fresh id, else ``duplicate`` or ``conflict``."""
        with self._lock:
            sealed = self._entries.get(install_id)
            if sealed is None:
                return CREATED
            try:
                stored = self._open(install_id, sealed)
            except (InvalidTag, ValueError, UnicodeDecodeError):
                return CONFLICT
            if hmac.compare_digest(stored.encode("utf-8"), secret.encode("utf-8")):
                return DUPLICATE
            return CONFLICT

    def add(self, install_id: str, secret: str) -> str:
        """Persist a new entry. Returns ``created``, ``duplicate``, ``conflict`` or ``full``."""
        with self._lock:
            sealed = self._entries.get(install_id)
            if sealed is not None:
                try:
                    stored = self._open(install_id, sealed)
                except (InvalidTag, ValueError, UnicodeDecodeError):
                    return CONFLICT
                if hmac.compare_digest(stored.encode("utf-8"), secret.encode("utf-8")):
                    return DUPLICATE
                return CONFLICT
            if len(self._entries) >= self.max_installs:
                return FULL
            self._entries[install_id] = self._seal(install_id, secret)
            try:
                self._write()
            except OSError as exc:
                del self._entries[install_id]
                raise RegistryError("RELAY_STATE_PATH cannot be written") from exc
            return CREATED
