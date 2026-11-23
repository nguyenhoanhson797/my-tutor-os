"""Agent write racing an account deletion, run in two threads.

Lock order. A write locks its own job row first, then the gate rows in one global order
(tasks._lock_write_gates). Deletion (LifecycleCoordinator.delete) updates the subject's
jobs before anything else, then locks and updates shared rows in scan order. The
_lock_in_id_order helper turns those statements into id order.

Same-subject pairs (the write's learner is the deleted user) share the write's job row,
so the two queue on it and cannot form a cycle. Those tests are weak guards.

Owner pairs have no shared job row. A learner's write reads the course owner's rows:
tasks._gate_ids collects every grant of the course, the release owner's user row, and the
release's listings. Deletion of that owner updates the grants it created, in scan order.
That is the pairing that can deadlock, and the test below guards it.
"""

import threading
import time
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.catalog.models import CatalogListing
from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseRelease
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, Tenant
from mytutoros.platform.jobs.service import WorkerScope, claim_job
from mytutoros.platform.learning import service as learning
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.operations.service import LifecycleCoordinator
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle
from mytutoros.platform.sharing import service as sharing
from mytutoros.platform.sharing.models import CourseGrant
from tests.platform.agent.test_tasks import _write_task, prepare


class _NoObjects:
    """Deletion touches object storage only for package results, which this fixture lacks."""

    def delete(self, key):
        pass


def _second_membership(planner_db):
    session, actor = planner_db[0], planner_db[1]
    personal = session.scalars(select(Membership).where(Membership.user_id == actor.user_id)).one()
    second = Tenant(name="Second organization", kind="organization")
    session.add(second)
    session.flush()
    # The second membership gets the smaller id and is inserted last, so the deletion scan
    # visits the larger id first: the reverse of the id order the write path uses.
    session.add(
        Membership(
            id=UUID(int=personal.id.int - 1),
            tenant_id=second.id,
            user_id=actor.user_id,
            role="member",
        )
    )
    session.commit()


def _grants_from(session, subject, course_id, ids):
    # Inserted in the order given. Callers pass the larger id first, so the deletion scan
    # (which follows insertion order) visits it first: the reverse of id order.
    for grant_id in ids:
        session.add(
            CourseGrant(
                id=grant_id,
                course_id=course_id,
                source_tenant_id=subject.tenant_id,
                created_by=subject.user_id,
                scope="unlisted",
                target_id=None,
                actions=[],
            )
        )
        session.flush()
    session.commit()


def _same_subject_grants(planner_db):
    session, actor, enrollment = planner_db[0], planner_db[1], planner_db[3]
    course_id = session.get(Enrollment, enrollment).course_id
    base = uuid4().int >> 1
    _grants_from(session, actor, course_id, (UUID(int=base + 1), UUID(int=base)))


def _owner_course(planner_db):
    """A course owned by the outsider, with the learner enrolled in its release."""
    session, learner, owner = planner_db[0], planner_db[1], planner_db[2]
    lesson, block = uuid4(), uuid4()
    outline = {
        "title": "Owner course",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Module",
                "position": 0,
                "lessons": [
                    {
                        "id": str(lesson),
                        "title": "Lesson",
                        "position": 0,
                        "estimated_minutes": 20,
                        "blocks": [
                            {
                                "id": str(block),
                                "type": "quiz.true_false",
                                "schemaVersion": 1,
                                "data": {"prompt": "True?", "answer": {"value": True}},
                            }
                        ],
                    }
                ],
            }
        ],
    }
    draft = courses.create_course(session, owner, outline)
    release = courses.publish_course(session, owner, UUID(draft["id"]), 1)
    # The learner can read a cross-tenant release only through a grant that names them. The
    # sharing read policy is installed by the app registry; this fixture needs it too. The
    # registration is idempotent for the same evaluator.
    courses.register_course_read_policy(sharing.evaluate_read_policy)
    sharing.create_grant(session, owner, UUID(draft["id"]), "user", target_id=learner.user_id)
    # A fresh key: the planner fixture already enrolled this learner under "enroll".
    enrollment = UUID(learning.enroll(session, learner, release.id, str(uuid4()))["id"])
    session.commit()
    return enrollment, lesson


