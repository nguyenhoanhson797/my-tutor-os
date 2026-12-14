"""Connected-KB credentials never enter a partner workspace.

Audit #58: provisioning a connected knowledge base copied its whole
``kb_config.json`` row, including ``api_key`` (and IMA's ``client_id``), into
``data/partners/<id>/workspace/knowledge_bases/kb_config.json``. A partner turn
runs as a synthetic user whose workspace that file sits in, so partner exec
could read the owner's credential with a relative path.

The fix keeps the credential in the owner's private secrets store and copies
only an opaque reference. These tests assert the observable boundary: no
credential text in any workspace file, a reference in the partner row, and the
credential injected server-side at retrieval time.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import stat

import pytest

from mytutoros.knowledge.manager import KnowledgeBaseManager
from mytutoros.multi_user.paths import get_owner_secrets_dir
from mytutoros.services.partners.workspace import (
    ensure_partner_workspace,
    provision_assets,
    remove_asset,
)
from mytutoros.services.rag.pipelines.weknora.config import (
    WeKnoraNotConfiguredError,
    config_from_entry,
)
from mytutoros.services.rag.provider_binding import load_kb_config_entry

WEKNORA_KEY = "owner-secret-weknora-key"
IMA_CLIENT = "owner-ima-client-id"
IMA_KEY = "owner-ima-secret-key"
LIGHTRAG_KEY = "owner-lightrag-secret-key"


def _admin_manager(admin_root: Path) -> KnowledgeBaseManager:
    return KnowledgeBaseManager(base_dir=str(admin_root / "knowledge_bases"))


def _partner_kb_root(partners_root: Path, partner_id: str = "ada") -> Path:
    return partners_root / partner_id / "workspace" / "knowledge_bases"


def _partner_entry(partners_root: Path, name: str = "wiki") -> dict:
    raw = (_partner_kb_root(partners_root) / "kb_config.json").read_text(encoding="utf-8")
    return json.loads(raw)["knowledge_bases"][name]


def _record_files() -> list[Path]:
    root = get_owner_secrets_dir() / "private" / "knowledge-bases"
    return sorted(root.glob("kc_*.json")) if root.is_dir() else []


def _seed_weknora(admin_root: Path) -> KnowledgeBaseManager:
    manager = _admin_manager(admin_root)
    manager.register_weknora_kb("wiki", "http://localhost:8080", WEKNORA_KEY, "kb-1")
    return manager


def test_provisioning_copies_a_reference_not_the_credential(partners_root) -> None:
    admin_root = partners_root.parent
    _seed_weknora(admin_root)

    report = provision_assets("ada", knowledge_bases=["wiki"])

    assert report["errors"] == []
    raw = (_partner_kb_root(partners_root) / "kb_config.json").read_text(encoding="utf-8")
    assert WEKNORA_KEY not in raw
    entry = _partner_entry(partners_root)
    assert "api_key" not in entry
    assert entry["credentials"]["ref"].startswith("kc_")
    assert entry["server_url"] == "http://localhost:8080"
    assert entry["knowledge_base_id"] == "kb-1"


def test_partner_retrieval_injects_the_owner_credential_server_side(partners_root) -> None:
    admin_root = partners_root.parent
    _seed_weknora(admin_root)
    provision_assets("ada", knowledge_bases=["wiki"])

    resolved = load_kb_config_entry(_partner_kb_root(partners_root), "wiki")

    assert resolved["api_key"] == WEKNORA_KEY
    assert config_from_entry(resolved).api_key == WEKNORA_KEY


def test_the_owner_row_keeps_no_plaintext_credential_either(partners_root) -> None:
    admin_root = partners_root.parent
    manager = _seed_weknora(admin_root)

    raw = (admin_root / "knowledge_bases" / "kb_config.json").read_text(encoding="utf-8")

    assert WEKNORA_KEY not in raw
    entry = manager.get_kb_entry("wiki")
    assert entry is not None
    assert "api_key" not in entry
    assert entry["credentials"]["ref"].startswith("kc_")
    assert load_kb_config_entry(manager.base_dir, "wiki")["api_key"] == WEKNORA_KEY


def test_the_record_lives_under_the_owner_secrets_tree(partners_root) -> None:
    admin_root = partners_root.parent
    manager = _seed_weknora(admin_root)
    provision_assets("ada", knowledge_bases=["wiki"])

    records = _record_files()
    assert len(records) == 1
    record = json.loads(records[0].read_text(encoding="utf-8"))
    assert record["fields"]["api_key"] == WEKNORA_KEY
    assert str(partners_root) not in str(records[0])
    assert str(admin_root / "knowledge_bases") not in str(records[0])
    if os.name != "nt":
        assert stat.S_IMODE(records[0].stat().st_mode) == 0o600

    # The same reference is what the partner row points at, and the manager is
    # still the owner's own row.
    assert manager.get_kb_entry("wiki")["credentials"]["ref"] == (records[0].stem)


def test_ima_client_id_and_api_key_travel_the_same_way(partners_root) -> None:
    admin_root = partners_root.parent
    manager = _admin_manager(admin_root)
    manager.register_ima_kb("ima-docs", IMA_CLIENT, IMA_KEY, "lib-1")

    provision_assets("ada", knowledge_bases=["ima-docs"])

    raw = (_partner_kb_root(partners_root) / "kb_config.json").read_text(encoding="utf-8")
    assert IMA_CLIENT not in raw
    assert IMA_KEY not in raw
    entry = _partner_entry(partners_root, "ima-docs")
    assert "client_id" not in entry
    assert "api_key" not in entry

    resolved = load_kb_config_entry(_partner_kb_root(partners_root), "ima-docs")
    assert resolved["client_id"] == IMA_CLIENT
    assert resolved["api_key"] == IMA_KEY


def test_lightrag_server_key_travels_the_same_way(partners_root) -> None:
    admin_root = partners_root.parent
    manager = _admin_manager(admin_root)
    manager.register_lightrag_server_kb("remote", "http://localhost:9621", api_key=LIGHTRAG_KEY)

    provision_assets("ada", knowledge_bases=["remote"])

    raw = (_partner_kb_root(partners_root) / "kb_config.json").read_text(encoding="utf-8")
    assert LIGHTRAG_KEY not in raw
    resolved = load_kb_config_entry(_partner_kb_root(partners_root), "remote")
    assert resolved["api_key"] == LIGHTRAG_KEY


def test_a_legacy_plaintext_partner_copy_is_sanitized_on_touch(partners_root) -> None:
    """Rows written before the fix must not keep leaking on upgraded installs."""
    kb_root = _partner_kb_root(partners_root, "legacy")
    kb_root.mkdir(parents=True)
    (kb_root / "kb_config.json").write_text(
        json.dumps(
            {
                "knowledge_bases": {
                    "wiki": {
                        "path": "wiki",
                        "type": "weknora",
                        "rag_provider": "weknora",
                        "server_url": "http://localhost:8080",
                        "knowledge_base_id": "kb-1",
                        "api_key": "legacy-copied-key",
                    }
                }
            }
        ),
        encoding="utf-8",
    )

    ensure_partner_workspace("legacy")

    raw = (kb_root / "kb_config.json").read_text(encoding="utf-8")
    assert "legacy-copied-key" not in raw
    resolved = load_kb_config_entry(kb_root, "wiki")
    assert resolved["api_key"] == "legacy-copied-key"


def test_removing_the_partner_copy_does_not_touch_the_owner_credential(partners_root) -> None:
    admin_root = partners_root.parent
    manager = _seed_weknora(admin_root)
    provision_assets("ada", knowledge_bases=["wiki"])
    records = _record_files()
    assert records

    assert remove_asset("ada", "knowledge_base", "wiki") is True

    assert _record_files() == records
    assert load_kb_config_entry(manager.base_dir, "wiki")["api_key"] == WEKNORA_KEY


def test_deleting_the_source_removes_the_record_and_partner_fails_closed(partners_root) -> None:
    admin_root = partners_root.parent
    manager = _seed_weknora(admin_root)
    provision_assets("ada", knowledge_bases=["wiki"])
    assert _record_files()

    assert manager.delete_knowledge_base("wiki", confirm=True) is True

    assert _record_files() == []
    resolved = load_kb_config_entry(_partner_kb_root(partners_root), "wiki")
    assert "api_key" not in resolved
    with pytest.raises(WeKnoraNotConfiguredError):
        config_from_entry(resolved)


def test_a_tampered_reference_never_reaches_another_owner(partners_root) -> None:
    kb_root = _partner_kb_root(partners_root, "tampered")
    kb_root.mkdir(parents=True)
    (kb_root / "kb_config.json").write_text(
        json.dumps(
            {
                "knowledge_bases": {
                    "wiki": {
                        "path": "wiki",
                        "type": "weknora",
                        "rag_provider": "weknora",
                        "server_url": "http://localhost:8080",
                        "knowledge_base_id": "kb-1",
                        "credentials": {"owner": "../escape", "ref": "kc_" + "a" * 24},
                    }
                }
            }
        ),
        encoding="utf-8",
    )

    resolved = load_kb_config_entry(kb_root, "wiki")

    assert "api_key" not in resolved
    with pytest.raises(WeKnoraNotConfiguredError):
        config_from_entry(resolved)


def test_a_reference_whose_record_is_gone_fails_closed(partners_root) -> None:
    admin_root = partners_root.parent
    _seed_weknora(admin_root)
    provision_assets("ada", knowledge_bases=["wiki"])
    for record in _record_files():
        record.unlink()

    resolved = load_kb_config_entry(_partner_kb_root(partners_root), "wiki")

    assert "api_key" not in resolved
    with pytest.raises(WeKnoraNotConfiguredError):
        config_from_entry(resolved)


def test_a_valid_reference_to_another_owners_record_fails_closed(partners_root) -> None:
    """Entropy is not the boundary: the record owner must be the caller's owner."""
    from mytutoros.services.rag.kb_credentials import store_credentials

    block = store_credentials("wiki", {"api_key": "another-owners-key"}, owner_id="u_other")
    kb_root = _partner_kb_root(partners_root, "foreign")
    kb_root.mkdir(parents=True)
    (kb_root / "kb_config.json").write_text(
        json.dumps(
            {
                "knowledge_bases": {
                    "wiki": {
                        "path": "wiki",
                        "type": "weknora",
                        "rag_provider": "weknora",
                        "server_url": "http://localhost:8080",
                        "knowledge_base_id": "kb-1",
                        "credentials": block,
                    }
                }
            }
        ),
        encoding="utf-8",
    )

    resolved = load_kb_config_entry(kb_root, "wiki")

    assert "api_key" not in resolved
    with pytest.raises(WeKnoraNotConfiguredError):
        config_from_entry(resolved)


