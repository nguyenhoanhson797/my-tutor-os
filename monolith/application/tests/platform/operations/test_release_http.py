from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses.models import CourseDraft, CourseRelease, ReleaseAnswer
from mytutoros.platform.courses.service import create_course, publish_course
from mytutoros.platform.identity.service import create_session, signup
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle


def test_http_deleted_creator_quarantine_classify_existing_reader_only(pg_factory, tmp_path):
    ledger = tmp_path / "ledger"
    ledger.touch()

    class EmptyStorage:
        def delete(self, key):
            raise AssertionError("No synthetic assets")

    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
        storage=EmptyStorage(),
        workspace_adapter=WorkspaceLifecycle(tmp_path / "sdk"),
        cache_adapter=DisposableCaches(),
    )
    with pg_factory() as session, session.begin():
        for model in (CourseDraft, CourseRelease, ReleaseAnswer, Enrollment):
            model.__table__.create(session.connection(), checkfirst=True)
        users = []
        for name in ("creator", "learner", "operator"):
            user, tenant = signup(
                session, f"{name}-{uuid4()}@test.invalid", "synthetic-password-123", name
            )
            user.is_operator = name == "operator"
            auth, token = create_session(session, user, tenant)
            users.append((user, tenant, auth, token))
        owner, source, auth, _ = users[0]
        session.info["platform_registry"] = app.state.registry
        actor = ActorContext(
            owner.id,
            source.id,
            auth.id,
            frozenset({"owner"}),
            frozenset({"course.edit", "course.publish"}),
        )
        lesson_id = uuid4()
        draft = create_course(
            session,
            actor,
            {
                "title": "Synthetic instruction",
                "modules": [
                    {
                        "id": str(uuid4()),
                        "title": "Synthetic module",
                        "position": 0,
                        "lessons": [
                            {
                                "id": str(lesson_id),
                                "title": "Synthetic lesson",
                                "position": 0,
                                "blocks": [
                                    {
                                        "id": str(uuid4()),
                                        "type": "heading",
                                        "schemaVersion": 1,
                                        "data": {"text": "Synthetic learning", "level": 2},
                                    }
                                ],
                            }
                        ],
                    }
                ],
            },
        )
        release = publish_course(session, actor, UUID(draft["id"]), 1)
        release_id, content_hash = release.id, release.content_hash
        session.add(
            Enrollment(
                tenant_id=users[1][1].id,
                learner_id=users[1][0].id,
                course_id=release.course_id,
                release_id=release.id,
            )
        )
    with TestClient(app) as client:

        def as_user(index):
            client.cookies.set("mt_session", users[index][3])
            return {
                "Origin": "http://localhost:3000",
                "X-CSRF-Token": users[index][2].csrf_token,
                "X-Tenant-ID": str(users[index][1].id),
            }

        headers = as_user(0)
        deletion = client.post(
            "/api/v1/account/delete",
            json={"password": "synthetic-password-123", "confirmation": "DELETE"},
            headers=headers,
        )
        assert deletion.status_code == 200 and deletion.json()["status"] == "quarantined_review"
        headers = as_user(1)
        assert client.get(f"/api/v1/releases/{release_id}", headers=headers).status_code == 404
        operator_headers = as_user(2)
        classified = client.post(
            f"/api/v1/account/instruction/{release_id}/classify",
            json={"state": "retained_instruction", "confirmation": "CLASSIFY"},
            headers=operator_headers,
        )
        assert classified.status_code == 200
        assert (
            client.get(f"/api/v1/releases/{release_id}", headers=operator_headers).status_code
            == 404
        )
        denied = client.post(
            "/api/v1/enrollments",
            json={"release_id": str(release_id)},
            headers={**operator_headers, "Idempotency-Key": "new-reader"},
        )
        assert denied.status_code == 404
        headers = as_user(1)
        retained = client.get(f"/api/v1/releases/{release_id}", headers=headers)
        assert retained.status_code == 200 and retained.json()["content_hash"] == content_hash
        assert (
            client.get(
                f"/api/v1/releases/{release_id}/lessons/{lesson_id}", headers=headers
            ).status_code
            == 200
        )
        headers = as_user(2)
        assert (
            client.post(
                f"/api/v1/account/instruction/{release_id}/classify",
                json={"state": "takedown", "confirmation": "CLASSIFY"},
                headers=headers,
            ).status_code
            == 200
        )
        headers = as_user(1)
        assert client.get(f"/api/v1/releases/{release_id}", headers=headers).status_code == 404
