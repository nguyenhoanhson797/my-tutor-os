import os
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.database import Base, make_engine
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.models import OutboxEvent
from mytutoros.platform.identity.models import Membership, Tenant, User
from mytutoros.platform.learning import service
from mytutoros.platform.learning.models import (
    Attempt,
    Enrollment,
    LearningActivity,
    LearningCommand,
    LessonProgress,
    PrivateNote,
)
from mytutoros.platform.registry import PlatformRegistry


@pytest.fixture
def learning_db():
    url = os.environ.get("PLATFORM_TEST_DATABASE_URL") or os.environ.get("PLATFORM_DATABASE_URL")
    if not url:
        pytest.skip("Real PostgreSQL test URL not configured")
    engine = make_engine(url)
    schema = "learning_test_" + uuid4().hex
    with engine.connect() as connection:
        connection.execute(text(f"CREATE SCHEMA {schema}"))
        connection.execute(text(f"SET search_path TO {schema}"))
        # Do not let later app imports silently grow this bounded fixture schema.
        Base.metadata.create_all(
            connection,
            tables=[
                model.__table__
                for model in (
                    User,
                    Tenant,
                    Membership,
                    CourseDraft,
                    CourseRelease,
                    ReleaseAnswer,
                    OutboxEvent,
                    Enrollment,
                    LessonProgress,
                    Attempt,
                    PrivateNote,
                    LearningCommand,
                    LearningActivity,
                )
            ],
        )
        connection.commit()
        with Session(connection) as session:
            registry = PlatformRegistry()
            registry.resource_resolvers.update(
                {
                    "course": courses.resolve_course,
                    "release": courses.resolve_release,
                    "enrollment": service.resolve_enrollment,
                }
            )
            session.info["platform_registry"] = registry
            owner, learner, other = [uuid4() for _ in range(3)]
            source, caller = uuid4(), uuid4()
            for uid in (owner, learner, other):
                session.add(
                    User(
                        id=uid,
                        email=f"{uid}@test.invalid",
                        display_name="Fixture",
                        password_hash="unused",
                    )
                )
            session.add_all(
                [
                    Tenant(id=source, name="Source", kind="personal"),
                    Tenant(id=caller, name="Caller", kind="personal"),
                ]
            )
            session.flush()
            session.add_all(
                [
                    Membership(user_id=owner, tenant_id=source, role="owner"),
                    Membership(user_id=learner, tenant_id=caller, role="learner"),
                    Membership(user_id=other, tenant_id=caller, role="owner"),
                ]
            )
            session.flush()
            owner_actor = ActorContext(owner, source, uuid4(), frozenset({"owner"}))
            learner_actor = ActorContext(learner, caller, uuid4(), frozenset({"learner"}))
            other_actor = ActorContext(other, caller, uuid4(), frozenset({"owner"}))
            lesson_id, block_id = uuid4(), uuid4()
            outline = {
                "title": "HTTP",
                "description": "",
                "modules": [
                    {
                        "id": str(uuid4()),
                        "title": "Start",
                        "position": 0,
                        "lessons": [
                            {
                                "id": str(lesson_id),
                                "title": "Lesson",
                                "position": 0,
                                "blocks": [
                                    {
                                        "id": str(block_id),
                                        "type": "quiz.true_false",
                                        "schemaVersion": 1,
                                        "completionPolicy": {"mode": "answer", "required": True},
                                        "data": {
                                            "prompt": "HTTP?",
                                            "answer": {"value": True},
                                            "explanation": "HTTP is a protocol",
                                        },
                                    }
                                ],
                            }
                        ],
                    }
                ],
            }
            draft = courses.create_course(session, owner_actor, outline)
            release = courses.publish_course(session, owner_actor, UUID(draft["id"]), 1)
            granted = {"active": True}
            previous_policy = courses._read_policy
            courses._read_policy = lambda tx, actor, ref, action: (
                granted["active"] and actor.user_id == learner and ref.id == release.id
            )
            session.commit()
            try:
                yield session, learner_actor, other_actor, release, lesson_id, block_id, granted
            finally:
                courses._read_policy = previous_policy
                session.rollback()
        connection.execute(text("SET search_path TO public"))
        connection.execute(text(f"DROP SCHEMA {schema} CASCADE"))
        connection.commit()
    engine.dispose()


