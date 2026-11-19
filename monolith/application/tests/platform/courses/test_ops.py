"""Draft operations API (C7): typed ops applied atomically under revision checks."""

import copy
import json
from pathlib import Path
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.courses.ops import OpError, apply_ops
from mytutoros.platform.database import session_scope
from mytutoros.platform.identity.models import Membership
from mytutoros.platform.ratelimit import RateDecision
from mytutoros.platform.sharing.models import CourseGrant

FIXTURE_DIR = Path(__file__).resolve().parents[2] / "fixtures" / "draft_ops"
OP_FIXTURES = sorted(path for path in FIXTURE_DIR.glob("*.json") if path.name != "errors.json")
ERROR_CASES = json.loads((FIXTURE_DIR / "errors.json").read_text(encoding="utf-8"))["cases"]
MODULE_NUMBERS = "10000000-0000-4000-8000-000000000001"
MODULE_GEOMETRY = "10000000-0000-4000-8000-000000000002"
LESSON_INTEGERS = "20000000-0000-4000-8000-000000000001"
BLOCK_RICH = "30000000-0000-4000-8000-000000000001"


def _fixture(name):
    return json.loads((FIXTURE_DIR / name).read_text(encoding="utf-8"))


def _quiz_without_answer(block_id):
    return {
        "id": block_id,
        "type": "quiz.true_false",
        "schemaVersion": 1,
        "data": {"prompt": "No answer given"},
    }


@pytest.mark.parametrize("path", OP_FIXTURES, ids=lambda path: path.stem)
def test_op_fixture_produces_expected_content(path):
    case = json.loads(path.read_text(encoding="utf-8"))
    # The fixture is the literal contract for the TypeScript port: no normalization.
    assert apply_ops(case["input"], case["ops"]) == case["expected"]


@pytest.mark.parametrize("case", ERROR_CASES, ids=lambda case: case["name"])
def test_error_fixture_reports_index_and_reason(case):
    with pytest.raises(OpError) as raised:
        apply_ops(case["input"], case["ops"])
    assert (raised.value.index, raised.value.code) == (
        case["error"]["index"],
        case["error"]["reason"],
    )


def test_ops_are_atomic_and_leave_the_input_unchanged():
    content = json.loads((FIXTURE_DIR / "remove_block.json").read_text(encoding="utf-8"))["input"]
    before = copy.deepcopy(content)
    ops = [
        {"op": "update_module", "id": MODULE_NUMBERS, "patch": {"title": "Whole numbers"}},
        {"op": "remove_block", "id": BLOCK_RICH},
        {
            "op": "add_block",
            "lesson_id": LESSON_INTEGERS,
            "index": 0,
            "block": _quiz_without_answer(str(uuid4())),
        },
        {"op": "move_module", "id": MODULE_GEOMETRY, "index": 0},
        {"op": "remove_module", "id": MODULE_GEOMETRY},
    ]
    with pytest.raises(OpError) as raised:
        apply_ops(content, ops)
    assert (raised.value.index, raised.value.code) == (2, "invalid_block")
    assert content == before


def _grant_read(learner_http, course, target_user_id):
    with session_scope(learner_http.pg_factory) as session:
        draft = session.get(CourseDraft, UUID(course["id"]))
        session.add(
            CourseGrant(
                course_id=draft.id,
                source_tenant_id=draft.tenant_id,
                created_by=draft.owner_id,
                scope="user",
                target_id=target_user_id,
                token_digest=None,
                actions=["course.read"],
                expires_at=None,
                revoked_at=None,
            )
        )


def _tenant_of(learner_http, course_id):
    with session_scope(learner_http.pg_factory) as session:
        return session.scalar(
            select(CourseDraft.tenant_id).where(CourseDraft.id == UUID(course_id))
        )


def _join_tenant(learner_http, user_id, tenant_id):
    with session_scope(learner_http.pg_factory) as session:
        session.add(Membership(user_id=user_id, tenant_id=tenant_id, role="member"))


