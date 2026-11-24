"""The accept result, what a proposal card draws, and what ``app.open`` checks before a button exists.

Offline: the database-backed accept and the path services have their own lane. These cases pin the
shapes the web reads (the accept target, the outline, before and after, the stored navigations and
memory), and the checks that stand between the model's id and a button.
"""

import asyncio
from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import creation, events, modes, path_proposals, policy
from mytutoros.platform.agent.conversations import conversation_view
from mytutoros.platform.agent.navigation import (
    NavigationRecorder,
    resolve_target,
    target_of,
    valid_navigations,
)
from mytutoros.platform.agent.path_proposals import PathRecorder
from mytutoros.platform.agent.preview import valid_preview
from mytutoros.platform.agent.proposals import ProposalRecorder, event_payload, lesson_of_update
from mytutoros.platform.agent.tools.navigation_tools import AppOpenTool
from mytutoros.platform.errors import PlatformError

MODULE = str(uuid4())
LESSON = str(uuid4())
COURSE = str(uuid4())
OWN_PATH = str(uuid4())
A, B, C = str(uuid4()), str(uuid4()), str(uuid4())
TITLES = {A: "Intro to Python", B: "Loops", C: "Functions"}


def run(tool, **kwargs):
    return asyncio.run(tool.execute(**kwargs))


def course_content():
    return {
        "title": "Python from Zero",
        "description": "",
        "modules": [
            {
                "id": MODULE,
                "title": "Start",
                "position": 0,
                "lessons": [
                    {"id": LESSON, "title": "Lesson", "position": 0, "blocks": []},
                ],
            }
        ],
    }


# -- the accept result -------------------------------------------------------------------------


def test_creating_a_course_names_the_course_it_made():
    draft = {"id": str(uuid4()), "title": "Python from Zero", "revision": 1, "tenant_id": "t"}
    proposal = {"id": str(uuid4()), "kind": "create_course", "status": "accepted"}
    result = creation._accept_result(proposal, draft)
    assert result["target"] == {
        "kind": "course",
        "id": draft["id"],
        "title": "Python from Zero",
        "action": "created",
    }
    assert result["course"]["id"] == draft["id"]


def test_a_path_result_says_created_or_updated():
    detail = {"id": OWN_PATH, "title": "Python path", "revision": 2, "item_count": 2}
    created = path_proposals._result({"id": str(uuid4()), "path_id": None}, detail)
    updated = path_proposals._result({"id": str(uuid4()), "path_id": OWN_PATH}, detail)
    assert created["target"]["action"] == "created"
    assert updated["target"] == {
        "kind": "path",
        "id": OWN_PATH,
        "title": "Python path",
        "action": "updated",
    }


def test_a_result_names_the_lesson_only_when_one_lesson_was_edited():
    one = [{"op": "update_lesson", "id": LESSON, "patch": {"title": "Renamed"}}]
    assert lesson_of_update(one) == LESSON
    assert (
        lesson_of_update(one + [{"op": "update_lesson", "id": str(uuid4()), "patch": {}}]) is None
    )
    assert lesson_of_update([{"op": "add_module", "module": {"title": "New"}}]) is None


# -- what the card draws -----------------------------------------------------------------------


def test_a_new_course_card_gets_its_modules_and_lessons():
    recorder = creation.CourseCreationRecorder()
    recorder.stage(
        {
            "title": "Python from Zero",
            "summary": "A first course.",
            "outline": [
                {"title": "Start", "lessons": ["Install", "Hello"]},
                {"title": "Loops", "lessons": ["For", "While"]},
            ],
        }
    )
    payload = event_payload(recorder.snapshot(proposal_id=str(uuid4())))
    assert payload["preview"] == {
        "outline": [
            {"title": "Start", "lessons": ["Install", "Hello"]},
            {"title": "Loops", "lessons": ["For", "While"]},
        ]
    }
    assert valid_preview(None)


def test_an_edit_records_the_value_it_replaces():
    recorder = ProposalRecorder(course_id="c1", base_revision=1, base_content=course_content())
    recorder.propose({"op": "update_lesson", "id": LESSON, "patch": {"title": "Lesson, renamed"}})
    snapshot = recorder.snapshot(proposal_id=str(uuid4()))
    assert snapshot["preview"] == {
        "fields": [
            {"scope": "lesson", "field": "title", "before": "Lesson", "after": "Lesson, renamed"}
        ]
    }
    assert event_payload(snapshot)["preview"] == snapshot["preview"]


