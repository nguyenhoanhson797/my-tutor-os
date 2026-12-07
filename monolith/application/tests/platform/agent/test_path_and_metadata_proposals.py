"""Learning-path proposals and course/module/lesson metadata edits staged by the agent.

Same safety model as course creation: the agent only stages; the creator accepts; user, tenant and
owner come from the server task row; a learner is refused plainly; another tenant gets not_found.
"""

import asyncio
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import creation, modes, path_proposals, tasks
from mytutoros.platform.agent.loop import authorize_tool_call
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.path_proposals import PathRecorder, apply_path_ops
from mytutoros.platform.agent.policy import validate_output
from mytutoros.platform.agent.proposals import ProposalRecorder, accept_proposal, discard_proposal
from mytutoros.platform.agent.tools.builder import build_agent_tools
from mytutoros.platform.courses import service as courses
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership
from mytutoros.platform.jobs.dispatcher import run_one
from mytutoros.platform.jobs.service import WorkerScope
from mytutoros.platform.paths import service as paths
from mytutoros.platform.paths.models import LearningPath, LearningPathItem
from tests.platform.agent._scripted import FINAL_TURN, ScriptedClient, tool_turn
from tests.platform.agent.test_proposals import ToolGateway
from tests.platform.agent.test_tasks import _install, prepare


@pytest.fixture(autouse=True)
def _loop_engine(monkeypatch):
    """These tests script the tool loop's model turns, so they test the loop engine on purpose.

    deepagents is the default engine, and its agent does not follow these scripted turns.
    """
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")


A, B, C = (str(uuid4()) for _ in range(3))


# ---- the pure op replay ---------------------------------------------------------------------


def _items(*ids):
    return [{"release_id": item, "note": None} for item in ids]


def _ids(items):
    return [item["release_id"] for item in items]


def test_path_ops_add_remove_and_move_in_order_without_touching_the_input():
    base = _items(A, B)
    after = apply_path_ops(
        base,
        [
            {"op": "add_course", "release_id": C, "index": 0, "note": "start here"},
            {"op": "move_course", "release_id": A, "index": 2},
            {"op": "remove_course", "release_id": B},
        ],
    )
    assert _ids(after) == [C, A]
    assert after[0]["note"] == "start here"
    assert _ids(base) == [A, B]


@pytest.mark.parametrize(
    "op",
    [
        {"op": "add_course", "release_id": A, "index": None},  # already there
        {"op": "add_course", "release_id": C, "index": 9},  # outside the path
        {"op": "add_course", "release_id": C, "index": True},
        {"op": "remove_course", "release_id": C},  # not there
        {"op": "move_course", "release_id": C, "index": 0},
        {"op": "move_course", "release_id": A, "index": 2},
        {"op": "teleport", "release_id": A},
    ],
)
def test_path_ops_that_do_not_fit_are_refused(op):
    with pytest.raises(path_proposals.PathOpError):
        apply_path_ops(_items(A, B), [op])


# ---- the tools and the recorder, with a fake server-side access -----------------------------


class FakeAccess:
    def __init__(self, known, paths_=None):
        self.known = set(known)
        self.paths_ = paths_ or {}

    def releases(self):
        return [{"release_id": item, "title": "T"} for item in sorted(self.known)]

    def paths(self):
        return []

    def check_release(self, release_id):
        if release_id not in self.known:
            raise PlatformError("validation_error")
        return "T"

    def load(self, path_id):
        if path_id not in self.paths_:
            raise PlatformError("not_found")
        revision, items = self.paths_[path_id]
        return revision, list(items)


def _actor(*roles):
    return SimpleNamespace(roles=frozenset(roles))


def _tools(recorder, access):
    tools = build_agent_tools("home_chat", context={}, path_recorder=recorder, path_access=access)
    return {tool.name: tool for tool in tools}


def _run(tool, actor, **kwargs):
    return asyncio.run(tool.execute(_actor=actor, **kwargs))


def test_a_learner_is_refused_on_every_path_tool():
    access = FakeAccess({A})
    recorder = PathRecorder(access)
    tools = _tools(recorder, access)
    for name in (
        "path.courses",
        "path.list",
        "propose.create_path",
        "propose.path_add_course",
        "propose.path_remove_course",
        "propose.path_reorder",
    ):
        result = _run(tools[name], _actor("learner"), title="x", release_id=A, index=0)
        assert not result.success and "permission" in result.content, name
    assert recorder.snapshot() is None


