from uuid import uuid4

import pytest

from mytutoros.platform.context import ActorContext
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import actor_for_user, signup


def test_operator_authority_is_reloaded_not_accepted_from_actor(pg_session):
    from mytutoros.platform.admin.service import require_operator

    user, tenant = signup(pg_session, "owner@example.test", "SafePassword123!", "Owner")
    forged = ActorContext(
        user.id,
        tenant.id,
        uuid4(),
        frozenset({"owner"}),
        frozenset({"platform.operator", "catalog.moderate"}),
    )
    with pytest.raises(PlatformError):
        require_operator(pg_session, forged)
    user.is_operator = True
    pg_session.flush()
    current = actor_for_user(pg_session, user.id, tenant.id, forged.session_id)
    require_operator(pg_session, current)
    user.is_operator = False
    pg_session.flush()
    with pytest.raises(PlatformError):
        require_operator(pg_session, current)


def test_product_registration_does_not_collide_with_legacy_admin():
    from mytutoros.platform.admin.router import register as admin
    from mytutoros.platform.catalog.router import register as catalog
    from mytutoros.platform.moderation.router import register as moderation
    from mytutoros.platform.registry import PlatformRegistry
    from mytutoros.platform.reporting.router import register as reporting

    registry = PlatformRegistry()
    for register in (catalog, moderation, admin, reporting):
        register(registry)
    assert ("GET", "/platform-admin/listings/{listing_id}/preview") in registry.routes
    assert ("POST", "/moderation/listings/{listing_id}/appeal") in registry.routes
    assert not any(path.startswith("/admin/users") for _, path in registry.routes)
