from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import MetaData, Table, case, delete, inspect, select, update

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import AuthSession, IdentityToken, Membership, Tenant, User
from mytutoros.platform.identity.security import verify_password
from mytutoros.platform.operations.inventory import (
    DIRECT,
    ENROLLMENT_CHILDREN,
    TASK_CHILDREN,
    redact,
)
from mytutoros.platform.operations.models import InstructionDisposition, LifecycleState


def _lock_in_id_order(session, table, *criteria):
    # Bulk statements lock matching rows in scan order. The agent write path locks rows in
    # id order, so lock the same rows in id order first to keep both paths acquiring them
    # in one sequence.
    session.execute(
        select(table.c.id).where(*criteria).order_by(table.c.id).with_for_update()
    ).all()


def tables(session):
    names = inspect(session.connection()).get_table_names()
    metadata = MetaData()
    return {
        name: Table(name, metadata, autoload_with=session.connection())
        for name in names
        if name.startswith("platform_")
    }


def referenced_object_keys(session):
    inventory = tables(session)
    references = set(session.scalars(select(inventory["platform_assets"].c.object_key)))
    packages = inventory.get("platform_package_results")
    jobs = inventory.get("platform_jobs")
    if packages is not None and jobs is not None:
        references.update(
            session.scalars(
                select(packages.c.object_key)
                .join(jobs, jobs.c.id == packages.c.job_id)
                .where(
                    packages.c.object_key.is_not(None),
                    jobs.c.state.in_(["running", "succeeded"]),
                )
            )
        )
    return references


def confirm(session, actor, password):
    user = session.get(User, actor.user_id)
    if (
        not user
        or user.disabled
        or user.deleted_at
        or not verify_password(password, user.password_hash)
    ):
        raise PlatformError("forbidden", "Account confirmation failed")
    return user


def export_postgres(session, actor):
    user = session.get(User, actor.user_id)
    result = {
        "schema_version": 1,
        "user": {"id": str(user.id), "email": user.email, "display_name": user.display_name},
        "records": {},
    }
    inventory = tables(session)
    enroll = inventory.get("platform_learning_enrollments")
    owned = (
        select(enroll.c.id).where(enroll.c.learner_id == actor.user_id)
        if enroll is not None
        else None
    )
    selectors = dict(
        DIRECT,
        platform_learning_enrollments="learner_id",
        platform_catalog_reviews="reviewer_id",
        platform_moderation_reports="reporter_id",
    )
    for name, column in selectors.items():
        table = inventory.get(name)
        if table is not None and column in table.c:
            result["records"][name] = [
                redact(dict(row))
                for row in session.execute(
                    select(table).where(table.c[column] == actor.user_id)
                ).mappings()
            ]
    if owned is not None:
        for name in ENROLLMENT_CHILDREN:
            table = inventory.get(name)
            if table is not None:
                result["records"][name] = [
                    redact(dict(row))
                    for row in session.execute(
                        select(table).where(table.c.enrollment_id.in_(owned))
                    ).mappings()
                ]
    # Own personal drafts only, not an organization's full instructional corpus.
    personal = (
        select(Membership.tenant_id)
        .join(Tenant, Tenant.id == Membership.tenant_id)
        .where(Membership.user_id == actor.user_id, Tenant.kind == "personal")
    )
    course = inventory.get("platform_courses")
    if course is not None:
        result["records"]["platform_courses"] = [
            redact(dict(row))
            for row in session.execute(
                select(course).where(
                    course.c.owner_id == actor.user_id, course.c.tenant_id.in_(personal)
                )
            ).mappings()
        ]
    return result