def test_create_a_path_with_courses_stages_a_pending_proposal():
    access = FakeAccess({A, B})
    recorder = PathRecorder(access)
    tools = _tools(recorder, access)
    creator = _actor("creator")
    assert _run(tools["propose.create_path"], creator, title="Python", release_ids=[A]).success
    assert _run(tools["propose.path_add_course"], creator, release_id=B, note=" next ").success
    # A model-supplied path_id cannot redirect a path this turn is creating.
    assert not _run(
        tools["propose.path_add_course"], creator, path_id=str(uuid4()), release_id=B
    ).success
    snapshot = recorder.snapshot(proposal_id=uuid4())
    assert snapshot["kind"] == "path" and snapshot["path_id"] is None
    assert [op["op"] for op in snapshot["ops"]] == ["create_path", "add_course", "add_course"]
    assert apply_path_ops([], snapshot["ops"]) == [
        {"release_id": A, "note": None},
        {"release_id": B, "note": "next"},
    ]
    assert validate_output("home_chat", {"text": "ok", "proposal": snapshot})["proposal"]


def test_an_unknown_release_or_foreign_path_is_refused_at_staging():
    access = FakeAccess({A}, {})
    recorder = PathRecorder(access)
    tools = _tools(recorder, access)
    creator = _actor("owner")
    assert not _run(tools["propose.create_path"], creator, title="P", release_ids=[B]).success
    assert not _run(
        tools["propose.path_add_course"], creator, path_id=str(uuid4()), release_id=A
    ).success
    assert not _run(tools["propose.path_add_course"], creator, release_id=A).success
    assert recorder.snapshot() is None


def test_one_proposal_per_turn_across_course_edits_and_paths():
    slot = creation.ProposalSlot()
    access = FakeAccess({A})
    recorder = PathRecorder(access, slot=slot)
    course = ProposalRecorder(
        course_id=str(uuid4()),
        base_revision=1,
        base_content={"title": "T", "modules": []},
        slot=slot,
    )
    course.propose({"op": "update_course", "patch": {"title": "New"}})
    tools = _tools(recorder, access)
    refused = _run(tools["propose.create_path"], _actor("creator"), title="P")
    assert not refused.success and "already open" in refused.content
    other = ProposalRecorder(
        course_id=str(uuid4()),
        base_revision=1,
        base_content={"title": "T", "modules": []},
        slot=creation.ProposalSlot(),
    )
    other.slot.claim("path")
    from mytutoros.platform.agent.proposals import ProposalRejected

    with pytest.raises(ProposalRejected):
        other.propose({"op": "update_course", "patch": {"title": "New"}})


def test_path_tools_are_build_mode_only_and_need_no_course():
    for task_type in ("home_chat", "recommend"):
        for name in modes.PATH_TOOL_NAMES:
            assert authorize_tool_call(task_type, name, modes.BUILD, has_course=False)
            assert authorize_tool_call(task_type, name, modes.BUILD, has_course=True)
            assert not authorize_tool_call(task_type, name, modes.CHAT, has_course=False)
            assert not authorize_tool_call(task_type, name)  # no mode: not reachable
    assert not authorize_tool_call("learner_chat", "propose.create_path", modes.BUILD)
    assert not authorize_tool_call("builder_chat", "propose.create_path", modes.BUILD)
    assert modes.PATH_TOOL_NAMES <= modes.tools_for_mode(modes.BUILD)


# ---- end to end on the real database ---------------------------------------------------------


def _publish(session, actor, title):
    outline = {
        "title": title,
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Module",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid4()),
                        "title": "Lesson",
                        "position": 0,
                        "blocks": [
                            {
                                "id": str(uuid4()),
                                "type": "rich_text",
                                "schemaVersion": 1,
                                "data": {"markdown": "text"},
                            }
                        ],
                    }
                ],
            }
        ],
    }
    draft = courses.create_course(session, actor, outline)
    return str(courses.publish_course(session, actor, UUID(draft["id"]), 1).id)


def _setup(planner_db):
    session, actor, outsider, _, _ = prepare(planner_db)
    for model in (LearningPath, LearningPathItem):
        model.__table__.create(session.connection(), checkfirst=True)
    return session, actor, outsider


def _home(session, actor, gateway, message="build a path"):
    return tasks.start_task(
        session,
        actor,
        "home_chat",
        {"message": message, "conversation_id": str(uuid4())},
        f"path-{uuid4()}",
        gateway,
    )


