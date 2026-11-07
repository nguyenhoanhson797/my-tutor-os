import json
from uuid import uuid4

from mytutoros.platform.assets.service import upload_asset
from mytutoros.platform.context import ActorContext
from mytutoros.platform.identity.service import signup
from mytutoros.platform.operations.staging import StagedObjects
from mytutoros.platform.portability.service import _StagedStorage


def test_upload_and_package_hooks_register_external_key_before_put(pg_factory, tmp_path):
    registry_path = tmp_path / "staged"
    registry_path.touch()
    registry = StagedObjects(registry_path)
    observed = []

    class Storage:
        def put(self, key, data, mime_type):
            records = [json.loads(line) for line in registry_path.read_text().splitlines()]
            assert any(item["key"] == key for item in records)
            observed.append(key)

    with pg_factory() as session:
        user, tenant = signup(
            session, f"{uuid4()}@test.invalid", "synthetic-password-123", "Synthetic"
        )
        actor = ActorContext(
            user.id, tenant.id, uuid4(), frozenset({"owner"}), frozenset({"asset.write"})
        )
        session.info.update(
            platform_storage=Storage(), platform_staged_objects=registry, package_staged_keys=[]
        )
        asset = upload_asset(
            session,
            actor,
            "synthetic.txt",
            "text/plain",
            b"synthetic-private",
            session.info["platform_storage"],
            100,
        )
        package_key = f"packages/{tenant.id}/{user.id}/{uuid4()}.coursepkg"
        _StagedStorage(session, actor).put(package_key, b"synthetic-package", "application/zip")
        assert observed == [asset.object_key, package_key]
        session.rollback()
    # Durable staging survives the failed PG transaction.
    assert len(registry_path.read_text().splitlines()) == 2
