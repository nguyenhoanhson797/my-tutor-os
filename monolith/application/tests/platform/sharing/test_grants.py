from uuid import UUID

import pytest

from mytutoros.platform.context import ResourceRef
from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User
from mytutoros.platform.identity.service import actor_for_user, signup
from mytutoros.platform.organizations.models import (
    Assignment,
    Group,
    GroupMember,
    Invitation,
    LibraryItem,
    LinkRedemption,
)
from mytutoros.platform.permissions import authorize
from mytutoros.platform.sharing import register
from mytutoros.platform.sharing.models import CourseGrant
from mytutoros.platform.sharing.service import create_grant, revoke_grant


@pytest.fixture
def sharing_session(pg_session):
    from mytutoros.platform.catalog.models import CatalogListing

    for model in (
        CourseDraft,
        CourseRelease,
        ReleaseAnswer,
        CourseGrant,
        Invitation,
        Group,
        GroupMember,
        LinkRedemption,
        LibraryItem,
        Assignment,
    ):
        model.__table__.create(pg_session.connection(), checkfirst=True)
    CatalogListing.__table__.create(pg_session.connection(), checkfirst=True)
    from fastapi import APIRouter

    registry = pg_session.info["platform_registry"]
    registry.register_domain(
        "courses",
        APIRouter(),
        {"course": courses.resolve_course, "release": courses.resolve_release},
    )
    register(registry)
    return pg_session


def actor(session, name):
    user, tenant = signup(session, f"{name}@example.test", "SafePassword123!", name)
    return actor_for_user(session, user.id, tenant.id, user.id)


def test_cross_tenant_grant_revocation_never_permits_edit(sharing_session):
    session = sharing_session
    owner, learner = actor(session, "owner"), actor(session, "learner")
    draft = courses.create_course(session, owner, {"title": "Private", "modules": []})
    course_id = UUID(draft["id"])
    ref = ResourceRef("course", course_id, owner.tenant_id, owner.user_id)
    with pytest.raises(PlatformError):
        authorize(session, learner, "course.read", ref)
    grant, _ = create_grant(session, owner, course_id, "user", learner.user_id)
    authorize(session, learner, "course.read", ref)
    with pytest.raises(PlatformError):
        authorize(session, learner, "course.edit", ref)
    revoke_grant(session, owner, grant.id)
    with pytest.raises(PlatformError):
        authorize(session, learner, "course.read", ref)


def test_group_and_organization_grants_must_target_the_owners_tenant(sharing_session):
    from mytutoros.platform.identity.models import Tenant

    session = sharing_session
    owner, outsider = actor(session, "owner"), actor(session, "outsider")
    draft = courses.create_course(session, owner, {"title": "Scoped"})
    course_id = UUID(draft["id"])
    foreign_group = Group(tenant_id=outsider.tenant_id, name="Foreign")
    foreign_org = Tenant(name="Foreign org", kind="organization")
    session.add_all([foreign_group, foreign_org])
    session.flush()
    with pytest.raises(PlatformError) as group_error:
        create_grant(session, owner, course_id, "group", foreign_group.id)
    assert group_error.value.code == "not_found"
    with pytest.raises(PlatformError) as org_error:
        create_grant(session, owner, course_id, "organization", foreign_org.id)
    assert org_error.value.code == "not_found"
    own_group = Group(tenant_id=owner.tenant_id, name="Own")
    session.add(own_group)
    session.flush()
    grant, _ = create_grant(session, owner, course_id, "group", own_group.id)
    assert grant.target_id == own_group.id
    session.get(Tenant, owner.tenant_id).kind = "organization"
    session.flush()
    org_grant, _ = create_grant(session, owner, course_id, "organization", owner.tenant_id)
    assert org_grant.target_id == owner.tenant_id


def test_grant_cannot_authorize_private_learning_or_export_by_default(sharing_session):
    session = sharing_session
    owner, learner = actor(session, "owner"), actor(session, "learner")
    draft = courses.create_course(session, owner, {"title": "Private"})
    course_id = UUID(draft["id"])
    with pytest.raises(PlatformError):
        create_grant(session, owner, course_id, "user", learner.user_id, ["learning.read"])


def test_invitation_cannot_escalate_or_match_another_verified_email(sharing_session):
    from mytutoros.platform.organizations.service import (
        accept_invitation,
        create_organization,
        invite,
    )

    session = sharing_session
    owner, other = actor(session, "owner"), actor(session, "other")
    tenant = create_organization(session, owner, "Organization")
    owner = actor_for_user(session, owner.user_id, UUID(tenant["id"]), owner.session_id)
    with pytest.raises(PlatformError):
        invite(session, owner, "other@example.test", "owner")
    invitation = invite(session, owner, "intended@example.test", "learner")
    session.get(User, other.user_id).email_verified = True
    with pytest.raises(PlatformError):
        accept_invitation(session, other, invitation["token"])