def _run_worker(session, factory, gateway):
    session.commit()
    registry, ledger = _install(session, gateway, factory)
    assert run_one(
        factory,
        registry,
        WorkerScope("test", frozenset({tasks.JOB_KIND})),
        deletion_ledger=ledger,
    )
    session.expire_all()


def _path_items(session, path_id):
    return [
        str(item.release_id)
        for item in session.scalars(
            select(LearningPathItem)
            .where(LearningPathItem.path_id == UUID(path_id))
            .order_by(LearningPathItem.position)
        )
    ]


def test_create_a_path_then_edit_it_from_chat(planner_db, pg_factory):
    session, actor, outsider = _setup(planner_db)
    one, two, three = (_publish(session, actor, name) for name in ("One", "Two", "Three"))

    # Turn 1: switch to build, read the courses, create the path.
    client = ScriptedClient(
        [
            tool_turn("mode_switch", {"mode": "build"}, "c1"),
            tool_turn("path_courses", {}, "c2"),
            tool_turn(
                "propose_create_path",
                {
                    "title": "Python track",
                    "level": "beginner",
                    "release_ids": [one, two],
                    "owner_id": str(outsider.user_id),
                    "tenant_id": str(outsider.tenant_id),
                },
                "c3",
            ),
            FINAL_TURN,
        ]
    )
    gateway = ToolGateway(client)
    task = _home(session, actor, gateway)
    _run_worker(session, pg_factory, gateway)

    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "succeeded"
    proposal = result["output"]["proposal"]
    assert proposal["kind"] == "path" and proposal["status"] == "pending"
    assert any(one in text for text in _tool_texts(client))
    assert session.scalar(select(LearningPath).limit(1)) is None  # staging wrote nothing

    accepted = accept_proposal(session, actor, UUID(task["id"]), None, None)
    path_id = accepted["path"]["id"]
    path = session.get(LearningPath, UUID(path_id))
    assert path.owner_id == actor.user_id and path.tenant_id == actor.tenant_id
    assert _path_items(session, path_id) == [one, two]
    # A retried accept returns the same path.
    assert accept_proposal(session, actor, UUID(task["id"]), None, None)["path"]["id"] == path_id

    # Turn 2: add, reorder and remove on that path. A path the model invents is not found.
    follow = ScriptedClient(
        [
            tool_turn("mode_switch", {"mode": "build"}, "d1"),
            tool_turn(
                "propose_path_add_course", {"path_id": str(uuid4()), "release_id": three}, "d2"
            ),
            tool_turn("propose_path_add_course", {"path_id": path_id, "release_id": three}, "d3"),
            tool_turn(
                "propose_path_reorder", {"path_id": path_id, "release_id": three, "index": 0}, "d4"
            ),
            tool_turn("propose_path_remove_course", {"path_id": path_id, "release_id": one}, "d5"),
            FINAL_TURN,
        ]
    )
    gateway.tool_client = follow
    second = _home(session, actor, gateway, "change the path")
    _run_worker(session, pg_factory, gateway)
    staged = tasks.get_task(session, actor, UUID(second["id"]))["output"]["proposal"]
    assert staged["path_id"] == path_id and staged["base_revision"] == 1
    assert [op["op"] for op in staged["ops"]] == ["add_course", "move_course", "remove_course"]
    assert any("not found" in text.lower() for text in _tool_texts(follow))

    # Another tenant can neither accept nor discard it.
    for call in (
        lambda: accept_proposal(session, outsider, UUID(second["id"]), None, None),
        lambda: discard_proposal(session, outsider, UUID(second["id"])),
    ):
        with pytest.raises(PlatformError) as refused:
            call()
        assert refused.value.code == "not_found"
    assert _path_items(session, path_id) == [one, two]

    done = accept_proposal(session, actor, UUID(second["id"]), None, None)
    assert done["path"]["revision"] == 2
    assert _path_items(session, path_id) == [three, two]