def test_second_workspace_enrollment_pins_release_and_private_notes(learning_db):
    tx, learner, other, release, lesson, block, granted = learning_db
    result = service.enroll(tx, learner, release.id, "enroll")
    enrollment = UUID(result["id"])
    assert tx.get(Enrollment, enrollment).tenant_id == learner.tenant_id != release.tenant_id
    assert service.enroll(tx, learner, release.id, "enroll") == result
    assert service.get_lesson(tx, learner, enrollment, lesson)["lesson"]["blocks"][0]["data"] == {
        "prompt": "HTTP?"
    }
    service.note(
        tx, learner, enrollment, block, {"text": "private", "reflection": "", "bookmarked": True}
    )
    with pytest.raises(PlatformError) as exc:
        service.note(tx, other, enrollment, block)
    assert exc.value.code == "not_found"
    assert tx.scalar(select(PrivateNote)).content["text"] == "private"
    granted["active"] = False
    with pytest.raises(PlatformError):
        service.get_enrollment(tx, learner, enrollment)


def test_duplicate_attempt_does_not_consume_retake_or_duplicate_outbox(learning_db):
    tx, actor, _, release, lesson, block, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    one = service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": False}, "attempt1")
    assert (
        service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": False}, "attempt1")
        == one
    )
    assert tx.scalar(select(func.count()).select_from(Attempt)) == 1
    assert (
        tx.scalar(
            select(func.count())
            .select_from(OutboxEvent)
            .where(OutboxEvent.event_type == "learning.attempt_submitted.v1")
        )
        == 1
    )
    with pytest.raises(PlatformError) as exc:
        service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": True}, "attempt1")
    assert exc.value.code == "idempotency_conflict"
    for key in ("attempt2", "attempt3"):
        service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": False}, key)
    with pytest.raises(PlatformError) as exc:
        service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": True}, "attempt4")
    assert exc.value.code == "conflict"


def test_progress_requires_correct_assessment_and_rejects_foreign_blocks(learning_db):
    tx, actor, _, release, lesson, block, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    with pytest.raises(PlatformError):
        service.save_progress(
            tx, actor, enrollment, lesson, {"completed_block_ids": [str(block)]}, "progress1"
        )
    with pytest.raises(PlatformError):
        service.submit_attempt(tx, actor, enrollment, lesson, uuid4(), {"value": True}, "foreign")
    service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": True}, "attempt")
    result = service.save_progress(
        tx,
        actor,
        enrollment,
        lesson,
        {"completed_block_ids": [str(block)], "resume_block_id": str(block)},
        "progress2",
    )
    assert result["progress_percent"] == 100
    assert result["completed_lesson_ids"] == [str(lesson)]
    assert service.get_enrollment(tx, actor, enrollment)["resume_lesson_id"] == str(lesson)
    assert (
        service.save_progress(
            tx,
            actor,
            enrollment,
            lesson,
            {"completed_block_ids": [str(block)], "resume_block_id": str(block)},
            "progress2",
        )
        == result
    )
    assert service.get_lesson(tx, actor, enrollment, lesson)["progress"]["resume_block_id"] == str(
        block
    )
    history = service.list_attempts(tx, actor, enrollment, lesson, block)
    assert history["items"][0]["passed"] is True
    assert "response" not in history["items"][0]


def test_attempt_and_outbox_rollback_together(learning_db):
    tx, actor, _, release, lesson, block, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    tx.commit()
    service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": True}, "rollback")
    tx.rollback()
    assert tx.scalar(select(func.count()).select_from(Attempt)) == 0
    assert (
        tx.scalar(
            select(func.count())
            .select_from(OutboxEvent)
            .where(OutboxEvent.event_type == "learning.attempt_submitted.v1")
        )
        == 0
    )


def test_revoked_membership_blocks_existing_private_state(learning_db):
    from mytutoros.platform.identity.models import utcnow

    tx, actor, _, release, _, _, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    tx.scalar(select(Membership).where(Membership.user_id == actor.user_id)).revoked_at = utcnow()
    tx.flush()
    with pytest.raises(PlatformError):
        service.get_enrollment(tx, actor, enrollment)