def _write_inline_kb(config_file: Path, key: str) -> None:
    config_file.parent.mkdir(parents=True, exist_ok=True)
    config_file.write_text(
        json.dumps(
            {
                "knowledge_bases": {
                    "wiki": {
                        "path": "wiki",
                        "type": "weknora",
                        "rag_provider": "weknora",
                        "server_url": "http://localhost:8080",
                        "knowledge_base_id": "kb-1",
                        "api_key": key,
                    }
                }
            }
        ),
        encoding="utf-8",
    )


def test_the_residue_scan_reports_a_partner_copy_without_rewriting_it(
    partners_root, monkeypatch
) -> None:
    """Partner copies stay on the per-turn path; the scan only reports them."""
    from mytutoros.services.rag.kb_credentials import (
        scan_legacy_credentials,
        sweep_legacy_credentials,
    )

    monkeypatch.setattr("mytutoros.multi_user.partner_access.partner_owner_id", lambda _pid: "")
    kb_root = _partner_kb_root(partners_root, "dormant")
    config_file = kb_root / "kb_config.json"
    _write_inline_kb(config_file, "dormant-legacy-key")

    sweep_legacy_credentials()

    assert "dormant-legacy-key" in config_file.read_text(encoding="utf-8")
    reported = scan_legacy_credentials()
    assert any(
        Path(item["path"]).parts[-4:]
        == ("dormant", "workspace", "knowledge_bases", "kb_config.json")
        for item in reported
    )