def test_a_path_edited_in_between_makes_the_proposal_stale(planner_db, pg_factory):
    session, actor, _ = _setup(planner_db)
    one, two = (_publish(session, actor, name) for name in ("One", "Two"))
    created = paths.create_path(
        session,
        actor,
        "P",
        items=[{"release_id": UUID(one), "note": None}, {"release_id": UUID(two), "note": None}],
    )
    gateway = ToolGateway(
        ScriptedClient(
            [
                tool_turn("mode_switch", {"mode": "build"}, "c1"),
                tool_turn(
                    "propose_path_remove_course",
                    {"path_id": created["id"], "release_id": two},
                    "c2",
                ),
                FINAL_TURN,
            ]
        )
    )
    task = _home(session, actor, gateway)
    _run_worker(session, pg_factory, gateway)
    # The creator removes the same course by hand before accepting.
    from mytutoros.platform.paths.schemas import PathItemInput, PathUpdate

    paths.update_path(
        session,
        actor,
        UUID(created["id"]),
        1,
        PathUpdate(items=[PathItemInput(release_id=UUID(one))]),
    )

    result = accept_proposal(session, actor, UUID(task["id"]), None, None)
    assert result["stale"] and result["code"] == "proposal_stale"
    assert _path_items(session, created["id"]) == [one]
    assert discard_proposal(session, actor, UUID(task["id"]))["status"] == "discarded"


def test_any_change_to_the_path_since_staging_makes_the_proposal_stale(planner_db, pg_factory):
    session, actor, _ = _setup(planner_db)
    one, two, three = (_publish(session, actor, name) for name in ("One", "Two", "Three"))
    created = paths.create_path(
        session,
        actor,
        "P",
        items=[{"release_id": UUID(one), "note": None}, {"release_id": UUID(two), "note": None}],
    )
    gateway = ToolGateway(
        ScriptedClient(
            [
                tool_turn("mode_switch", {"mode": "build"}, "c1"),
                tool_turn(
                    "propose_path_remove_course",
                    {"path_id": created["id"], "release_id": two},
                    "c2",
                ),
                FINAL_TURN,
            ]
        )
    )
    task = _home(session, actor, gateway)
    _run_worker(session, pg_factory, gateway)
    # An unrelated edit: the staged removal would still fit, but the revision moved on.
    from mytutoros.platform.paths.schemas import PathItemInput, PathUpdate

    paths.update_path(
        session,
        actor,
        UUID(created["id"]),
        1,
        PathUpdate(items=[PathItemInput(release_id=UUID(i)) for i in (one, two, three)]),
    )

    result = accept_proposal(session, actor, UUID(task["id"]), None, None)
    assert result["stale"] and result["details"]["reason"] == "path_changed"
    assert _path_items(session, created["id"]) == [one, two, three]


def test_an_invalid_op_does_not_claim_the_turn():
    slot = creation.ProposalSlot()
    course = ProposalRecorder(
        course_id=str(uuid4()),
        base_revision=1,
        base_content={"title": "T", "modules": []},
        slot=slot,
    )
    from mytutoros.platform.agent.proposals import ProposalRejected

    with pytest.raises(ProposalRejected):
        course.propose({"op": "update_module", "id": str(uuid4()), "patch": {"title": "x"}})
    assert slot.kind is None
    created = creation.CourseCreationRecorder(slot=slot)
    with pytest.raises(ValueError):
        created.stage({"title": ""})
    assert slot.kind is None
    created.stage({"title": "Python basics", "outline": [{"title": "M", "lessons": ["L"]}]})
    assert slot.kind == creation.CREATE_COURSE


def test_a_learner_cannot_stage_or_accept_a_path(planner_db, pg_factory):
    session, actor, _ = _setup(planner_db)
    one = _publish(session, actor, "One")
    gateway = ToolGateway(
        ScriptedClient(
            [
                tool_turn("mode_switch", {"mode": "build"}, "c1"),
                tool_turn("propose_create_path", {"title": "P", "release_ids": [one]}, "c2"),
                FINAL_TURN,
            ]
        )
    )
    task = _home(session, actor, gateway)
    # Role withdrawn after the task started: the switch is refused, nothing is staged.
    session.execute(
        Membership.__table__.update()
        .where(Membership.user_id == actor.user_id)
        .values(role="learner")
    )
    _run_worker(session, pg_factory, gateway)
    assert "proposal" not in tasks.get_task(session, actor, UUID(task["id"]))["output"]
    assert session.scalar(select(LearningPath).limit(1)) is None


def _tool_texts(client):
    return [
        message["content"]
        for call in client.messages
        for message in call
        if message.get("role") == "tool"
    ]


# ---- course, module and lesson metadata ------------------------------------------------------