def publish_revision(tx, release, *, change_answer=False, policy=None):
    from copy import deepcopy

    draft = tx.get(CourseDraft, release.course_id)
    owner_actor = ActorContext(draft.owner_id, draft.tenant_id, uuid4(), frozenset({"owner"}))
    content = deepcopy(draft.content)
    if change_answer:
        content["modules"][0]["lessons"][0]["blocks"][0]["data"]["answer"]["value"] = False
    if policy:
        content["assessment_policy"] = policy
    courses.update_course(tx, owner_actor, draft.id, content, draft.revision)
    newer = courses.publish_course(tx, owner_actor, draft.id, draft.revision)
    courses._read_policy = lambda session, actor, ref, action: (
        actor.user_id != draft.owner_id and ref.id in {release.id, newer.id}
    )
    return newer


def test_explicit_upgrade_resets_changed_assessment_and_keeps_old_attempt(learning_db):
    tx, actor, _, release, lesson, block, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    attempt = service.submit_attempt(
        tx, actor, enrollment, lesson, block, {"value": True}, "attempt"
    )
    service.save_progress(
        tx, actor, enrollment, lesson, {"completed_block_ids": [str(block)]}, "progress"
    )
    newer = publish_revision(tx, release, change_answer=True)
    assert service.get_enrollment(tx, actor, enrollment)["release_id"] == str(release.id)
    mapping = {str(block): str(block)}
    preview = service.upgrade_preview(tx, actor, enrollment, newer.id, mapping)
    assert preview["carried_block_ids"] == []
    assert preview["reset_block_ids"] == [str(block)]
    upgraded = service.upgrade(tx, actor, enrollment, newer.id, mapping, "upgrade")
    assert upgraded["progress_percent"] == 0
    assert service.upgrade(tx, actor, enrollment, newer.id, mapping, "upgrade") == upgraded
    assert service.list_attempts(tx, actor, enrollment, lesson, block)["items"] == []
    assert tx.get(Attempt, UUID(attempt["id"])).release_id == release.id
    with pytest.raises(PlatformError):
        service.save_progress(
            tx, actor, enrollment, lesson, {"completed_block_ids": [str(block)]}, "newprogress"
        )


def test_equivalent_upgrade_carries_completion_but_never_copies_score(learning_db):
    tx, actor, _, release, lesson, block, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": True}, "attempt")
    service.save_progress(
        tx, actor, enrollment, lesson, {"completed_block_ids": [str(block)]}, "progress"
    )
    newer = publish_revision(tx, release)
    upgraded = service.upgrade(
        tx, actor, enrollment, newer.id, {str(block): str(block)}, "progress"
    )
    assert upgraded["progress_percent"] == 100
    assert service.list_attempts(tx, actor, enrollment, lesson, block)["items"] == []
    result = service.save_progress(
        tx, actor, enrollment, lesson, {"completed_block_ids": [str(block)]}, "newprogress"
    )
    assert result["progress_percent"] == 100


def test_delayed_feedback_unlocks_only_after_completion_and_retakes_are_finite(learning_db):
    tx, actor, _, release, lesson, block, _ = learning_db
    newer = publish_revision(
        tx, release, policy={"max_attempts": 1, "feedback": "after_completion"}
    )
    enrollment = UUID(service.enroll(tx, actor, newer.id, "enroll")["id"])
    attempt = service.submit_attempt(
        tx, actor, enrollment, lesson, block, {"value": True}, "attempt"
    )
    assert "explanation" not in attempt["feedback"]
    assert (
        "explanation"
        not in service.list_attempts(tx, actor, enrollment, lesson, block)["items"][0]["feedback"]
    )
    with pytest.raises(PlatformError):
        service.submit_attempt(tx, actor, enrollment, lesson, block, {"value": True}, "retake")
    service.save_progress(
        tx, actor, enrollment, lesson, {"completed_block_ids": [str(block)]}, "progress"
    )
    assert (
        service.list_attempts(tx, actor, enrollment, lesson, block)["items"][0]["feedback"][
            "explanation"
        ]
        == "HTTP is a protocol"
    )
    # The lesson-wide read resolves delayed feedback from each attempt's own block.
    assert (
        service.list_attempts(tx, actor, enrollment, lesson)["items"][0]["feedback"][
            "explanation"
        ]
        == "HTTP is a protocol"
    )


def test_attempt_records_cannot_be_mutated(learning_db):
    tx, actor, _, release, lesson, block, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    result = service.submit_attempt(
        tx, actor, enrollment, lesson, block, {"value": True}, "attempt"
    )
    tx.get(Attempt, UUID(result["id"])).score = 0
    with pytest.raises(ValueError, match="immutable"):
        tx.flush()


