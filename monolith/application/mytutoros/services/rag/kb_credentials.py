"""Owner-private storage for connected knowledge-base credentials.

A connected KB (Tencent IMA, WeKnora, a LightRAG server) is a pointer row in
``kb_config.json``. Some of those rows carry a credential - ``api_key`` and, for
IMA, ``client_id`` - and a row that carries one must never be copied into
another workspace. Partner provisioning used to copy the whole row, so a
partner turn could read the owner's key from its own workspace (audit #58).

The row now keeps only an opaque reference::

    "credentials": {"owner": "<owner id>", "ref": "kc_..."}

and the value lives under the owner's private secrets directory
(``data/system/user-secrets/<owner>/private/knowledge-bases/<ref>.json``, mode
0600). That branch of the tree is never mounted into the sandbox runner, which
is the same rule the Codex and GitHub Copilot OAuth stores follow; no workspace
- the partner's own or an ordinary user's - ever holds the value.

Resolution happens at retrieval time, server-side, through
:func:`resolve_credentials`; the retrieval pipelines still receive a plain
``api_key``/``client_id`` in the entry they already parse. A missing or
tampered reference yields no credentials, so the pipeline fails closed with its
own "not configured" error instead of making an unauthenticated request.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
import re
import secrets
from typing import Any, Mapping

logger = logging.getLogger(__name__)

#: Fields a connected-KB row treats as credentials. Everything else in the row
#: (server URL, library id, search mode) is a pointer and safe to copy.
CREDENTIAL_FIELDS: tuple[str, ...] = ("client_id", "api_key")

STORE_DIRNAME = "knowledge-bases"
RECORD_VERSION = 1
REF_PREFIX = "kc_"
_REF_RE = re.compile(r"^kc_[A-Za-z0-9_-]{16,64}$")
_OWNER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$")


def _valid_owner(owner: str) -> bool:
    return bool(owner) and owner not in {".", ".."} and bool(_OWNER_RE.match(owner))


def _store_root(owner: str, *, create: bool) -> Path:
    from mytutoros.multi_user import paths

    if create:
        return paths.owner_secrets_dir(owner) / "private" / STORE_DIRNAME
    return paths.SYSTEM_ROOT / paths.USER_SECRETS_DIRNAME / owner / "private" / STORE_DIRNAME


def _record_path(owner: str, ref: str, *, create: bool = False) -> Path | None:
    """The record for *ref*, or ``None`` when the reference is not safe.

    ``owner`` and ``ref`` both arrive from a JSON file that a model-driven
    workspace can write, so neither may be used as a path component unchecked.
    Reads do not create the owner directory: an unknown owner must not be able
    to make directories merely by naming one.
    """
    if not _valid_owner(owner) or not _REF_RE.match(ref or ""):
        return None
    return _store_root(owner, create=create) / f"{ref}.json"


def new_ref() -> str:
    return REF_PREFIX + secrets.token_urlsafe(24)


def _inline_fields(entry: Mapping[str, Any]) -> dict[str, str]:
    fields: dict[str, str] = {}
    for field in CREDENTIAL_FIELDS:
        value = str(entry.get(field) or "").strip()
        if value:
            fields[field] = value
    return fields


def store_credentials(
    name: str,
    fields: Mapping[str, str],
    *,
    owner_id: str | None = None,
    ref: str | None = None,
) -> dict[str, str]:
    """Write a credential record and return the reference block.

    The record is plain JSON with owner-only mode, matching the per-owner OAuth
    stores; it is not mounted into the sandbox. ``ref`` is reused when the
    caller is refreshing a record that already exists.
    """
    from mytutoros.multi_user.paths import current_owner_id
    from mytutoros.utils.secret_files import ensure_private_directory, write_secret_text

    owner = owner_id or current_owner_id()
    if not _valid_owner(owner):
        raise ValueError("Knowledge base owner id is not a safe path component")
    if ref is None or not _REF_RE.match(ref):
        ref = new_ref()

    clean = {
        field: str(fields[field]).strip()
        for field in CREDENTIAL_FIELDS
        if str(fields.get(field) or "").strip()
    }
    if not clean:
        raise ValueError("No credentials to store")

    root = _store_root(owner, create=True)
    ensure_private_directory(root)
    write_secret_text(
        root / f"{ref}.json",
        json.dumps(
            {"schema_version": RECORD_VERSION, "name": str(name), "fields": clean},
            ensure_ascii=False,
        ),
    )
    return {"owner": owner, "ref": ref}


def detach_credentials(
    name: str,
    entry: Mapping[str, Any],
    *,
    owner_id: str | None = None,
) -> dict[str, Any]:
    """Move inline credential fields into the private store.

    Returns a copy of *entry* with the credential fields replaced by a
    reference block. Entries that already carry only a reference are returned
    unchanged. Inline fields win when both are present: they are what the old
    code actually used.
    """
    out = dict(entry)
    fields = _inline_fields(out)
    if not fields:
        return out
    out["credentials"] = store_credentials(name, fields, owner_id=owner_id)
    for field in fields:
        out.pop(field, None)
    return out


def _load_record(owner: str, ref: str, expected_name: str) -> dict[str, str]:
    path = _record_path(owner, ref)
    if path is None:
        logger.warning("Ignoring an unsafe knowledge-base credential reference")
        return {}
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        logger.warning("Knowledge-base credential record is unreadable: %s", ref)
        return {}
    if not isinstance(payload, dict) or payload.get("schema_version") != RECORD_VERSION:
        logger.warning("Knowledge-base credential record has an unknown format: %s", ref)
        return {}
    if str(payload.get("name") or "") != expected_name:
        logger.warning("Knowledge-base credential record does not match the entry: %s", ref)
        return {}
    fields = payload.get("fields")
    if not isinstance(fields, dict):
        return {}
    return {
        field: str(fields[field]).strip()
        for field in CREDENTIAL_FIELDS
        if str(fields.get(field) or "").strip()
    }


def resolve_credentials(name: str, entry: Mapping[str, Any]) -> dict[str, Any]:
    """Return *entry* with its referenced credentials filled in.

    Inline fields, if a legacy row still has them, win over the reference. A
    reference that cannot be resolved leaves the entry without credentials;
    callers keep their existing "not configured" behaviour.
    """
    out = dict(entry)
    block = out.get("credentials")
    if not isinstance(block, dict):
        return out
    owner = str(block.get("owner") or "").strip()
    ref = str(block.get("ref") or "").strip()
    record = _load_record(owner, ref, str(name))
    for field, value in record.items():
        out.setdefault(field, value)
    return out


def delete_credentials(block: Any) -> bool:
    """Remove the record a reference points at. Best-effort."""
    if not isinstance(block, dict):
        return False
    path = _record_path(str(block.get("owner") or ""), str(block.get("ref") or ""))
    if path is None:
        return False
    try:
        path.unlink()
    except FileNotFoundError:
        return False
    except OSError:
        logger.warning("Could not remove a knowledge-base credential record", exc_info=True)
        return False
    return True


__all__ = [
    "CREDENTIAL_FIELDS",
    "delete_credentials",
    "detach_credentials",
    "new_ref",
    "resolve_credentials",
    "store_credentials",
]