class FakePathAccess:
    """A path the person owns, holding the releases in ``items``, plus the courses they can add."""

    def __init__(self, items=()):
        self.items = list(items)
        self.revision = 3

    def check_release(self, release_id):
        if release_id not in TITLES:
            raise PlatformError("validation_error")
        return TITLES[release_id]

    def load(self, path_id):
        return self.revision, [
            {"release_id": release, "note": None, "title": TITLES[release]}
            for release in self.items
        ]


def test_a_path_edit_shows_the_courses_before_and_after():
    path_id = str(uuid4())
    recorder = PathRecorder(FakePathAccess(items=[B, A]))
    recorder.add(path_id, C, None, None)
    recorder.remove(path_id, B)
    snapshot = recorder.snapshot(proposal_id=str(uuid4()))
    assert snapshot["preview"] == {
        "before": ["Loops", "Intro to Python"],
        "after": ["Intro to Python", "Functions"],
    }


def test_a_new_path_shows_nothing_before_and_its_courses_after():
    recorder = PathRecorder(FakePathAccess())
    recorder.create(
        {"title": "Python", "description": "", "topic": "", "level": "beginner"}, [A, C]
    )
    snapshot = recorder.snapshot(proposal_id=str(uuid4()))
    assert snapshot["preview"] == {"before": [], "after": ["Intro to Python", "Functions"]}


def test_a_staged_path_with_its_preview_still_passes_the_output_contract():
    recorder = PathRecorder(FakePathAccess())
    recorder.create({"title": "Python", "description": "", "topic": "", "level": "beginner"}, [A])
    snapshot = recorder.snapshot(proposal_id=str(uuid4()))
    output = policy.validate_output("home_chat", {"text": "Staged.", "proposal": snapshot})
    assert output["proposal"]["preview"]["after"] == ["Intro to Python"]


def test_a_preview_the_contract_does_not_know_is_refused():
    recorder = PathRecorder(FakePathAccess())
    recorder.create({"title": "Python", "description": "", "topic": "", "level": "beginner"}, [A])
    snapshot = recorder.snapshot(proposal_id=str(uuid4()))
    snapshot["preview"] = {"before": [], "after": [], "extra": True}
    with pytest.raises(PlatformError):
        policy.validate_output("home_chat", {"text": "Staged.", "proposal": snapshot})
    assert (
        valid_preview({"fields": [{"scope": "page", "field": "x", "before": "", "after": ""}]})
        is False
    )


# -- app.open ----------------------------------------------------------------------------------


def test_app_open_offers_a_button_only_for_a_target_the_server_resolved():
    events_seen, recorder = [], NavigationRecorder()

    def access(kind, target_id):
        if (kind, target_id) == ("course", COURSE):
            return target_of("course", COURSE, "Python from Zero")
        raise PlatformError("not_found")

    tool = AppOpenTool(
        access, emit=lambda kind, payload: events_seen.append((kind, payload)), recorder=recorder
    )
    opened = run(tool, kind="course", id=COURSE)
    assert opened.success
    assert events_seen == [
        ("navigate", {"kind": "course", "id": COURSE, "title": "Python from Zero"})
    ]
    assert recorder.staged() == [{"kind": "course", "id": COURSE, "title": "Python from Zero"}]

    refused = run(tool, kind="course", id=str(uuid4()))
    assert not refused.success and "not available" in refused.content
    assert len(events_seen) == 1, "a refused id must not emit a button"


def test_app_open_refuses_a_kind_it_does_not_open_without_asking_the_server():
    calls = []
    tool = AppOpenTool(lambda kind, target_id: calls.append(kind), emit=lambda *a: calls.append(a))
    assert not run(tool, kind="lesson", id=COURSE).success
    assert not run(tool, kind="course", id="").success
    assert calls == []


def test_app_open_without_a_server_access_offers_nothing():
    result = run(AppOpenTool(None, emit=lambda *a: None), kind="course", id=COURSE)
    assert not result.success


