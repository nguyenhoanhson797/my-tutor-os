"""Draft preview (Task 0.5): learner projection of the authoring draft, edit access only."""

from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.database import session_scope
from mytutoros.platform.identity.models import Membership
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.sharing.models import CourseGrant


def _tenant_of(learner_http, user_id):
    with session_scope(learner_http.pg_factory) as session:
        return session.scalar(select(Membership.tenant_id).where(Membership.user_id == user_id))


def _blocks():
    return [
        {
            "id": str(uuid4()),
            "type": "rich_text",
            "schemaVersion": 1,
            "data": {"markdown": "Visible to learners"},
        },
        {
            "id": str(uuid4()),
            "type": "rich_text",
            "schemaVersion": 1,
            "data": {"markdown": "Instructor notes"},
            "visibility": "instructor",
        },
        {
            "id": str(uuid4()),
            "type": "quiz.true_false",
            "schemaVersion": 1,
            "data": {
                "prompt": "Two plus two is four?",
                "answer": {"value": True},
                "explanation": "Basic arithmetic.",
            },
        },
    ]


def _course_with_blocks(learner_http, client, headers):
    blocks = _blocks()
    course = learner_http.course(client, headers, blocks=blocks)
    return course, blocks


def test_preview_returns_lesson_projection_without_answers_or_instructor_blocks(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course, blocks = _course_with_blocks(learner_http, client, headers)
        response = client.get(
            f"/api/v1/courses/{course['id']}/preview",
            params={"lesson_id": course["lesson"]},
            headers=headers,
        )
    assert response.status_code == 200, response.text
    lesson = response.json()
    assert lesson["id"] == course["lesson"]
    returned = {block["id"]: block for block in lesson["blocks"]}
    assert blocks[1]["id"] not in returned
    assert blocks[0]["id"] in returned
    quiz = returned[blocks[2]["id"]]
    assert "answer" not in quiz["data"]
    assert "explanation" not in quiz["data"]
    assert quiz["data"]["prompt"] == "Two plus two is four?"
    assert all(block.get("visibility") != "instructor" for block in lesson["blocks"])


def test_preview_without_lesson_id_returns_the_projected_draft(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course, blocks = _course_with_blocks(learner_http, client, headers)
        response = client.get(f"/api/v1/courses/{course['id']}/preview", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["id"] == course["id"]
    lessons = [lesson for module in body["modules"] for lesson in module["lessons"]]
    assert len(lessons) == 1
    ids = {block["id"] for block in lessons[0]["blocks"]}
    assert ids == {blocks[0]["id"], blocks[2]["id"]}
    assert all("answer" not in block["data"] for block in lessons[0]["blocks"])


def test_preview_unknown_lesson_is_not_found(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        response = client.get(
            f"/api/v1/courses/{course['id']}/preview",
            params={"lesson_id": str(uuid4())},
            headers=headers,
        )
    assert response.status_code == 404, response.text


def _enroll_learner(learner_http, course, release_id, learner_id, owner_tenant):
    with session_scope(learner_http.pg_factory) as session:
        draft = session.get(CourseDraft, UUID(course["id"]))
        session.add(
            CourseGrant(
                course_id=draft.id,
                source_tenant_id=draft.tenant_id,
                created_by=draft.owner_id,
                scope="user",
                target_id=learner_id,
                token_digest=None,
                actions=["course.read", "release.read"],
                expires_at=None,
                revoked_at=None,
            )
        )
        session.add(Membership(user_id=learner_id, tenant_id=owner_tenant, role="member"))
        session.add(
            Enrollment(
                tenant_id=owner_tenant,
                learner_id=learner_id,
                course_id=draft.id,
                release_id=UUID(release_id),
            )
        )


def test_learner_of_a_release_cannot_preview_the_draft(learner_http):
    with TestClient(learner_http.app()) as client:
        owner_email = learner_http.email()
        owner_headers = learner_http.account(client, owner_email)
        owner_id = learner_http.user_id(owner_email)
        owner_tenant = _tenant_of(learner_http, owner_id)
        course = learner_http.course(client, owner_headers)
        published = client.post(
            f"/api/v1/courses/{course['id']}/publish",
            headers={**owner_headers, "If-Match": course["etag"]},
        )
        assert published.status_code == 201, published.text
        release_id = published.json()["id"]

        learner_email = learner_http.email()
        client.cookies.clear()
        learner_headers = learner_http.account(client, learner_email)
        learner_id = learner_http.user_id(learner_email)
        _enroll_learner(learner_http, course, release_id, learner_id, owner_tenant)
        response = client.get(
            f"/api/v1/courses/{course['id']}/preview",
            headers={**learner_headers, "X-Tenant-ID": str(owner_tenant)},
        )
    assert response.status_code == 403, response.text


def test_preview_is_hidden_from_another_tenant(learner_http):
    with TestClient(learner_http.app()) as client:
        owner_headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, owner_headers)
        client.cookies.clear()
        outsider_headers = learner_http.account(client, learner_http.email())
        response = client.get(f"/api/v1/courses/{course['id']}/preview", headers=outsider_headers)
    assert response.status_code == 404, response.text
