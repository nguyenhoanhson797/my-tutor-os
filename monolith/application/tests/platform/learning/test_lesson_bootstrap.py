"""GET /api/v1/enrollments/{id}/lessons/{lessonId}/bootstrap: the lesson page in one read.

The contract the lesson player is built against (item 472 slice 2): every key equals the
standalone read it replaces, always present, scoped to the signed-in learner, with the
standalone routes' own 404 for another learner's enrollment or an unknown lesson. A domain
that fails answers its key's fallback rather than a 500 for the page.
"""

from uuid import uuid4

from fastapi.testclient import TestClient

from mytutoros.platform.learning import lesson_bootstrap as lesson_bootstrap_service

BOOTSTRAP_KEYS = [
    "enrollment",
    "release",
    "lesson",
    "attempts",
    "notes",
    "thread",
    "lesson_settings",
]


def _assert_contract_shape(body):
    assert isinstance(body, dict)
    assert set(body) == set(BOOTSTRAP_KEYS)
    assert len(body) == len(BOOTSTRAP_KEYS)
    assert isinstance(body["enrollment"], dict)
    assert isinstance(body["lesson"], dict)
    assert isinstance(body["release"], dict)
    assert isinstance(body["attempts"], dict)
    assert set(body["attempts"]) >= {"items", "next_cursor"}
    assert isinstance(body["attempts"]["items"], list)
    assert isinstance(body["notes"], dict)
    assert isinstance(body["thread"], dict)
    assert isinstance(body["thread"]["turns"], list)
    assert isinstance(body["lesson_settings"], dict)
    assert set(body["lesson_settings"]) == {"view", "lead"}


def _enrolled(learner_http, learner, headers, title="Algebra", blocks=None):
    course = learner_http.course(learner, headers, title=title, blocks=blocks)
    release_id = learner_http.publish(learner, headers, course)
    enrolled = learner.post(
        "/api/v1/enrollments",
        json={"release_id": release_id},
        headers={**headers, "Idempotency-Key": f"enroll-{uuid4()}"},
    )
    assert enrolled.status_code == 201, enrolled.text
    return {
        "course": course,
        "release_id": release_id,
        "enrollment_id": enrolled.json()["id"],
        "path": f"/api/v1/enrollments/{enrolled.json()['id']}/lessons/{course['lesson']}/bootstrap",
    }


def _write_note(learner, headers, enrollment_id, block_id, text):
    saved = learner.put(
        f"/api/v1/enrollments/{enrollment_id}/notes/{block_id}",
        json={"text": text, "reflection": "", "bookmarked": False},
        headers=headers,
    )
    assert saved.status_code == 200, saved.text
    return saved.json()


def _create_agent_tables(learner_http):
    """The agent tables the lesson thread reads; the HTTP fixture only builds its own."""
    from mytutoros.platform.agent.models import AgentConversation, AgentTask

    with learner_http.pg_factory() as session:
        for model in (AgentConversation, AgentTask):
            model.__table__.create(session.get_bind(), checkfirst=True)
        session.commit()


def test_a_learner_gets_every_lesson_read_in_one_answer(learner_http):
    app = learner_http.app()
    _create_agent_tables(learner_http)
    with TestClient(app) as learner:
        headers = learner_http.account(learner, learner_http.email())
        enrolled = _enrolled(learner_http, learner, headers)
        enrollment_id, lesson_id, block_id = (
            enrolled["enrollment_id"],
            enrolled["course"]["lesson"],
            enrolled["course"]["block"],
        )
        note = _write_note(learner, headers, enrollment_id, block_id, "Remember this.")

        response = learner.get(enrolled["path"], headers=headers)
        assert response.status_code == 200, response.text
        body = response.json()
        _assert_contract_shape(body)

        # Each key is the standalone read the lesson page used to make, unchanged.
        assert (
            body["enrollment"]
            == learner.get(f"/api/v1/enrollments/{enrollment_id}", headers=headers).json()
        )
        assert (
            body["release"]
            == learner.get(f"/api/v1/releases/{enrolled['release_id']}", headers=headers).json()
        )
        assert (
            body["lesson"]
            == learner.get(
                f"/api/v1/enrollments/{enrollment_id}/lessons/{lesson_id}", headers=headers
            ).json()
        )
        assert (
            body["attempts"]
            == learner.get(
                f"/api/v1/enrollments/{enrollment_id}/attempts?lesson_id={lesson_id}&limit=100",
                headers=headers,
            ).json()
        )
        assert (
            body["thread"]
            == learner.get(
                f"/api/v1/agent/lesson-threads/{enrollment_id}/{lesson_id}", headers=headers
            ).json()
        )
        assert (
            body["lesson_settings"]
            == learner.get("/api/v1/lesson-settings", headers=headers).json()
        )

        # A lesson with no attempt answers an empty page, and the note is where it was written.
        assert body["attempts"]["items"] == []
        assert body["thread"]["turns"] == []
        assert body["notes"] == {str(block_id): note}
        assert body["lesson"]["lesson"]["id"] == lesson_id
        assert [block["id"] for block in body["lesson"]["lesson"]["blocks"]] == [block_id]