def _learner_task(planner_db, pg_factory, enrollment, lesson):
    session, learner, _, _, gateway = prepare(planner_db)
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    handler = tasks.task_handler(gateway, pg_factory, registry, deletion_ledger=ledger)
    inputs = {"prompt": "Help", "enrollment_id": str(enrollment), "lesson_id": str(lesson)}
    tasks.start_task(session, learner, "tutor", inputs, "owner-pairing", gateway)
    session.commit()
    lease = claim_job(session, WorkerScope("test", frozenset({tasks.JOB_KIND})))
    session.commit()
    return session, handler, lease


def _blocked_on_lock(pg_factory, pattern, timeout=30.0):
    """True once another session waits on a lock while its statement mentions pattern.

    Each poll clears the stats snapshot first, so a wait Postgres has just recorded is seen.
    The timeout covers deletion's setup before its first job update (ledger append, schema
    introspection), which took over 3 s under load. The poll returns as soon as the wait
    appears, so a large timeout costs nothing when the handshake works.
    """
    deadline = time.monotonic() + timeout
    with pg_factory() as probe:
        while True:
            probe.execute(text("SELECT pg_stat_clear_snapshot()"))
            waiting = probe.scalar(
                text(
                    "SELECT count(*) FROM pg_stat_activity "
                    "WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid() "
                    "AND query ILIKE :pattern"
                ),
                {"pattern": f"%{pattern}%"},
            )
            probe.commit()
            if waiting:
                return True
            if time.monotonic() >= deadline:
                return False
            time.sleep(0.01)


