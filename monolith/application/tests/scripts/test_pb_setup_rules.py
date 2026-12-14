"""PocketBase bootstrap must not publish collections to the world (audit #52/#97).

Empty-string API rules make a PocketBase collection publicly readable/writable
by anyone who can reach the port; ``null`` rules lock it to superusers. The
backend connects with an admin-authenticated (superuser) client, which bypasses
collection rules, so locking the rules down does not affect the application —
it only closes the unauthenticated direct-REST path. The prod compose file
must likewise bind the PocketBase port to loopback, like its sibling.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import SimpleNamespace

APP_ROOT = Path(__file__).resolve().parents[2]
RULE_FIELDS = ("listRule", "viewRule", "createRule", "updateRule", "deleteRule")


def _load_pb_setup():
    spec = importlib.util.spec_from_file_location(
        "pb_setup_under_test", APP_ROOT / "scripts" / "pb_setup.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class _FakeCollections:
    def __init__(self, records):
        self.records = list(records)
        self.created: list[dict] = []
        self.updated: list[tuple[str, dict]] = []

    def get_full_list(self):
        return list(self.records)

    def create(self, schema):
        self.created.append(schema)

    def update(self, record_id, payload):
        self.updated.append((record_id, payload))


class _FakeCollectionHandle:
    def get_full_list(self):
        return []


class _FakePB:
    def __init__(self, records=()):
        self.collections = _FakeCollections(records)

    def collection(self, name):
        return _FakeCollectionHandle()


def _run_main(monkeypatch, pb):
    module = _load_pb_setup()
    monkeypatch.setattr(module, "_require_env", lambda: None)
    monkeypatch.setattr(module, "_get_client", lambda: pb)
    module.main()
    return pb


def _record_from_payload(payload: dict, rules):
    return SimpleNamespace(
        id=f"col-{payload['name']}",
        name=payload["name"],
        schema=[dict(field) for field in payload["schema"]],
        indexes=list(payload.get("indexes", [])),
        **{field: rules for field in RULE_FIELDS},
    )


def _created_payloads(monkeypatch) -> list[dict]:
    pb = _run_main(monkeypatch, _FakePB())
    return pb.collections.created


def test_new_collections_use_admin_only_rules(monkeypatch) -> None:
    created = _created_payloads(monkeypatch)

    assert {payload["name"] for payload in created} == {
        "sessions",
        "messages",
        "turns",
        "turn_events",
        "knowledge_bases",
    }
    for payload in created:
        for field in RULE_FIELDS:
            assert payload[field] is None, (payload["name"], field)


def test_existing_collections_rules_are_locked_down_on_sync(monkeypatch) -> None:
    payloads = _created_payloads(monkeypatch)
    records = [_record_from_payload(payload, rules="") for payload in payloads]
    pb = _run_main(monkeypatch, _FakePB(records))

    for record in records:
        updates = [payload for rid, payload in pb.collections.updated if rid == record.id]
        assert updates, record.name
        merged = {}
        for update in updates:
            merged.update(update)
        for field in RULE_FIELDS:
            assert merged[field] is None, (record.name, field)


def test_sync_is_idempotent_when_rules_already_locked(monkeypatch) -> None:
    payloads = _created_payloads(monkeypatch)
    records = [_record_from_payload(payload, rules=None) for payload in payloads]
    pb = _run_main(monkeypatch, _FakePB(records))

    assert pb.collections.updated == []


def test_prod_compose_binds_pocketbase_to_loopback() -> None:
    text = (APP_ROOT / "docker-compose.yml").read_text(encoding="utf-8")

    assert '"127.0.0.1:${MYTUTOROS_DOCKER_POCKETBASE_PORT:-8090}:8090"' in text
    assert '"${MYTUTOROS_DOCKER_POCKETBASE_PORT:-8090}:8090"' not in text
