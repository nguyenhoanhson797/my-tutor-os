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
from typing import Any, Iterator, Mapping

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

    The record's owner must be the account owning the current turn. A partner
    turn resolves to its human owner, but the reference itself is writable
    workspace data, so entropy alone must not let it name someone else's
    record: a valid reference to another account's record fails closed here
    even though the file exists.
    """
    out = dict(entry)
    block = out.get("credentials")
    if not isinstance(block, dict):
        return out
    owner = str(block.get("owner") or "").strip()
    ref = str(block.get("ref") or "").strip()
    try:
        from mytutoros.multi_user.paths import current_owner_id

        caller_owner = str(current_owner_id() or "").strip()
    except Exception:
        logger.warning("Could not resolve the current owner for a KB credential reference")
        return out
    if not caller_owner or owner != caller_owner:
        logger.warning("Refusing a knowledge-base credential reference owned by another account")
        return out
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


def _inline_row_names(config: Any) -> list[str]:
    if not isinstance(config, dict):
        return []
    entries = config.get("knowledge_bases")
    if not isinstance(entries, dict):
        return []
    return [
        str(name)
        for name, entry in entries.items()
        if isinstance(entry, dict) and _inline_fields(entry)
    ]


def migrate_config_file(config_file: Path, owner_id: str | None) -> tuple[int, int] | None:
    """Move every inline credential in *config_file* into the owner store.

    Returns ``(migrated_rows, remaining_rows)``, or ``None`` when the file
    exists but cannot be read (the caller leaves its marker unset and doctor
    reports it). With no resolvable owner the file is not touched and every
    inline row is reported as remaining, so a sweep never claims a migration
    it could not perform.
    """
    try:
        config = json.loads(config_file.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return (0, 0)
    except (OSError, json.JSONDecodeError):
        logger.warning(
            "Could not read a knowledge-base config for credential migration: %s",
            config_file,
        )
        return None

    rows = _inline_row_names(config)
    if not rows:
        return (0, 0)
    if owner_id is None:
        return (0, len(rows))

    entries = config["knowledge_bases"]
    migrated = 0
    remaining = 0
    for name in rows:
        try:
            stripped = detach_credentials(name, entries[name], owner_id=owner_id)
        except (OSError, ValueError):
            logger.warning(
                "Could not move a connected-KB credential out of %s",
                config_file,
                exc_info=True,
            )
            remaining += 1
            continue
        if stripped != entries[name]:
            entries[name] = stripped
            migrated += 1
    if migrated:
        from mytutoros.services.file_io import atomic_write_json

        atomic_write_json(config_file, config)
    return (migrated, remaining)


def _partner_owner(partner_id: str) -> str | None:
    from mytutoros.multi_user.models import LOCAL_ADMIN_ID

    try:
        from mytutoros.multi_user.partner_access import partner_owner_id

        return partner_owner_id(partner_id) or LOCAL_ADMIN_ID
    except Exception:
        logger.warning(
            "Could not resolve the owner of partner %s for KB credential migration",
            partner_id,
        )
        return None


def _iter_owner_kb_config_files() -> Iterator[tuple[Path, str]]:
    """Yield the admin and every user workspace's ``kb_config.json``."""
    from mytutoros.multi_user import paths
    from mytutoros.multi_user.models import LOCAL_ADMIN_ID

    def _dirs(root: Path) -> list[Path]:
        try:
            return sorted(child for child in root.iterdir() if child.is_dir())
        except OSError:
            return []

    admin = paths.get_admin_path_service()
    admin_config = admin.get_knowledge_bases_root() / "kb_config.json"
    if admin_config.is_file():
        yield admin_config, LOCAL_ADMIN_ID

    for child in _dirs(paths.USERS_ROOT):
        config_file = child / "knowledge_bases" / "kb_config.json"
        if config_file.is_file():
            yield config_file, child.name


def _iter_partner_kb_config_files() -> Iterator[tuple[Path, str | None]]:
    """Yield partner workspace config files, owner resolved when possible.

    Used by the read-only residue scan. The sweep does not migrate these: a
    partner copy is rewritten by ``ensure_partner_workspace`` at the first
    statement of a partner turn, before either turn executor runs, and doing
    it again at startup would only duplicate that path.
    """
    from mytutoros.multi_user import paths

    try:
        partners_root = paths.get_admin_path_service().workspace_root / "partners"
        children = sorted(child for child in partners_root.iterdir() if child.is_dir())
    except OSError:
        children = []

    for child in children:
        config_file = child / "workspace" / "knowledge_bases" / "kb_config.json"
        if config_file.is_file():
            yield config_file, _partner_owner(child.name)


def scan_legacy_credentials() -> list[dict[str, Any]]:
    """Read-only scan: config files that still carry inline credentials.

    Covers owner roots and partner copies. Partner copies are expected to be
    cleaned by the first partner turn; a residue here is reported, not
    rewritten, because the per-turn migration owns that path.
    """
    found: list[dict[str, Any]] = []
    sources = list(_iter_owner_kb_config_files())
    sources.extend(_iter_partner_kb_config_files())
    for config_file, owner in sources:
        try:
            config = json.loads(config_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            found.append({"path": str(config_file), "rows": -1, "owner": owner})
            continue
        rows = _inline_row_names(config)
        if rows:
            found.append({"path": str(config_file), "rows": len(rows), "owner": owner})
    return found


def sweep_legacy_credentials() -> list[dict[str, Any]]:
    """Migrate the admin's and users' pre-upgrade inline credentials.

    Runs at startup so an owner's own rows move to the private store without
    waiting for a reconnect. Partner copies are deliberately not swept: a
    partner turn rewrites its copy on first touch, before either turn executor
    runs, and the residue scan reports any that remain.
    """
    report: list[dict[str, Any]] = []
    for config_file, owner in _iter_owner_kb_config_files():
        result = migrate_config_file(config_file, owner)
        if result is None:
            report.append({"path": str(config_file), "migrated": 0, "remaining": -1})
            continue
        migrated, remaining = result
        if migrated or remaining:
            report.append({"path": str(config_file), "migrated": migrated, "remaining": remaining})
    return report


__all__ = [
    "CREDENTIAL_FIELDS",
    "delete_credentials",
    "detach_credentials",
    "migrate_config_file",
    "new_ref",
    "resolve_credentials",
    "scan_legacy_credentials",
    "store_credentials",
    "sweep_legacy_credentials",
]