def test_upgrade_does_not_allow_backward_release_or_resurrect_old_completion(learning_db):
    tx, actor, _, release, _, block, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    newer = publish_revision(tx, release, change_answer=True)
    service.upgrade(tx, actor, enrollment, newer.id, {str(block): str(block)}, "upgrade")
    with pytest.raises(PlatformError) as exc:
        service.upgrade_preview(tx, actor, enrollment, release.id, {str(block): str(block)})
    assert exc.value.code == "validation_error"


def test_learning_http_enforces_real_session_csrf_and_history_projection(
    learning_db, tmp_path, pg_factory
):
    from fastapi.testclient import TestClient

    from mytutoros.platform.app import create_app
    from mytutoros.platform.config import PlatformSettings
    from mytutoros.platform.dependencies import get_session
    from mytutoros.platform.identity.models import AuthSession
    from mytutoros.platform.identity.service import create_session

    tx, actor, _, release, lesson, block, _ = learning_db
    AuthSession.__table__.create(tx.connection(), checkfirst=True)
    record, token = create_session(tx, tx.get(User, actor.user_id), tx.get(Tenant, actor.tenant_id))
    registry = PlatformRegistry()
    policy = courses._read_policy
    courses._read_policy = None
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("", encoding="utf-8")
    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        registry=registry,
        session_factory=pg_factory,
        storage=object(),
        email_adapter=object(),
    )
    courses._read_policy = policy
    tx.info["platform_registry"] = registry

    def session_override():
        yield tx

    app.dependency_overrides[get_session] = session_override
    with TestClient(app) as client:
        client.cookies.set("mt_session", token)
        headers = {
            "Origin": "http://localhost:3000",
            "X-CSRF-Token": record.csrf_token,
            "X-Tenant-ID": str(actor.tenant_id),
            "Idempotency-Key": "http-enroll",
        }
        denied = client.post("/api/v1/enrollments", json={"release_id": str(release.id)})
        assert denied.status_code == 403
        response = client.post(
            "/api/v1/enrollments", json={"release_id": str(release.id)}, headers=headers
        )
        assert response.status_code == 201, response.json()
        enrollment = response.json()["id"]
        headers["Idempotency-Key"] = "http-attempt"
        result = client.post(
            f"/api/v1/enrollments/{enrollment}/attempts",
            json={"lesson_id": str(lesson), "block_id": str(block), "response": {"value": True}},
            headers=headers,
        )
        assert result.status_code == 200, result.json()
        assert result.json()["score"] == 1
        history = client.get(
            f"/api/v1/enrollments/{enrollment}/attempts",
            params={"lesson_id": str(lesson), "block_id": str(block)},
            headers={"X-Tenant-ID": str(actor.tenant_id)},
        )
        assert history.status_code == 200
        assert "response" not in history.json()["items"][0]
        assert "answer" not in history.text
        # One lesson-wide read returns the same attempts for every quiz block in
        # the lesson; an unknown block id still resolves to not found.
        batched = client.get(
            f"/api/v1/enrollments/{enrollment}/attempts",
            params={"lesson_id": str(lesson), "limit": 100},
            headers={"X-Tenant-ID": str(actor.tenant_id)},
        )
        assert batched.status_code == 200, batched.json()
        assert [item["block_id"] for item in batched.json()["items"]] == [str(block)]
        assert "answer" not in batched.text
        missing = client.get(
            f"/api/v1/enrollments/{enrollment}/attempts",
            params={"lesson_id": str(lesson), "block_id": str(uuid4())},
            headers={"X-Tenant-ID": str(actor.tenant_id)},
        )
        assert missing.status_code == 404