def _draft_row(learner_http, course_id):
    with session_scope(learner_http.pg_factory) as session:
        draft = session.scalar(select(CourseDraft).where(CourseDraft.id == UUID(course_id)))
        return draft.revision, draft.content


def _rename_lesson(course, title):
    return {"op": "update_lesson", "id": course["lesson"], "patch": {"title": title}}


def test_ops_apply_returns_new_revision_and_content(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        response = client.post(
            f"/api/v1/courses/{course['id']}/ops",
            json={"ops": [_rename_lesson(course, "Intro, revised")]},
            headers={**headers, "If-Match": course["etag"]},
        )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["revision"] == 2
    assert response.headers["ETag"] == '"2"'
    assert body["content"]["modules"][0]["lessons"][0]["title"] == "Intro, revised"
    revision, _ = _draft_row(learner_http, course["id"])
    assert revision == 2


def test_ops_stale_revision_412(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        response = client.post(
            f"/api/v1/courses/{course['id']}/ops",
            json={"ops": [_rename_lesson(course, "Stale")]},
            headers={**headers, "If-Match": '"7"'},
        )
    assert response.status_code == 412, response.text
    assert response.json()["code"] == "revision_conflict"
    revision, content = _draft_row(learner_http, course["id"])
    assert revision == 1
    assert content["modules"][0]["lessons"][0]["title"] == "Intro"


def test_ops_are_atomic_over_http(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        response = client.post(
            f"/api/v1/courses/{course['id']}/ops",
            json={
                "ops": [
                    _rename_lesson(course, "Should not persist"),
                    {
                        "op": "add_block",
                        "lesson_id": course["lesson"],
                        "index": 1,
                        "block": _quiz_without_answer(str(uuid4())),
                    },
                ]
            },
            headers={**headers, "If-Match": course["etag"]},
        )
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "op_invalid"
    assert response.json()["details"] == {"index": 1, "reason": "invalid_block"}
    revision, content = _draft_row(learner_http, course["id"])
    assert revision == 1
    assert content["modules"][0]["lessons"][0]["title"] == "Intro"


def test_ops_validate_blocks(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        response = client.post(
            f"/api/v1/courses/{course['id']}/ops",
            json={
                "ops": [
                    {
                        "op": "add_block",
                        "lesson_id": course["lesson"],
                        "index": 0,
                        "block": _quiz_without_answer(str(uuid4())),
                    }
                ]
            },
            headers={**headers, "If-Match": course["etag"]},
        )
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "op_invalid"
    assert response.json()["details"] == {"index": 0, "reason": "invalid_block"}


def test_ops_requires_course_edit(learner_http):
    app = learner_http.app()
    with TestClient(app) as owner, TestClient(app) as viewer, TestClient(app) as outsider:
        owner_headers = learner_http.account(owner, learner_http.email())
        course = learner_http.course(owner, owner_headers)
        viewer_email = learner_http.email()
        viewer_headers = learner_http.account(viewer, viewer_email)
        viewer_id = learner_http.user_id(viewer_email)
        _grant_read(learner_http, course, viewer_id)
        # Same tenant as the course, read grant only: edit is forbidden, not hidden.
        tenant_id = _tenant_of(learner_http, course["id"])
        _join_tenant(learner_http, viewer_id, tenant_id)
        viewer_headers = {**viewer_headers, "X-Tenant-ID": str(tenant_id)}
        outsider_headers = learner_http.account(outsider, learner_http.email())
        body = {"ops": [_rename_lesson(course, "Edited by a viewer")]}
        viewer_response = viewer.post(
            f"/api/v1/courses/{course['id']}/ops",
            json=body,
            headers={**viewer_headers, "If-Match": course["etag"]},
        )
        outsider_response = outsider.post(
            f"/api/v1/courses/{course['id']}/ops",
            json=body,
            headers={**outsider_headers, "If-Match": course["etag"]},
        )
    assert viewer_response.status_code == 403, viewer_response.text
    assert outsider_response.status_code == 404, outsider_response.text
    revision, _ = _draft_row(learner_http, course["id"])
    assert revision == 1


def test_ops_cap_200(learner_http):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        response = client.post(
            f"/api/v1/courses/{course['id']}/ops",
            json={"ops": [_rename_lesson(course, "Too many")] * 201},
            headers={**headers, "If-Match": course["etag"]},
        )
    assert response.status_code == 422, response.text
    revision, _ = _draft_row(learner_http, course["id"])
    assert revision == 1


def test_multi_op_fixture_updates_content_and_revision_once(learner_http):
    case = _fixture("multi_op.json")
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        created = client.post("/api/v1/courses", json=case["input"], headers=headers)
        assert created.status_code == 201, created.text
        response = client.post(
            f"/api/v1/courses/{created.json()['id']}/ops",
            json={"ops": case["ops"]},
            headers={**headers, "If-Match": created.headers["ETag"]},
        )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["revision"] == 2
    assert response.headers["ETag"] == '"2"'
    assert body["content"] == case["expected"]
    revision, _ = _draft_row(learner_http, created.json()["id"])
    assert revision == 2


@pytest.mark.parametrize("if_match", [None, "not-a-revision"], ids=["missing", "malformed"])
def test_ops_requires_a_quoted_positive_if_match(learner_http, if_match):
    with TestClient(learner_http.app()) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        request_headers = dict(headers)
        if if_match is not None:
            request_headers["If-Match"] = if_match
        response = client.post(
            f"/api/v1/courses/{course['id']}/ops",
            json={"ops": [_rename_lesson(course, "No revision")]},
            headers=request_headers,
        )
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "validation_error"
    revision, _ = _draft_row(learner_http, course["id"])
    assert revision == 1


def test_ops_without_a_rate_limiter_is_503(learner_http):
    app = learner_http.app()
    with TestClient(app) as client:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        # Auth uses the same store; remove it only for the op request under test.
        app.state.rate_limiter = None
        response = client.post(
            f"/api/v1/courses/{course['id']}/ops",
            json={"ops": [_rename_lesson(course, "No limiter")]},
            headers={**headers, "If-Match": course["etag"]},
        )
    assert response.status_code == 503, response.text
    assert response.json()["code"] == "service_unavailable"
    revision, _ = _draft_row(learner_http, course["id"])
    assert revision == 1


class _CountingLimiter:
    """Fixed counts per key with no clock, so the suite duration cannot expire the window."""

    def __init__(self, inner):
        self.inner = inner
        self.counts = {}

    def hit(self, key, limit, window_seconds):
        count = self.counts.get(key, 0) + 1
        self.counts[key] = count
        return RateDecision(allowed=count <= limit, retry_after=window_seconds)

    def __getattr__(self, name):
        return getattr(self.inner, name)


def test_ops_rate_limited_per_user_at_120_per_minute(learner_http):
    app = learner_http.app()
    with TestClient(app) as client, TestClient(app) as other:
        headers = learner_http.account(client, learner_http.email())
        course = learner_http.course(client, headers)
        app.state.rate_limiter = _CountingLimiter(app.state.rate_limiter)
        etag = course["etag"]
        statuses = []
        for _ in range(121):
            response = client.post(
                f"/api/v1/courses/{course['id']}/ops",
                json={"ops": [_rename_lesson(course, "Rate")]},
                headers={**headers, "If-Match": etag},
            )
            statuses.append(response.status_code)
            if response.status_code == 200:
                etag = response.headers["ETag"]
        # The limit key is per user, so another user's budget is untouched.
        other_headers = learner_http.account(other, learner_http.email())
        other_course = learner_http.course(other, other_headers)
        other_response = other.post(
            f"/api/v1/courses/{other_course['id']}/ops",
            json={"ops": [_rename_lesson(other_course, "Other user")]},
            headers={**other_headers, "If-Match": other_course["etag"]},
        )
    assert statuses[:120] == [200] * 120
    assert statuses[120] == 429
    assert other_response.status_code == 200, other_response.text