class LifecycleCoordinator:
    def __init__(self, ledger, workspace, storage, caches):
        self.ledger, self.workspace, self.storage, self.caches = ledger, workspace, storage, caches

    def require_ready(self):
        try:
            self.ledger.require_ready()
            if any(store is None for store in (self.workspace, self.storage, self.caches)):
                raise RuntimeError("Lifecycle stores unavailable")
        except (RuntimeError, OSError, ValueError) as exc:
            raise PlatformError(
                "service_unavailable", "Account lifecycle storage unavailable"
            ) from exc

    def export(self, session, actor):
        self.require_ready()
        if self.ledger.contains(actor.user_id):
            raise PlatformError("unauthenticated")
        result = export_postgres(session, actor)
        try:
            result["upstream"] = self.workspace.export_subject(actor.user_id)
        except (RuntimeError, OSError, ValueError) as exc:
            raise PlatformError("service_unavailable", "SDK export projection unavailable") from exc
        assets = tables(session).get("platform_assets")
        personal = (
            select(Membership.tenant_id)
            .join(Tenant, Tenant.id == Membership.tenant_id)
            .where(Membership.user_id == actor.user_id, Tenant.kind == "personal")
        )
        result["assets"] = []
        if assets is not None:
            import base64

            for row in session.execute(
                select(assets).where(
                    assets.c.owner_id == actor.user_id, assets.c.tenant_id.in_(personal)
                )
            ).mappings():
                stream = self.storage.read(row["object_key"])
                try:
                    content = stream.read() if hasattr(stream, "read") else stream
                finally:
                    if hasattr(stream, "close"):
                        stream.close()
                result["assets"].append(
                    {
                        "id": str(row["id"]),
                        "filename": row["filename"],
                        "content_base64": base64.b64encode(content).decode(),
                    }
                )
        return result

    def delete(self, session, actor):
        self.require_ready()
        # Durable suppression precedes every store mutation. Failed transactions
        # remain denied and the offline reconciler resumes their purge.
        self.ledger.append(actor.user_id)
        return self.reconcile_subject(session, actor.user_id)

    def reconcile_subject(self, session, subject_id):
        # Shared lock order with the agent write path (GATE_LOCK_ORDER in agent/tasks.py):
        #   Job, AgentTask, Group, GroupMember, Redemption, Enrollment, Grant, User, Membership,
        #   CourseRelease, CourseDraft, CatalogListing.
        # Shared rows must be locked in this order. A new lock taken here must respect it.
        self.require_ready()
        subject_id = UUID(str(subject_id))
        if not self.ledger.contains(subject_id):
            raise ValueError("Deletion requires external authority")
        inventory = tables(session)
        now = datetime.now(timezone.utc)
        user = session.get(User, subject_id)
        email = user.email if user else None
        personal = list(
            session.scalars(
                select(Membership.tenant_id)
                .join(Tenant, Tenant.id == Membership.tenant_id)
                .where(Membership.user_id == subject_id, Tenant.kind == "personal")
            )
        )
        session.execute(
            update(AuthSession).where(AuthSession.user_id == subject_id).values(revoked_at=now)
        )
        session.execute(delete(IdentityToken).where(IdentityToken.user_id == subject_id))
        jobs = inventory.get("platform_jobs")
        if jobs is not None:
            session.execute(
                update(jobs)
                .where(jobs.c.actor_id == subject_id)
                .values(
                    state="cancelled",
                    cancel_requested_at=now,
                    lease_token=None,
                    lease_expires_at=None,
                    payload={},
                    result_ref=None,
                )
            )
        enroll = inventory.get("platform_learning_enrollments")
        owned = (
            select(enroll.c.id).where(enroll.c.learner_id == subject_id)
            if enroll is not None
            else None
        )
        # Reviews reference enrollments, so remove them before private learning data.
        selectors = dict(
            DIRECT,
            platform_catalog_reviews="reviewer_id",
            platform_organization_assignments="learner_id",
            platform_organization_group_members="user_id",
            platform_share_link_redemptions="user_id",
            platform_external_identities="user_id",
        )
        packages = inventory.get("platform_package_results")
        if packages is not None:
            for key in session.scalars(
                select(packages.c.object_key).where(
                    packages.c.actor_id == subject_id, packages.c.object_key.is_not(None)
                )
            ):
                self.storage.delete(key)
        agent_tasks = inventory.get("platform_agent_tasks")
        if agent_tasks is not None:
            # Events reference tasks, so remove them before the tasks themselves.
            owned_tasks = select(agent_tasks.c.id).where(agent_tasks.c.user_id == subject_id)
            _lock_in_id_order(session, agent_tasks, agent_tasks.c.user_id == subject_id)
            for name in TASK_CHILDREN:
                table = inventory.get(name)
                if table is not None:
                    session.execute(delete(table).where(table.c.task_id.in_(owned_tasks)))
        for name, column in selectors.items():
            table = inventory.get(name)
            if table is not None and column in table.c:
                criteria = (table.c[column] == subject_id,)
                if name in {
                    "platform_organization_group_members",
                    "platform_share_link_redemptions",
                }:
                    _lock_in_id_order(session, table, *criteria)
                session.execute(delete(table).where(*criteria))
        # A member's own agent settings: their sealed provider key and its last4, their provider
        # and model choice, and their saved limits. Workspace rows (scope 'workspace', 'tenant',
        # 'global') belong to the workspace and stay when one member leaves.
        for name in ("platform_agent_model_settings", "platform_agent_policy_settings"):
            table = inventory.get(name)
            if table is not None:
                session.execute(
                    delete(table).where(table.c.scope == "user", table.c.user_id == subject_id)
                )
        # Personal provider profiles go after the settings rows that may name them as the tutor
        # choice; their models cascade from the profile row. Owner-scoped, like everything here.
        profiles = inventory.get("platform_provider_profiles")
        if profiles is not None:
            session.execute(delete(profiles).where(profiles.c.user_id == subject_id))
        # The member's own user-scope audit rows go with the account. Workspace, tenant and global
        # audit rows stay with the workspace; erase_member_audit_rows is the only sanctioned delete.
        if "platform_agent_settings_audit" in inventory:
            from mytutoros.platform.agent.models import erase_member_audit_rows

            erase_member_audit_rows(session, subject_id)
        if owned is not None:
            for name in ENROLLMENT_CHILDREN:
                table = inventory.get(name)
                if table is not None:
                    session.execute(delete(table).where(table.c.enrollment_id.in_(owned)))
            _lock_in_id_order(session, enroll, enroll.c.learner_id == subject_id)
            session.execute(delete(enroll).where(enroll.c.learner_id == subject_id))
        grants = inventory.get("platform_course_grants")
        if grants is not None:
            criteria = (grants.c.target_id == subject_id) | grants.c.source_tenant_id.in_(personal)
            _lock_in_id_order(session, grants, criteria)
            session.execute(
                update(grants).where(criteria).values(revoked_at=now, token_digest=None)
            )
        invitations = inventory.get("platform_organization_invitations")
        if invitations is not None:
            session.execute(
                delete(invitations).where(
                    (invitations.c.invited_by == subject_id) | (invitations.c.email == email)
                )
            )
        # Course invites the subject sent, or that were addressed to their email. The email is
        # read before the tombstone below clears it.
        invites = inventory.get("platform_course_invites")
        if invites is not None:
            session.execute(
                delete(invites).where(
                    (invites.c.created_by == subject_id) | (invites.c.invited_email == email)
                )
            )
        # The subject's own invite row goes with the account, so a deleted address is not
        # left standing as an open door. Rows the subject added as an operator stay.
        allowlist = inventory.get("platform_signup_allowlist")
        if allowlist is not None and email:
            session.execute(delete(allowlist).where(allowlist.c.email == email))
        # Lock the User row before Membership. The ORM UPDATE below flushes too late to do it.
        _lock_in_id_order(session, User.__table__, User.__table__.c.id == subject_id)
        # A non-identifying user tombstone preserves organization FK attribution.
        if user:
            user.email = f"deleted-{subject_id}@invalid.local"
            user.display_name = "Deleted account"
            user.password_hash = "!deleted"
            user.disabled = True
            user.deleted_at = now
            user.email_verified = False
            user.is_operator = False
        _lock_in_id_order(
            session, Membership.__table__, Membership.__table__.c.user_id == subject_id
        )
        session.execute(
            update(Membership).where(Membership.user_id == subject_id).values(revoked_at=now)
        )
        for name, column, values in [
            ("platform_moderation_reports", "reporter_id", {"description": ""}),
            ("platform_moderation_audit", "actor_id", {"reason": ""}),
            ("platform_outbox_events", "actor_id", {"payload": {}, "published_at": now}),
        ]:
            table = inventory.get(name)
            if table is not None:
                session.execute(update(table).where(table.c[column] == subject_id).values(**values))
        courses = inventory.get("platform_courses")
        releases = inventory.get("platform_course_releases")
        if releases is not None:
            release_criteria = (
                releases.c.owner_id == subject_id,
                releases.c.tenant_id.in_(personal),
            )
            _lock_in_id_order(session, releases, *release_criteria)
            for release in session.execute(select(releases).where(*release_criteria)).mappings():
                if session.get(InstructionDisposition, release["id"]) is None:
                    session.add(
                        InstructionDisposition(release_id=release["id"], subject_id=subject_id)
                    )
        # Published personal instruction is quarantined until content classification;
        # immutable hashes remain intact, and other subjects' learning records survive.
        if courses is not None:
            course_criteria = (
                courses.c.owner_id == subject_id,
                courses.c.tenant_id.in_(personal),
            )
            _lock_in_id_order(session, courses, *course_criteria)
            session.execute(
                update(courses)
                .where(*course_criteria)
                .values(title="Withdrawn course", description="", content={"modules": []})
            )
        paths = inventory.get("platform_learning_paths")
        path_items = inventory.get("platform_learning_path_items")
        path_follows = inventory.get("platform_learning_path_follows")
        retained_paths = False
        if paths is not None:
            # Personal paths are the subject's own content and leave with the account. Paths
            # authored into an organization tenant are organization content: keep them, with the
            # tombstoned author still attributed, and let the organization's admins manage them.
            _lock_in_id_order(session, paths, paths.c.owner_id == subject_id)
            personal_paths = list(
                session.scalars(
                    select(paths.c.id).where(
                        paths.c.owner_id == subject_id, paths.c.tenant_id.in_(personal)
                    )
                )
            )
            retained_paths = (
                session.scalar(
                    select(paths.c.id)
                    .where(paths.c.owner_id == subject_id, paths.c.tenant_id.not_in(personal))
                    .limit(1)
                )
                is not None
            )
            if personal_paths:
                listings = inventory.get("platform_catalog_listings")
                listing_ids = []
                if listings is not None:
                    listing_ids = list(
                        session.scalars(
                            select(listings.c.id).where(listings.c.path_id.in_(personal_paths))
                        )
                    )
                # Path listings and their moderation history cannot outlive the path.
                for name in ("platform_moderation_reports", "platform_moderation_audit"):
                    table = inventory.get(name)
                    if table is not None and listing_ids:
                        session.execute(delete(table).where(table.c.listing_id.in_(listing_ids)))
                if listings is not None:
                    session.execute(delete(listings).where(listings.c.path_id.in_(personal_paths)))
                if path_follows is not None:
                    # Followers in other tenants lose the path with its author.
                    session.execute(
                        delete(path_follows).where(path_follows.c.path_id.in_(personal_paths))
                    )
                if path_items is not None:
                    session.execute(
                        delete(path_items).where(path_items.c.path_id.in_(personal_paths))
                    )
                session.execute(delete(paths).where(paths.c.id.in_(personal_paths)))
        listings = inventory.get("platform_catalog_listings")
        if listings is not None:
            listing_criteria = (
                listings.c.creator_id == subject_id,
                listings.c.tenant_id.in_(personal),
            )
            _lock_in_id_order(session, listings, *listing_criteria)
            session.execute(
                update(listings)
                .where(*listing_criteria)
                .values(
                    state="suspended",
                    title=case(
                        (listings.c.kind == "path", "Withdrawn path"),
                        else_="Withdrawn course",
                    ),
                    description="",
                )
            )
        assets = inventory.get("platform_assets")
        if assets is not None:
            for asset in session.execute(
                select(assets).where(assets.c.owner_id == subject_id)
            ).mappings():
                if asset["tenant_id"] not in personal:
                    continue  # Organization instruction remains owned by organization.
                if (
                    asset["parent_kind"] in {"course", "release", "course_release"}
                    and releases is not None
                ):
                    # Conservative quarantine prevents accidental erasure of another
                    # learner's pinned instruction pending operator classification.
                    session.execute(
                        update(assets)
                        .where(assets.c.id == asset["id"])
                        .values(status="quarantined", filename="Retained instruction asset")
                    )
                    continue
                self.storage.delete(asset["object_key"])
                licenses = inventory.get("platform_imported_asset_licenses")
                if licenses is not None:
                    session.execute(delete(licenses).where(licenses.c.asset_id == asset["id"]))
                session.execute(delete(assets).where(assets.c.id == asset["id"]))
        # The derived search copy leaves with the quarantine even though the
        # instruction itself is retained for operator classification: passages
        # must not stay searchable by former enrollees while direct reads are
        # denied. A later retained_instruction decision does not reindex;
        # only a fresh publish event does.
        search_documents = inventory.get("platform_course_search_documents")
        if search_documents is not None and releases is not None:
            session.execute(
                delete(search_documents).where(
                    search_documents.c.release_id.in_(
                        select(releases.c.id).where(*release_criteria)
                    )
                )
            )
        self.workspace.purge_subject(subject_id)
        self.caches.purge_subject(subject_id)
        # A reviewer identity must not outlive the reviewer's account. The reviewer link is nulled
        # here; the subject link of an unresolved row stays until an operator classifies it.
        disposition = inventory.get("platform_instruction_dispositions")
        if disposition is not None:
            session.execute(
                update(disposition)
                .where(disposition.c.reviewer_id == subject_id)
                .values(reviewer_id=None)
            )
        # Consent evidence stays; each row's link to the person is replaced with its own random token.
        consent = inventory.get("platform_consent_records")
        if consent is not None:
            for row_id in session.scalars(
                select(consent.c.id).where(consent.c.user_id == subject_id)
            ).all():
                session.execute(
                    update(consent).where(consent.c.id == row_id).values(user_id=uuid4())
                )
        state = session.get(LifecycleState, subject_id)
        if state is None:
            state = LifecycleState(subject_id=subject_id)
            session.add(state)
        state.state = (
            "quarantined_review"
            if retained_paths
            or (
                releases is not None
                and session.scalar(
                    select(InstructionDisposition.release_id).where(
                        InstructionDisposition.subject_id == subject_id,
                        InstructionDisposition.state == "pending_review",
                    )
                )
            )
            else "purged"
        )
        state.updated_at = now
        session.flush()
        # PostgreSQL completion is marked only AFTER its caller commits.
        completed = {"upstream", "caches"}
        if state.state == "purged":
            completed.add("s3")
        self.ledger.append(subject_id, completed=completed)
        return {"status": state.state, "subject_id": str(subject_id), "backup_retention_days": 30}

    def reconcile_all(self, session):
        for subject in self.ledger.records():
            self.reconcile_subject(session, subject)
