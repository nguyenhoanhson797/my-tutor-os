"""GET /api/v1/me/today: the Today aggregate contract, scoping and query bound."""

from contextlib import contextmanager
import importlib
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import event

from mytutoros.platform.context import ActorContext
from mytutoros.platform.courses import service as courses_service
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership, User
from mytutoros.platform.learning import activity
from mytutoros.platform.learning import service as learning_service
from mytutoros.platform.learning import today as today_service
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.sharing import service as sharing_service

AGGREGATE_KEYS = [
    "streak",
    "plan",
    "enrollments",
    "mastery",
    "goals",
    "recommendations",
    "courses",
    "profile",
    "ratings",
    "releases",
]

STANDALONE_PATHS = {
    "streak": "/api/v1/me/streak",
    "plan": "/api/v1/plans/today",
    "enrollments": "/api/v1/enrollments?summary=true&limit=100",
    "mastery": "/api/v1/mastery/topics",
    "goals": "/api/v1/goals?limit=100",
    "recommendations": "/api/v1/recommendations",
    "courses": "/api/v1/courses/accessible?limit=100",
    "profile": "/api/v1/learning-profile",
    "ratings": "/api/v1/catalog/listings?limit=100",
}


def _assert_contract_shape(body):
    assert isinstance(body, dict)
    assert set(body) == set(AGGREGATE_KEYS)
    assert len(body) == 10
    assert body["streak"] is None or isinstance(body["streak"], dict)
    for key in ("plan", "mastery", "recommendations"):
        assert body[key] is None or isinstance(body[key], list), key
    for key in ("enrollments", "goals", "courses"):
        assert body[key] is None or isinstance(body[key], dict), key
    assert body["profile"] is None or isinstance(body["profile"], dict)
    assert body["ratings"] is None or (
        isinstance(body["ratings"], dict) and isinstance(body["ratings"].get("items"), list)
    )
    assert isinstance(body["releases"], dict)
    for release_id, view in body["releases"].items():
        assert isinstance(release_id, str)
        assert isinstance(view, dict) and view["id"] == release_id