def _race(
    session,
    handler,
    lease,
    pg_factory,
    tmp_path,
    monkeypatch,
    *,
    subject,
    model,
    blocked_on,
    gap,
):
    write_locked_lower = threading.Event()
    real_share = tasks._share

    def share_with_a_gap(share_session, share_model, ids):
        # With a gap, the write takes the lowest row first, then holds until deletion is
        # blocked on a lock on blocked_on. The write takes no further row until then, so the
        # check is a state read from pg_stat_activity, not a sleep.
        if gap and share_model is model and ids:
            share_session.execute(
                select(model.id).where(model.id == min(ids)).with_for_update(read=True)
            )
            write_locked_lower.set()
            if not _blocked_on_lock(pg_factory, blocked_on):
                raise AssertionError(f"deletion never blocked on a lock on {blocked_on}")
        real_share(share_session, share_model, ids)

    monkeypatch.setattr(tasks, "_share", share_with_a_gap)
    deletion_root = tmp_path / "sdk"
    deletion_root.mkdir()
    coordinator = LifecycleCoordinator(
        session.info["deletion_ledger"],
        WorkspaceLifecycle(deletion_root),
        _NoObjects(),
        DisposableCaches(),
    )
    delete_session = pg_factory()
    errors = {}

    def write():
        try:
            handler.write(session, lease, ({"text": "Concurrent"}, {"total_tokens": 1}, {}))
            session.commit()
        except Exception as error:  # Recorded and checked below.
            errors["write"] = error
            session.rollback()

    def delete():
        try:
            write_locked_lower.wait(timeout=5)
            coordinator.delete(delete_session, subject)
            delete_session.commit()
        except Exception as error:  # Recorded and checked below.
            errors["delete"] = error
            delete_session.rollback()

    threads = [threading.Thread(target=write), threading.Thread(target=delete)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    delete_session.close()
    assert not any(thread.is_alive() for thread in threads), "a side hung instead of finishing"
    # Losing the race after the other side commits is an ordinary refusal (PlatformError).
    # Anything else, including a deadlock (SQLSTATE 40P01), fails the test.
    unexpected = {n: e for n, e in errors.items() if not isinstance(e, PlatformError)}
    assert not unexpected, f"unexpected failures: {unexpected}"


def test_owner_deletion_and_learner_write_never_deadlock_on_course_grants(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    owner = planner_db[2]
    enrollment, lesson = _owner_course(planner_db)
    course_id = planner_db[0].get(Enrollment, enrollment).course_id
    # The owner's grants exist before the write starts, so the write's gate set reads them.
    _grants_from(planner_db[0], owner, course_id, (UUID(int=2), UUID(int=1)))
    session, handler, lease = _learner_task(planner_db, pg_factory, enrollment, lesson)
    _race(
        session,
        handler,
        lease,
        pg_factory,
        tmp_path,
        monkeypatch,
        subject=owner,
        model=CourseGrant,
        blocked_on="platform_course_grants",
        gap=True,
    )


@pytest.mark.parametrize("pairing", ["membership", "grant"])
def test_same_subject_write_and_deletion_weak_guard(
    planner_db, pg_factory, tmp_path, monkeypatch, pairing
):
    """Weak guard: the write and the deletion share the job row, which serializes them."""
    session, actor = planner_db[0], planner_db[1]
    if pairing == "membership":
        _second_membership(planner_db)
        model = Membership
    else:
        _same_subject_grants(planner_db)
        model = CourseGrant
    _, handler, lease, _ = _write_task(planner_db, pg_factory, f"same-subject-{pairing}")
    session.commit()
    _race(
        session,
        handler,
        lease,
        pg_factory,
        tmp_path,
        monkeypatch,
        subject=actor,
        model=model,
        blocked_on="platform_jobs",
        gap=True,
    )


def test_write_locks_only_its_own_release_listing_weak_guard(planner_db, pg_factory):
    """Weak guard, not a deadlock test. It asserts the assumption behind the listing lock order.

    A write locks at most one catalog listing: its own release's. CatalogListing.release_id
    is unique, and the write reads listings only for the enrolled release. The owner has a
    second release with its own listing here, and the write must not lock it. If the gate
    set ever holds more than one listing, reopen the listing lock-order analysis in
    tasks.GATE_LOCK_ORDER before relying on this guard.
    """
    enrollment, lesson = _owner_course(planner_db)
    session, _, lease = _learner_task(planner_db, pg_factory, enrollment, lesson)
    own = session.get(CourseRelease, session.get(Enrollment, enrollment).release_id)
    second = CourseRelease(
        course_id=own.course_id,
        tenant_id=own.tenant_id,
        owner_id=own.owner_id,
        release_number=own.release_number + 1,
        draft_revision=own.draft_revision + 1,
        content_hash=own.content_hash,
        snapshot=own.snapshot,
    )
    session.add(second)
    session.flush()
    for release in (own, second):
        session.add(
            CatalogListing(
                release_id=release.id,
                tenant_id=own.tenant_id,
                creator_id=own.owner_id,
                title="Listing",
                description="Listing",
                category="general",
                language="en",
                state="approved",
            )
        )
    session.commit()
    own_listing = session.scalars(
        select(CatalogListing.id).where(CatalogListing.release_id == own.id)
    ).one()
    row = session.get(AgentTask, lease.resource.id)
    gates = tasks._gate_ids(session, lease.actor, row)
    assert gates["listings"] == [own_listing]


def test_handshake_without_a_blocked_session_fails_the_write(
    planner_db, pg_factory, tmp_path, monkeypatch
):
    """The gap must fail when nothing blocks on its table. A silent pass would hide a race."""
    owner = planner_db[2]
    enrollment, lesson = _owner_course(planner_db)
    course_id = planner_db[0].get(Enrollment, enrollment).course_id
    _grants_from(planner_db[0], owner, course_id, (UUID(int=2), UUID(int=1)))
    session, handler, lease = _learner_task(planner_db, pg_factory, enrollment, lesson)
    with pytest.raises(
        AssertionError, match="deletion never blocked on a lock on platform_no_such_table"
    ):
        _race(
            session,
            handler,
            lease,
            pg_factory,
            tmp_path,
            monkeypatch,
            subject=owner,
            model=CourseGrant,
            blocked_on="platform_no_such_table",
            gap=True,
        )