def test_the_startup_sweep_migrates_the_owners_own_row(partners_root) -> None:
    from mytutoros.services.rag.kb_credentials import sweep_legacy_credentials

    admin_root = partners_root.parent
    config_file = admin_root / "knowledge_bases" / "kb_config.json"
    _write_inline_kb(config_file, "admin-legacy-key")

    sweep_legacy_credentials()

    raw = config_file.read_text(encoding="utf-8")
    assert "admin-legacy-key" not in raw
    assert (
        load_kb_config_entry(admin_root / "knowledge_bases", "wiki")["api_key"]
        == "admin-legacy-key"
    )


def test_the_startup_sweep_migrates_a_users_row_under_that_user(partners_root) -> None:
    from mytutoros.services.rag.kb_credentials import sweep_legacy_credentials

    admin_root = partners_root.parent
    kb_root = admin_root / "users" / "u_bob" / "knowledge_bases"
    config_file = kb_root / "kb_config.json"
    _write_inline_kb(config_file, "bob-legacy-key")

    sweep_legacy_credentials()

    assert "bob-legacy-key" not in config_file.read_text(encoding="utf-8")
    records = list(
        (admin_root / "system" / "user-secrets" / "u_bob" / "private" / "knowledge-bases").glob(
            "kc_*.json"
        )
    )
    assert len(records) == 1
    assert json.loads(records[0].read_text(encoding="utf-8"))["fields"]["api_key"] == (
        "bob-legacy-key"
    )
    # The admin context is a different owner: it must not resolve bob's record.
    assert "api_key" not in load_kb_config_entry(kb_root, "wiki")