def test_resolve_target_checks_the_course_and_the_path_as_the_actor(monkeypatch):
    from mytutoros.platform.courses import service as courses
    from mytutoros.platform.paths import service as paths

    actor = SimpleNamespace(user_id=uuid4(), tenant_id=uuid4(), roles=frozenset({"creator"}))
    other = str(uuid4())

    def authorize(session, who, course_id, action):
        assert action == "course.edit"
        if str(course_id) == COURSE:
            return SimpleNamespace(content={"title": "Python from Zero"})
        raise PlatformError("forbidden")

    monkeypatch.setattr(courses, "authorize_course_action", authorize)
    assert resolve_target(None, actor, "course", COURSE) == {
        "kind": "course",
        "id": COURSE,
        "title": "Python from Zero",
    }
    with pytest.raises(PlatformError):
        resolve_target(None, actor, "course", other)

    path = SimpleNamespace(title="Python path")
    monkeypatch.setattr(paths, "_load_path", lambda session, path_id, lock=False: path)
    monkeypatch.setattr(paths, "_can_manage", lambda session, who, found: str(OWN_PATH) == OWN_PATH)
    assert resolve_target(None, actor, "path", OWN_PATH)["title"] == "Python path"
    monkeypatch.setattr(paths, "_can_manage", lambda session, who, found: False)
    with pytest.raises(PlatformError) as refused:
        resolve_target(None, actor, "path", OWN_PATH)
    assert refused.value.code == "not_found"

    with pytest.raises(PlatformError):
        resolve_target(None, actor, "lesson", COURSE)
    with pytest.raises(PlatformError):
        resolve_target(None, actor, "course", "not-an-id")


def test_navigations_are_checked_before_they_are_stored():
    good = [{"kind": "course", "id": COURSE, "title": "Python"}]
    assert valid_navigations(good)
    assert not valid_navigations([{"kind": "lesson", "id": COURSE, "title": "x"}])
    assert not valid_navigations([{"kind": "course", "id": "not-a-uuid", "title": "x"}])
    assert not valid_navigations([{**good[0], "extra": 1}])
    output = {"text": "Opened.", "navigations": good}
    assert policy.validate_output("home_chat", output) == output
    with pytest.raises(PlatformError):
        policy.validate_output("learner_chat", {"text": "Opened.", "navigations": good})


# -- the reload, the events and the modes ------------------------------------------------------


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _Session:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self, statement):
        return _Rows(self._rows)


def test_a_reload_draws_the_pending_card_the_memory_and_the_buttons():
    snapshot = {
        "id": str(uuid4()),
        "kind": "create_course",
        "course_id": None,
        "base_revision": 0,
        "ops": [{"op": "create_course", "course": course_content()}],
        "course": course_content(),
        "summary": "Create course Python from Zero (1 modules, 1 lessons)",
        "status": "pending",
        "created_at": "2026-11-24T10:00:00+00:00",
    }
    first = SimpleNamespace(
        inputs={"message": "Build me a course"},
        output={
            "text": "Here is a course.",
            "proposal": snapshot,
            "remembered": [{"category": "scope", "text": "Wants Python", "quote": "x"}],
            "navigations": [{"kind": "course", "id": COURSE, "title": "Python"}],
        },
    )
    second = SimpleNamespace(
        inputs={"message": "Never mind"},
        output={
            "text": "Discarded.",
            "proposal": {**snapshot, "status": "discarded"},
        },
    )
    # The query returns the newest turn first; the view reads them back oldest first.
    turns = [second, first]
    messages = conversation_view(_Session(turns), uuid4(), uuid4(), uuid4(), limit=20)
    assert [m["role"] for m in messages] == ["user", "assistant", "user", "assistant"]
    card = messages[1]["proposal"]
    assert card["id"] == snapshot["id"] and card["status"] == "pending"
    assert card["preview"]["outline"][0]["title"] == "Start"
    assert messages[1]["remembered"] == [{"category": "scope", "text": "Wants Python"}]
    assert messages[1]["navigations"] == [{"kind": "course", "id": COURSE, "title": "Python"}]
    assert "proposal" not in messages[3], "a discarded card is not drawn again"


def test_the_chat_and_build_modes_offer_app_open_and_teach_does_not():
    assert "app.open" in modes.tools_for_mode(modes.CHAT)
    assert "app.open" in modes.tools_for_mode(modes.BUILD)
    assert "app.open" not in modes.tools_for_mode(modes.TEACH)


def test_the_event_log_allows_the_navigate_and_remembered_events():
    assert {"navigate", "remembered"} <= set(events.EVENT_TYPES)
