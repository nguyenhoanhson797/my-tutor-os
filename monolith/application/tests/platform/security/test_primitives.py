from uuid import uuid4

from fastapi import APIRouter
import pytest


def test_unknown_resource_and_duplicate_route_are_not_registered():
    from mytutoros.platform.registry import PlatformRegistry

    registry = PlatformRegistry()
    first, second = APIRouter(), APIRouter()
    first.add_api_route("/test", lambda: {}, methods=["GET"])
    second.add_api_route("/test", lambda: {}, methods=["GET"])
    registry.register_domain("first", first, {}, {})
    with pytest.raises(ValueError):
        registry.register_domain("second", second, {}, {})
    assert "second" not in registry.domains


def test_password_and_csrf_secret_verification_reject_wrong_values():
    from mytutoros.platform.identity.security import digest, hash_password, verify_password

    hashed = hash_password("a valid long password")
    assert verify_password("a valid long password", hashed)
    assert not verify_password("a different password", hashed)
    assert digest("csrf-one") != digest("csrf-two")


def test_product_database_rejects_sqlite():
    from mytutoros.platform.database import make_engine

    with pytest.raises(ValueError):
        make_engine("sqlite:///:memory:")


def test_resource_identity_is_immutable():
    from dataclasses import FrozenInstanceError

    from mytutoros.platform.context import ResourceRef

    resource = ResourceRef("note", uuid4(), uuid4(), uuid4())
    with pytest.raises(FrozenInstanceError):
        resource.tenant_id = uuid4()