def _new_course_release(session, actor, title):
    lesson, block = uuid4(), uuid4()
    outline = {
        "title": title,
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
    draft = courses_service.create_course(session, actor, outline)
    release = courses_service.publish_course(session, actor, UUID(draft["id"]), 1)
    return UUID(draft["id"]), release.id


def _enroll_in_new_course(session, actor, title):
    course_id, release_id = _new_course_release(session, actor, title)
    learning_service.enroll(session, actor, release_id, f"enroll-{uuid4()}")
    return course_id, release_id


@contextmanager
def _statements_on(session):
    seen = []
    engine = session.get_bind().engine

    def record(_conn, _cursor, statement, _parameters, _context, _executemany):
        seen.append(" ".join(statement.split()))

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


def test_new_authenticated_user_gets_the_full_aggregate_matching_standalone_reads(
    learner_http,
):
    app = learner_http.app()
    with TestClient(app) as learner:
        email = learner_http.email()
        headers = learner_http.account(learner, email)
        response = learner.get("/api/v1/me/today", headers=headers)
        assert response.status_code == 200, response.text
        body = response.json()
        _assert_contract_shape(body)
        for key, path in STANDALONE_PATHS.items():
            standalone = learner.get(path, headers=headers)
            assert standalone.status_code == 200, (key, standalone.text)
            assert body[key] == standalone.json(), key
        assert body["releases"] == {}
        assert body["streak"]["current_days"] == 0
        assert body["plan"] == []
        assert body["enrollments"] == {"items": [], "next_cursor": None}
        assert body["goals"] == {"items": [], "next_cursor": None}
        assert body["courses"] == {"items": [], "next_cursor": None}
        assert body["profile"]["revision"] == 1


AUTH_REQUIRED_STANDALONE_PATHS = {
    key: path for key, path in STANDALONE_PATHS.items() if key != "ratings"
}
PANEL_TARGETS = [
    ("streak", "mytutoros.platform.learning.activity", "streak"),
    ("plan", "mytutoros.platform.planner.service", "plans_today"),
    ("enrollments", "mytutoros.platform.learning.service", "list_enrollments"),
    ("mastery", "mytutoros.platform.mastery.service", "topics"),
    ("goals", "mytutoros.platform.planner.service", "list_owned"),
    ("recommendations", "mytutoros.platform.learning.activity", "recommendations"),
    ("courses", "mytutoros.platform.courses.service", "list_accessible_courses"),
    ("profile", "mytutoros.platform.planner.service", "profile"),
    ("ratings", "mytutoros.platform.catalog.service", "search"),
]


def test_anonymous_today_caller_matches_me_read_auth_behavior(learner_http):
    app = learner_http.app()
    with TestClient(app) as anonymous:
        response = anonymous.get("/api/v1/me/today")
        assert response.status_code == 401
        assert response.json()["code"] == "unauthenticated"
        for path in ("/api/v1/me/streak", *AUTH_REQUIRED_STANDALONE_PATHS.values()):
            standalone = anonymous.get(path)
            assert standalone.status_code == 401, path
            assert standalone.json()["code"] == "unauthenticated", path
        # The catalog listing panel is the one standalone read that allows anonymous callers.
        catalog = anonymous.get(STANDALONE_PATHS["ratings"])
        assert catalog.status_code == 200, catalog.text


def test_learner_with_multiple_releases_gets_each_release_and_standalone_panels(learner_http):
    app = learner_http.app()
    email = learner_http.email()
    with TestClient(app) as learner:
        headers = learner_http.account(learner, email)
        releases = []
        for index, title in enumerate(("Algebra", "Physics", "Chemistry")):
            course = learner_http.course(learner, headers, title=title)
            release_id = learner_http.publish(learner, headers, course)
            enrolled = learner.post(
                "/api/v1/enrollments",
                json={"release_id": release_id},
                headers={**headers, "Idempotency-Key": f"enroll-today-{index}"},
            )
            assert enrolled.status_code == 201, enrolled.text
            releases.append(release_id)

        response = learner.get("/api/v1/me/today", headers=headers)
        assert response.status_code == 200, response.text
        body = response.json()
        _assert_contract_shape(body)
        assert len(body["enrollments"]["items"]) == 3
        assert {item["release_id"] for item in body["enrollments"]["items"]} == set(releases)
        assert set(body["releases"]) == set(releases)
        assert len(body["releases"]) == len(set(body["releases"])) == 3
        for release_id in releases:
            standalone = learner.get(f"/api/v1/releases/{release_id}", headers=headers)
            assert standalone.status_code == 200, standalone.text
            assert body["releases"][release_id] == standalone.json()
        for key, path in STANDALONE_PATHS.items():
            standalone = learner.get(path, headers=headers)
            assert standalone.status_code == 200, (key, standalone.text)
            assert body[key] == standalone.json(), key


@pytest.mark.parametrize(
    "key, module_name, attr", PANEL_TARGETS, ids=[row[0] for row in PANEL_TARGETS]
)
def test_today_aggregate_answers_200_when_each_panel_service_fails(
    learner_http, monkeypatch, key, module_name, attr
):
    app = learner_http.app()
    email = learner_http.email()
    with TestClient(app) as learner:
        headers = learner_http.account(learner, email)
        module = importlib.import_module(module_name)

        def fail(*_args, **_kwargs):
            raise RuntimeError(f"{key} read failed")

        monkeypatch.setattr(module, attr, fail)
        response = learner.get("/api/v1/me/today", headers=headers)
        assert response.status_code == 200, response.text
        body = response.json()
        _assert_contract_shape(body)
        assert body[key] is None
        assert body["releases"] == {}


def test_today_aggregate_isolates_one_failing_panel_keeping_all_keys(learner_http, monkeypatch):
    app = learner_http.app()
    email = learner_http.email()
    with TestClient(app) as learner:
        headers = learner_http.account(learner, email)
        from mytutoros.platform.mastery import service as mastery_service

        def fail(*_args, **_kwargs):
            raise RuntimeError("mastery read failed")

        monkeypatch.setattr(mastery_service, "topics", fail)
        response = learner.get("/api/v1/me/today", headers=headers)
        assert response.status_code == 200, response.text
        body = response.json()
        _assert_contract_shape(body)
        assert body["mastery"] is None
        assert body["releases"] == {}
        for other in AGGREGATE_KEYS:
            if other not in {"mastery", "releases"}:
                assert body[other] is not None, other


def test_today_releases_collapse_duplicate_ids_and_fail_to_an_empty_dict(learner_db, monkeypatch):
    session, actor, _outsider, enrollment, *_rest = learner_db
    release_id = str(session.get(Enrollment, enrollment).release_id)
    item = {"release_id": release_id}

    releases = today_service._releases(session, actor, {"items": [item, dict(item)]})
    assert list(releases) == [release_id]
    assert releases[release_id]["id"] == release_id

    def fail(*_args, **_kwargs):
        raise RuntimeError("release batch failed")

    monkeypatch.setattr(courses_service, "reader_releases", fail)
    assert today_service._releases(session, actor, {"items": [item]}) == {}


def test_today_aggregate_with_multiple_enrollments_has_bounded_sql(learner_db):
    session, actor, _outsider, enrollment, *_rest = learner_db
    first_release = session.get(Enrollment, enrollment).release_id
    expected = {str(first_release)}
    for title in ("Second", "Third"):
        _course_id, release_id = _enroll_in_new_course(session, actor, title)
        expected.add(str(release_id))

    with _statements_on(session) as seen:
        body = today_service.today(session, actor)

    assert set(body["releases"]) == expected
    assert len(body["enrollments"]["items"]) == 3
    assert all(item["release_id"] in expected for item in body["enrollments"]["items"])
    release_reads = [item for item in seen if "FROM platform_course_releases" in item]
    equality_reads = [item for item in release_reads if "platform_course_releases.id = " in item]
    assert equality_reads == [], seen
    bulk_id_reads = [item for item in release_reads if "platform_course_releases.id IN (" in item]
    assert equality_reads == [], release_reads
    bulk_id_reads = [item for item in release_reads if "platform_course_releases.id IN (" in item]
    bulk_course_reads = [
        item for item in release_reads if "platform_course_releases.course_id IN (" in item
    ]
    assert len(bulk_id_reads) == 4, release_reads
    assert len(bulk_course_reads) == 2, release_reads
    # 6 release reads total (measured 43 statements overall) for 3 enrollments, all batched.
    assert len(release_reads) == 6, release_reads
    assert len(seen) <= 50, len(seen)


def test_today_aggregate_omits_a_withdrawn_release(learner_db, monkeypatch):
    session, actor, _outsider, enrollment, *_rest = learner_db
    kept_release = session.get(Enrollment, enrollment).release_id
    _course_id, withdrawn_release = _enroll_in_new_course(session, actor, "Withdrawn")
    authorize = courses_service._authorize

    def deny_withdrawn(session_, actor_, action, record, kind):
        if action == "release.read" and getattr(record, "id", None) == withdrawn_release:
            raise PlatformError("not_found")
        return authorize(session_, actor_, action, record, kind)

    monkeypatch.setattr(courses_service, "_authorize", deny_withdrawn)
    body = today_service.today(session, actor)

    assert set(body["releases"]) == {str(kept_release)}
    assert str(withdrawn_release) not in body["releases"]
    assert [item["release_id"] for item in body["enrollments"]["items"]] == [str(kept_release)]
    assert body["enrollments"] == learning_service.list_enrollments(
        session, actor, limit=100, summary=True
    )
    assert body["courses"] == courses_service.list_accessible_courses(session, actor, limit=100)
    assert body["recommendations"] == activity.recommendations(session, actor)


def test_today_aggregate_excludes_other_users_and_other_tenants_releases(learner_db):
    session, actor, outsider, enrollment, *_rest = learner_db
    actor_release = session.get(Enrollment, enrollment).release_id
    _outsider_course, outsider_release = _enroll_in_new_course(session, outsider, "Outsider")

    peer = User(email=f"{uuid4()}@test.invalid", password_hash="unused", display_name="Peer")
    session.add(peer)
    session.flush()
    session.add(Membership(user_id=peer.id, tenant_id=actor.tenant_id, role="owner"))
    session.flush()
    peer_actor = ActorContext(peer.id, actor.tenant_id, uuid4())
    _peer_course, peer_release = _enroll_in_new_course(session, peer_actor, "Peer")

    body = today_service.today(session, actor)
    assert set(body["releases"]) == {str(actor_release)}
    assert [item["release_id"] for item in body["enrollments"]["items"]] == [str(actor_release)]
    assert str(outsider_release) not in body["releases"]
    assert str(peer_release) not in body["releases"]
    assert today_service.today(session, outsider)["releases"].keys() == {str(outsider_release)}
    assert today_service.today(session, peer_actor)["releases"].keys() == {str(peer_release)}


def test_today_aggregate_excludes_revoked_shared_course_like_standalone(learner_db):
    session, actor, outsider, *_rest = learner_db
    course_id, _release_id = _new_course_release(session, outsider, "Shared then revoked")
    grant, _token = sharing_service.create_grant(
        session,
        outsider,
        course_id,
        "user",
        target_id=actor.user_id,
        actions={"course.read"},
    )
    live = today_service.today(session, actor)
    assert str(course_id) in {item["id"] for item in live["courses"]["items"]}
    assert any(
        item["kind"] == "course" and item["ref"] == str(course_id)
        for item in live["recommendations"]
    )

    sharing_service.revoke_grant(session, outsider, grant.id)
    body = today_service.today(session, actor)

    assert str(course_id) not in {item["id"] for item in body["courses"]["items"]}
    assert all(
        not (item["kind"] == "course" and item["ref"] == str(course_id))
        for item in body["recommendations"]
    )
    assert body["courses"] == courses_service.list_accessible_courses(session, actor, limit=100)
    assert body["recommendations"] == activity.recommendations(session, actor)
    assert isinstance(body["profile"], dict)
    assert isinstance(body["streak"], dict)
    assert body["goals"] == {"items": [], "next_cursor": None}
    assert body["plan"] == []
    assert body["mastery"] is not None
    assert body["ratings"] is not None
    assert isinstance(body["releases"], dict)
