from uuid import uuid4

from fastapi import APIRouter
import pytest
from sqlalchemy import select

from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, utcnow
from mytutoros.platform.identity.service import create_session, resolve_actor, signup
from mytutoros.platform.permissions import authorize

pytestmark = pytest.mark.integration


def test_cross_personal_workspace_explicit_grant_cannot_leak_private_notes(pg_session):
    session = pg_session
    owner, source = signup(session, "owner@example.test", "a valid long password", "Owner")
    learner, target = signup(session, "learner@example.test", "a valid long password", "Learner")
    record, token = create_session(session, learner, target)
    actor = resolve_actor(session, token)
    release, note = (
        ResourceRef("release", uuid4(), source.id, owner.id),
        ResourceRef("note", uuid4(), source.id, owner.id),
    )
    granted = {"enabled": True}
    registry = session.info["platform_registry"]
    registry.register_domain(
        "fixture",
        APIRouter(),
        {
            "release": lambda s, a, i: ResolvedResource(
                release,
                frozenset(),
                frozenset({"release.read"}) if granted["enabled"] else frozenset(),
            ),
            "note": lambda s, a, i: ResolvedResource(
                note, frozenset({"learning.read"}), frozenset({"learning.read"})
            ),
        },
        {},
    )
    authorize(session, actor, "release.read", release)
    with pytest.raises(PlatformError) as denied:
        authorize(session, actor, "learning.read", note)
    assert denied.value.code == "not_found"
    granted["enabled"] = False
    with pytest.raises(PlatformError):
        authorize(session, actor, "release.read", release)
    member = session.scalar(
        select(Membership).where(
            Membership.tenant_id == target.id, Membership.user_id == learner.id
        )
    )
    member.revoked_at = utcnow()
    session.flush()
    with pytest.raises(PlatformError):
        authorize(session, actor, "release.read", release)