def test_export_jobs_recheck_grants_on_claim_and_completion(sharing_session):
    from mytutoros.platform.jobs.service import WorkerScope, claim_job, complete_job, enqueue_job
    from mytutoros.platform.portability import register as register_packages

    session = sharing_session
    register_packages(session.info["platform_registry"])
    owner, learner, outsider = (
        actor(session, "owner"),
        actor(session, "learner"),
        actor(session, "outsider"),
    )
    draft = courses.create_course(session, owner, {"title": "Private"})
    release = CourseRelease(
        course_id=UUID(draft["id"]),
        tenant_id=owner.tenant_id,
        owner_id=owner.user_id,
        release_number=1,
        draft_revision=1,
        content_hash="a" * 64,
        snapshot={},
    )
    session.add(release)
    session.flush()
    ref = ResourceRef("release", release.id, owner.tenant_id, owner.user_id)
    with pytest.raises(PlatformError):
        enqueue_job(session, outsider, "package.export", ref, "unauthorized")
    create_grant(session, owner, release.course_id, "user", learner.user_id, ["release.read"])
    with pytest.raises(PlatformError):
        enqueue_job(session, learner, "package.export", ref, "read-only-grantee")
    job = enqueue_job(session, owner, "package.export", ref, "owner")
    lease = claim_job(session, WorkerScope("test", frozenset({"package.export"})), job.id)
    assert lease.actor.tenant_id == owner.tenant_id
    assert complete_job(session, lease, {"id": "owner-result"}).state == "succeeded"


def test_only_original_owner_can_export_restrictive_license(sharing_session):
    from mytutoros.platform.portability import register as register_packages
    from mytutoros.platform.portability.service import export_release

    session = sharing_session
    register_packages(session.info["platform_registry"])
    owner, learner = actor(session, "owner"), actor(session, "learner")
    draft = courses.create_course(session, owner, {"title": "Restricted"})
    course = session.get(CourseDraft, UUID(draft["id"]))
    snapshot, protected, digest = courses.build_release_snapshot(course.content)
    release = CourseRelease(
        course_id=course.id,
        tenant_id=owner.tenant_id,
        owner_id=owner.user_id,
        release_number=1,
        draft_revision=1,
        content_hash=digest,
        snapshot=snapshot,
    )
    session.add(release)
    session.flush()
    create_grant(session, owner, course.id, "user", learner.user_id, ["release.read"])
    with pytest.raises(PlatformError):
        export_release(session, learner, release.id, "restrictive")
    assert export_release(session, owner, release.id, "backup").actor_id == owner.user_id
    course.imported = True
    session.flush()
    with pytest.raises(PlatformError):
        export_release(session, owner, release.id, "imported-backup")


def test_public_listing_takedown_does_not_override_private_grants(sharing_session):
    from mytutoros.platform.catalog.models import CatalogListing

    session = sharing_session
    owner, learner = actor(session, "owner"), actor(session, "learner")
    draft = courses.create_course(session, owner, {"title": "Catalog course"})
    course_id = UUID(draft["id"])
    release = CourseRelease(
        course_id=course_id,
        tenant_id=owner.tenant_id,
        owner_id=owner.user_id,
        release_number=1,
        draft_revision=1,
        content_hash="b" * 64,
        snapshot={},
    )
    session.add(release)
    session.flush()
    listing = CatalogListing(
        release_id=release.id,
        tenant_id=owner.tenant_id,
        creator_id=owner.user_id,
        title="Course",
        description="",
        category="test",
        language="en",
        state="approved",
    )
    session.add(listing)
    session.flush()
    ref = ResourceRef("release", release.id, owner.tenant_id, owner.user_id)
    authorize(session, learner, "release.read", ref)
    with pytest.raises(PlatformError):
        authorize(session, learner, "release.export", ref)
    listing.state = "suspended"
    session.flush()
    with pytest.raises(PlatformError):
        authorize(session, learner, "release.read", ref)
    create_grant(session, owner, course_id, "user", learner.user_id)
    authorize(session, learner, "release.read", ref)


def test_instructional_package_roundtrip_preserves_keys_license_and_private_draft(sharing_session):
    from uuid import uuid4

    from mytutoros.platform.portability.package import build_package, inspect_package
    from mytutoros.platform.portability.service import _license, _remap_content

    session = sharing_session
    owner, recipient = actor(session, "owner"), actor(session, "recipient")
    content = {
        "title": "Quiz",
        "license": {
            "id": "CC-BY-4.0",
            "attribution": ["Original Author"],
            "allow_edit": True,
            "allow_remix": True,
            "allow_export": True,
        },
        "modules": [
            {
                "id": str(uuid4()),
                "title": "M",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid4()),
                        "title": "L",
                        "position": 0,
                        "blocks": [
                            {
                                "id": str(uuid4()),
                                "type": "quiz.true_false",
                                "schemaVersion": 1,
                                "data": {
                                    "prompt": "Earth is round?",
                                    "answer": {"value": True},
                                    "explanation": "Shape",
                                },
                            }
                        ],
                    }
                ],
            }
        ],
    }
    draft = courses.create_course(session, owner, content)
    release = courses.publish_course(session, owner, UUID(draft["id"]), 1)
    create_grant(session, owner, release.course_id, "user", recipient.user_id, ["release.read"])
    with pytest.raises(PlatformError):
        courses.export_bundle(session, recipient, release.id)
    bundle = courses.export_bundle(session, owner, release.id)
    package = inspect_package(
        build_package(
            bundle,
            {},
            _license(bundle["license"]),
            {"creator": str(owner.user_id), "release_id": str(release.id)},
        )
    )
    imported = courses.import_course(session, recipient, _remap_content(package.content, {}))
    assert imported["imported"] is True
    assert imported["tenant_id"] == str(recipient.tenant_id)
    assert imported["license"]["attribution"] == ["Original Author"]
    assert imported["modules"][0]["lessons"][0]["blocks"][0]["data"]["answer"] == {"value": True}
    assert imported["modules"][0]["id"] != bundle["modules"][0]["id"]
    with pytest.raises(PlatformError):
        courses.get_draft(session, owner, UUID(imported["id"]))