def _builder(session, actor, gateway):
    course = session.scalar(select(CourseDraft).where(CourseDraft.owner_id == actor.user_id))
    task = tasks.start_task(
        session,
        actor,
        "builder_chat",
        {"course_id": str(course.id), "message": "rename things", "conversation_id": str(uuid4())},
        f"meta-{uuid4()}",
        gateway,
    )
    return task, course


def test_update_course_module_and_lesson_are_staged_and_applied_on_accept(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    course = session.scalar(select(CourseDraft).where(CourseDraft.owner_id == actor.user_id))
    module = course.content["modules"][0]
    lesson = module["lessons"][0]
    gateway = ToolGateway(
        ScriptedClient(
            [
                tool_turn(
                    "propose_update_course",
                    {
                        "title": "Renamed",
                        "description": "New blurb",
                        "level": "advanced",
                        "visibility": "public",
                    },
                    "c1",
                ),
                tool_turn(
                    "propose_update_module",
                    {"module_id": module["id"], "patch": {"title": "Mod 2", "id": str(uuid4())}},
                    "c2",
                ),
                tool_turn(
                    "propose_update_lesson",
                    {
                        "lesson_id": lesson["id"],
                        "patch": {"title": "Lesson 2", "estimated_minutes": 12},
                    },
                    "c3",
                ),
                tool_turn(
                    "propose_update_lesson",
                    {"lesson_id": lesson["id"], "patch": {"position": 4}},
                    "c4",
                ),
                FINAL_TURN,
            ]
        )
    )
    task, _ = _builder(session, actor, gateway)
    _run_worker(session, pg_factory, gateway)

    proposal = tasks.get_task(session, actor, UUID(task["id"]))["output"]["proposal"]
    # The disallowed keys (visibility, id, position) never reached an op.
    assert [op["op"] for op in proposal["ops"]] == [
        "update_course",
        "update_module",
        "update_lesson",
    ]
    assert proposal["ops"][0]["patch"] == {
        "title": "Renamed",
        "description": "New blurb",
        "level": "advanced",
    }
    assert proposal["ops"][1]["patch"] == {"title": "Mod 2"}
    assert session.get(CourseDraft, course.id).title == course.title  # not applied yet

    result = accept_proposal(session, actor, UUID(task["id"]), None, 1)
    assert result["revision"] == 2
    session.expire_all()
    draft = session.get(CourseDraft, course.id)
    assert (draft.title, draft.level) == ("Renamed", "advanced")
    assert draft.description == "New blurb" and draft.visibility == course.visibility
    assert draft.content["modules"][0]["title"] == "Mod 2"
    assert draft.content["modules"][0]["lessons"][0]["title"] == "Lesson 2"
    assert draft.content["modules"][0]["lessons"][0]["estimated_minutes"] == 12


def test_an_empty_or_unknown_metadata_patch_is_rejected_and_stages_nothing():
    recorder = ProposalRecorder(
        course_id=str(uuid4()), base_revision=1, base_content={"title": "T", "modules": []}
    )
    tools = {t.name: t for t in build_agent_tools("builder_chat", context={}, recorder=recorder)}
    bad = asyncio.run(
        tools["propose.update_course"].execute(course_id=recorder.course_id, visibility="public")
    )
    assert not bad.success
    bad = asyncio.run(
        tools["propose.update_module"].execute(
            course_id=recorder.course_id, module_id=str(uuid4()), patch={}
        )
    )
    assert not bad.success
    missing = asyncio.run(
        tools["propose.update_module"].execute(
            course_id=recorder.course_id, module_id=str(uuid4()), patch={"title": "x"}
        )
    )
    assert not missing.success and "not_found" in missing.content
    assert recorder.ops == []


def test_the_update_course_op_changes_only_title_description_and_level():
    from mytutoros.platform.courses.ops import OpError, apply_ops

    base = {"title": "Algebra", "description": "d", "visibility": "private", "modules": []}
    after = apply_ops(
        base, [{"op": "update_course", "patch": {"title": "Maths", "level": "advanced"}}]
    )
    assert (after["title"], after["level"], after["description"]) == ("Maths", "advanced", "d")
    assert after["visibility"] == "private"
    for bad in (
        {"op": "update_course", "patch": {}},
        {"op": "update_course", "patch": {"visibility": "public"}},
        {"op": "update_course", "patch": {"title": ""}},
        {"op": "update_course", "patch": {"level": "expert"}},
        {"op": "update_course", "patch": {"title": None}},
    ):
        with pytest.raises(OpError) as refused:
            apply_ops(base, [bad])
        assert refused.value.code == "invalid_payload"
