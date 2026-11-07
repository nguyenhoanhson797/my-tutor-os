"""L2 course notes: owner-only list, edit and delete, server-side upsert, delete all, export."""

from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import func, select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.memory import notes
from mytutoros.platform.memory import service as memory
from mytutoros.platform.memory.models import MemoryNote
from tests.platform.agent.test_limits import (
    ORIGIN,
    _CountingLimiter,
)
from tests.platform.agent.test_limits import (
    _login as limits_login,
)
from tests.platform.agent.test_limits import (
    _route_app as limits_route_app,
)

NOTE = "In Course: fast on syntax, misses decorator questions."


def _sources(count=1):
    return [{"kind": "attempt", "id": str(uuid4())} for _ in range(count)]


def _upsert(session, actor, enrollment, text=NOTE, sources=None):
    return notes.upsert_note(
        session, actor, enrollment, text, _sources() if sources is None else sources
    )


def _fact(session, actor, text="I write TypeScript"):
    return memory.create_memory(
        session, actor, {"text": text, "category": "profile", "user_confirmed": True}
    )


def _count(session, model):
    return session.scalar(select(func.count()).select_from(model))


def test_notes_are_listed_edited_and_deleted_by_their_owner_only(planner_db):
    session, actor, outsider, enrollment, *_ = planner_db
    created = _upsert(session, actor, enrollment)
    note_id = UUID(created["id"])
    assert [item["id"] for item in notes.list_notes(session, actor)] == [created["id"]]
    assert notes.list_notes(session, outsider) == []
    for attempt in (
        lambda: notes.correct_note(session, outsider, note_id, 1, "Hijacked"),
        lambda: notes.delete_note(session, outsider, note_id),
    ):
        with pytest.raises(PlatformError) as error:
            attempt()
        assert error.value.code == "not_found"

    edited = notes.correct_note(session, actor, note_id, 1, "In Course: prefers examples.")
    assert edited["text"] == "In Course: prefers examples."
    assert edited["edited_by_user"] is True and edited["revision"] == 2
    with pytest.raises(PlatformError) as error:
        notes.correct_note(session, actor, note_id, 1, "Stale edit")
    assert error.value.code == "revision_conflict"

    notes.delete_note(session, actor, note_id)
    assert notes.list_notes(session, actor) == []


def test_upsert_replaces_the_note_for_the_same_enrollment(planner_db):
    session, actor, outsider, enrollment, *_ = planner_db
    first = _upsert(session, actor, enrollment)
    second_sources = _sources(2)
    second = _upsert(
        session, actor, enrollment, "In Course: now fast on decorators.", second_sources
    )
    assert second["id"] == first["id"]
    assert second["revision"] == first["revision"] + 1
    assert second["sources"] == second_sources and second["edited_by_user"] is False
    assert _count(session, MemoryNote) == 1
    with pytest.raises(PlatformError) as error:
        _upsert(session, outsider, enrollment)
    assert error.value.code == "not_found"


@pytest.mark.parametrize(
    "arguments",
    [
        {"text": ""},
        {"text": "x" * 2001},
        {"sources": []},
        {"sources": [{"kind": "rumor", "id": "1"}]},
    ],
)
def test_upsert_rejects_bad_input(planner_db, arguments):
    session, actor, _, enrollment, *_ = planner_db
    with pytest.raises(PlatformError) as error:
        _upsert(session, actor, enrollment, **arguments)
    assert error.value.code == "validation_error"
    assert _count(session, MemoryNote) == 0


def test_upsert_skips_a_note_the_learner_edited_and_does_nothing_when_off(planner_db):
    session, actor, _, enrollment, *_ = planner_db
    created = _upsert(session, actor, enrollment)
    notes.correct_note(session, actor, UUID(created["id"]), 1, "My own wording")
    assert _upsert(session, actor, enrollment, "Machine wording") is None
    assert notes.list_notes(session, actor)[0]["text"] == "My own wording"

    notes.delete_note(session, actor, UUID(created["id"]))
    memory.preferences(session, actor, False)
    assert _upsert(session, actor, enrollment) is None
    assert _count(session, MemoryNote) == 0


def test_delete_all_removes_facts_and_notes_but_keeps_the_switch_and_other_learners(planner_db):
    session, actor, outsider, enrollment, *_ = planner_db
    _fact(session, actor)
    _fact(session, actor, "I want to build data pipelines")
    _upsert(session, actor, enrollment)
    kept = _fact(session, outsider, "Someone else's fact")
    memory.preferences(session, actor, False)

    assert memory.delete_all_memory(session, actor) == {"facts": 2, "notes": 1}
    assert memory.export_memory(session, actor)["items"] == []
    assert notes.list_notes(session, actor) == []
    assert memory.preferences(session, actor)["personalization"] is False
    assert [item["id"] for item in memory.export_memory(session, outsider)["items"]] == [kept["id"]]
    assert memory.delete_all_memory(session, actor) == {"facts": 0, "notes": 0}


def test_export_includes_notes_next_to_facts_with_their_source(planner_db):
    session, actor, outsider, enrollment, *_ = planner_db
    _fact(session, actor)
    _upsert(session, actor, enrollment)
    exported = memory.export_memory(session, actor)
    assert exported["schema_version"] == 1
    assert [item["source"] for item in exported["items"]] == ["user"]
    [note] = exported["notes"]
    assert note["text"] == NOTE and note["sources"]
    assert memory.export_memory(session, outsider)["notes"] == []


def test_the_note_and_delete_all_routes(planner_db, pg_factory, tmp_path):
    session, actor, _, enrollment, *_ = planner_db
    created = _upsert(session, actor, enrollment)
    _fact(session, actor)
    app, email, *_ = limits_route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    with TestClient(app) as learner:
        limits_login(learner, email)
        csrf = learner.get("/api/v1/auth/session").json()["csrf_token"]
        headers = {**ORIGIN, "X-CSRF-Token": csrf}
        listed = learner.get("/api/v1/memory/notes")
        assert [item["id"] for item in listed.json()["items"]] == [created["id"]]

        edit = learner.patch(
            f"/api/v1/memory/notes/{created['id']}",
            json={"text": "In Course: prefers examples."},
            headers={**headers, "If-Match": '"1"'},
        )
        assert edit.status_code == 200, edit.text
        assert edit.json()["revision"] == 2
        stale = learner.patch(
            f"/api/v1/memory/notes/{created['id']}",
            json={"text": "Stale"},
            headers={**headers, "If-Match": '"1"'},
        )
        assert stale.status_code == 412
        assert (
            learner.patch(
                f"/api/v1/memory/notes/{created['id']}", json={"text": "x"}, headers=headers
            ).status_code
            == 422
        )
        assert learner.delete(f"/api/v1/memory/notes/{created['id']}").status_code == 403

        removed = learner.delete(f"/api/v1/memory/notes/{created['id']}", headers=headers)
        assert removed.status_code == 204
        assert learner.get("/api/v1/memory/notes").json()["items"] == []

        wiped = learner.delete("/api/v1/memory", headers=headers)
        assert wiped.status_code == 200, wiped.text
        assert wiped.json() == {"facts": 1, "notes": 0}
        assert learner.get("/api/v1/memory").json()["items"] == []