def test_the_sweep_is_idempotent_and_reports_an_unresolvable_owner(partners_root) -> None:
    from mytutoros.services.rag.kb_credentials import (
        scan_legacy_credentials,
        sweep_legacy_credentials,
    )

    admin_root = partners_root.parent
    bad_root = admin_root / "users" / "!!bad" / "knowledge_bases"
    bad_config = bad_root / "kb_config.json"
    _write_inline_kb(bad_config, "orphan-key")

    report = sweep_legacy_credentials()

    assert any(item["remaining"] == 1 for item in report)
    assert "orphan-key" in bad_config.read_text(encoding="utf-8")
    reported = scan_legacy_credentials()
    assert any(
        Path(item["path"]).parts[-3:] == ("!!bad", "knowledge_bases", "kb_config.json")
        for item in reported
    )

    owner_config = admin_root / "knowledge_bases" / "kb_config.json"
    _write_inline_kb(owner_config, "admin-key")
    first = sweep_legacy_credentials()
    second = sweep_legacy_credentials()

    assert any(item["migrated"] == 1 for item in first)
    assert not any(item.get("migrated") for item in second)
    assert "admin-key" not in owner_config.read_text(encoding="utf-8")


def test_doctor_reports_remaining_inline_credentials_without_the_value(
    partners_root, monkeypatch
) -> None:
    from mytutoros.services.doctor import _kb_credentials_check

    monkeypatch.setattr("mytutoros.multi_user.partner_access.partner_owner_id", lambda _pid: "")
    kb_root = _partner_kb_root(partners_root, "leftover")
    _write_inline_kb(kb_root / "kb_config.json", "leftover-key")

    check = _kb_credentials_check()

    assert check.status == "fail"
    assert "kb_config.json" in check.detail
    assert "leftover-key" not in check.detail