def test_attempts_a_learner_submitted_come_back_with_the_lesson(learner_http):
    app = learner_http.app()
    with TestClient(app) as learner:
        headers = learner_http.account(learner, learner_http.email())
        enrolled = _enrolled(learner_http, learner, headers)
        enrollment_id, lesson_id, block_id = (
            enrolled["enrollment_id"],
            enrolled["course"]["lesson"],
            enrolled["course"]["block"],
        )
        attempt = learner.post(
            f"/api/v1/enrollments/{enrollment_id}/attempts",
            json={"lesson_id": lesson_id, "block_id": block_id, "response": {"value": True}},
            headers={**headers, "Idempotency-Key": "attempt-bootstrap"},
        )
        assert attempt.status_code == 200, attempt.text

        body = learner.get(enrolled["path"], headers=headers).json()
        _assert_contract_shape(body)
        assert [
            (item["block_id"], item["attempt_number"]) for item in body["attempts"]["items"]
        ] == [(block_id, 1)]
        assert (
            body["attempts"]
            == learner.get(
                f"/api/v1/enrollments/{enrollment_id}/attempts?lesson_id={lesson_id}&limit=100",
                headers=headers,
            ).json()
        )


def test_a_lesson_with_no_quiz_answers_empty_attempts_and_no_note_reads(learner_http):
    app = learner_http.app()
    with TestClient(app) as learner:
        headers = learner_http.account(learner, learner_http.email())
        reading = {
            "id": str(uuid4()),
            "type": "rich_text",
            "schemaVersion": 1,
            "data": {"markdown": "Read this."},
        }
        enrolled = _enrolled(learner_http, learner, headers, title="Reading", blocks=[reading])
        response = learner.get(enrolled["path"], headers=headers)
        assert response.status_code == 200, response.text
        body = response.json()
        _assert_contract_shape(body)
        assert body["attempts"] == {"items": [], "next_cursor": None}
        assert body["notes"] == {}


def test_no_note_and_a_note_on_another_lesson_stay_out_of_the_notes_map(learner_http):
    app = learner_http.app()
    with TestClient(app) as learner:
        headers = learner_http.account(learner, learner_http.email())
        first = _enrolled(learner_http, learner, headers, title="First")
        second = _enrolled(learner_http, learner, headers, title="Second")
        _write_note(
            learner, headers, second["enrollment_id"], second["course"]["block"], "Only here."
        )

        body = learner.get(first["path"], headers=headers).json()
        assert body["notes"] == {}
        theirs = learner.get(second["path"], headers=headers).json()
        assert list(theirs["notes"]) == [second["course"]["block"]]


def test_another_learners_enrollment_and_an_unknown_lesson_answer_404(learner_http):
    app = learner_http.app()
    with TestClient(app) as learner, TestClient(app) as other:
        headers = learner_http.account(learner, learner_http.email())
        other_headers = learner_http.account(other, learner_http.email())
        enrolled = _enrolled(learner_http, learner, headers)

        refused = other.get(enrolled["path"], headers=other_headers)
        assert refused.status_code == 404, refused.text
        assert refused.json()["code"] == "not_found"
        # The same refusal its own standalone reads give.
        assert (
            other.get(
                f"/api/v1/enrollments/{enrolled['enrollment_id']}", headers=other_headers
            ).status_code
            == 404
        )
        assert (
            other.get(
                f"/api/v1/enrollments/{enrolled['enrollment_id']}/lessons/{enrolled['course']['lesson']}",
                headers=other_headers,
            ).status_code
            == 404
        )

        unknown = learner.get(
            f"/api/v1/enrollments/{enrolled['enrollment_id']}/lessons/{uuid4()}/bootstrap",
            headers=headers,
        )
        assert unknown.status_code == 404, unknown.text
        assert unknown.json()["code"] == "not_found"

        unknown_enrollment = learner.get(
            f"/api/v1/enrollments/{uuid4()}/lessons/{enrolled['course']['lesson']}/bootstrap",
            headers=headers,
        )
        assert unknown_enrollment.status_code == 404, unknown_enrollment.text


def test_anonymous_callers_are_refused_like_every_lesson_read(learner_http):
    app = learner_http.app()
    with TestClient(app) as learner:
        headers = learner_http.account(learner, learner_http.email())
        enrolled = _enrolled(learner_http, learner, headers)
    with TestClient(app) as anonymous:
        response = anonymous.get(enrolled["path"])
        assert response.status_code == 401, response.text
        assert response.json()["code"] == "unauthenticated"
        standalone = anonymous.get(
            f"/api/v1/enrollments/{enrolled['enrollment_id']}/lessons/{enrolled['course']['lesson']}"
        )
        assert standalone.status_code == 401
        assert standalone.json()["code"] == "unauthenticated"


def test_one_failing_domain_answers_its_fallback_and_the_rest_of_the_page(
    learner_http, monkeypatch
):
    app = learner_http.app()
    with TestClient(app) as learner:
        headers = learner_http.account(learner, learner_http.email())
        enrolled = _enrolled(learner_http, learner, headers)

        def fail(*_args, **_kwargs):
            raise RuntimeError("thread read failed")

        monkeypatch.setattr(lesson_bootstrap_service, "_thread", fail)
        body = learner.get(enrolled["path"], headers=headers)
        assert body.status_code == 200, body.text
        view = body.json()
        _assert_contract_shape(view)
        assert view["thread"] == {"conversation_id": None, "turns": []}
        assert view["lesson"] is not None and view["enrollment"] is not None

        from mytutoros.platform.learning import service as learning_service

        def broken_attempts(*_args, **_kwargs):
            raise RuntimeError("attempts read failed")

        monkeypatch.setattr(learning_service, "list_attempts", broken_attempts)
        body = learner.get(enrolled["path"], headers=headers)
        assert body.status_code == 200, body.text
        view = body.json()
        # The key is still present, answered as null: the client reads attempts on its own.
        assert set(view) == set(BOOTSTRAP_KEYS)
        assert view["attempts"] is None
        # The reader itself still answers, so the page draws and reads attempts alone.
        assert isinstance(view["lesson"], dict)
        assert view["notes"] == {}