def test_flashcard_practice_is_private_and_validates_release_parentage(learning_db):
    tx, actor, other, release, lesson, _, _ = learning_db
    from copy import deepcopy

    draft = tx.get(CourseDraft, release.course_id)
    owner = ActorContext(draft.owner_id, draft.tenant_id, uuid4(), frozenset({"owner"}))
    content = deepcopy(draft.content)
    flash, card = uuid4(), uuid4()
    content["modules"][0]["lessons"][0]["blocks"].append(
        {
            "id": str(flash),
            "type": "flashcards",
            "schemaVersion": 1,
            "data": {"cards": [{"id": str(card), "front": "HTTP", "back": "Protocol"}]},
        }
    )
    courses.update_course(tx, owner, draft.id, content, draft.revision)
    newer = courses.publish_course(tx, owner, draft.id, draft.revision)
    courses._read_policy = lambda tx, caller, ref, action: (
        caller.user_id == actor.user_id and ref.id == newer.id
    )
    enrollment = UUID(service.enroll(tx, actor, newer.id, "enroll")["id"])
    state = {str(flash): {str(card): "confident"}}
    service.save_progress(
        tx,
        actor,
        enrollment,
        lesson,
        {"completed_block_ids": [], "practice_state": state},
        "practice",
    )
    tx.commit()
    assert service.get_lesson(tx, actor, enrollment, lesson)["progress"]["practice_state"] == state
    for invalid in (
        {str(flash): {str(uuid4()): "again"}},
        {str(uuid4()): {str(card): "again"}},
        {str(flash): {str(card): "mastered"}},
    ):
        with pytest.raises(PlatformError):
            service.save_progress(
                tx,
                actor,
                enrollment,
                lesson,
                {"completed_block_ids": [], "practice_state": invalid},
                "invalid" + str(uuid4()),
            )
    with pytest.raises(PlatformError):
        service.get_lesson(tx, other, enrollment, lesson)


def test_concurrent_identical_submissions_create_one_attempt_and_event(learning_db):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    tx, actor, _, release, lesson, block, _ = learning_db
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    schema = tx.scalar(text("SELECT current_schema()"))
    registry = tx.info["platform_registry"]
    tx.commit()
    barrier = Barrier(2)
    engine = make_engine(
        os.environ.get("PLATFORM_TEST_DATABASE_URL") or os.environ["PLATFORM_DATABASE_URL"]
    )

    def submit():
        with engine.connect() as connection:
            connection.execute(text(f"SET search_path TO {schema}"))
            connection.commit()
            with Session(connection) as session, session.begin():
                session.info["platform_registry"] = registry
                barrier.wait(timeout=10)
                return service.submit_attempt(
                    session,
                    actor,
                    enrollment,
                    lesson,
                    block,
                    {"value": True},
                    "same-concurrent-key",
                )

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = list(pool.map(lambda _: submit(), range(2)))
        assert first == second
        assert tx.scalar(select(func.count()).select_from(Attempt)) == 1
        assert (
            tx.scalar(
                select(func.count())
                .select_from(OutboxEvent)
                .where(OutboxEvent.event_type == "learning.attempt_submitted.v1")
            )
            == 1
        )
    finally:
        engine.dispose()


def test_frozen_learning_migrations_add_practice_and_database_attempt_fence(learning_db):
    import importlib.util
    from pathlib import Path

    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy.exc import DBAPIError

    tx, actor, _, release, lesson, block, _ = learning_db
    connection = tx.connection()
    # Only learning tables in this disposable fixture schema are rebuilt.
    for table in (
        "platform_learning_activity",
        "platform_learning_commands",
        "platform_learning_notes",
        "platform_learning_attempts",
        "platform_learning_progress",
        "platform_learning_enrollments",
    ):
        connection.execute(text(f"DROP TABLE {table}"))
    migrations = Path(__file__).resolve().parents[3] / "platform_migrations" / "versions"

    def load(name):
        spec = importlib.util.spec_from_file_location(name, migrations / f"{name}.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    with Operations.context(MigrationContext.configure(connection)):
        load("0003_learning").upgrade()
        columns = (
            connection.execute(
                text(
                    "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='platform_learning_progress'"
                )
            )
            .scalars()
            .all()
        )
        assert "practice_state" not in columns
        load("0009_learning_practice").upgrade()
        load("0009_learning_practice").upgrade()  # transitional existing column is safe
        load("0016_learner_activity_notifications").upgrade()  # rebuilds the activity log
    enrollment = UUID(service.enroll(tx, actor, release.id, "enroll")["id"])
    attempt = service.submit_attempt(
        tx, actor, enrollment, lesson, block, {"value": True}, "attempt"
    )
    with pytest.raises(DBAPIError, match="immutable"):
        with tx.begin_nested():
            tx.execute(
                text("UPDATE platform_learning_attempts SET score=0 WHERE id=:id"),
                {"id": attempt["id"]},
            )
    assert tx.get(Attempt, UUID(attempt["id"])).score == 1
