"""Create a course from chat: switch to build with no course, stage it, accept it, keep building.

The run is scripted with the provider-safe names the model really sees (``mode_switch``,
``propose_create_course``), so the dotted-name mapping is exercised on the new tools too. Database
tests run on the planner schema; nothing here talks to a provider.
"""

import asyncio
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from mytutoros.platform.agent import creation, modes, tasks
from mytutoros.platform.agent.loop import (
    authorize_tool_call,
    budget_for,
    run_platform_agent,
)
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.proposals import accept_proposal, discard_proposal
from mytutoros.platform.agent.tools.builder import build_agent_tools
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import Membership
from mytutoros.platform.jobs.dispatcher import run_one
from mytutoros.platform.jobs.service import WorkerScope
from tests.platform.agent._scripted import FINAL_TURN, ScriptedClient, tool_turn
from tests.platform.agent.test_proposals import ToolGateway
from tests.platform.agent.test_tasks import _install, prepare


@pytest.fixture(autouse=True)
def _loop_engine(monkeypatch):
    """These tests script the tool loop's model turns, so they test the loop engine on purpose.

    deepagents is the default engine, and its agent does not follow these scripted turns.
    """
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")


OUTLINE = [
    {"title": "Getting started", "lessons": ["What is Python", "Your first program"]},
    {"title": "Control flow", "lessons": ["Conditions", {"title": "Loops"}]},
]


def _run(session, factory, gateway):
    session.commit()
    registry, ledger = _install(session, gateway, factory)
    assert run_one(
        factory,
        registry,
        WorkerScope("test", frozenset({tasks.JOB_KIND})),
        deletion_ledger=ledger,
    )
    session.expire_all()


def _home(session, actor, gateway, conversation, message):
    return tasks.start_task(
        session,
        actor,
        "home_chat",
        {"message": message, "conversation_id": str(conversation)},
        f"home-{uuid4()}",
        gateway,
    )


def _courses(session, actor):
    return session.scalars(select(CourseDraft).where(CourseDraft.owner_id == actor.user_id)).all()


def _tool_texts(client):
    return [
        message["content"]
        for call in client.messages
        for message in call
        if message.get("role") == "tool"
    ]


def _create_turns(extra=None):
    args = {
        "title": "Basic Python",
        "summary": "A first course in Python.",
        "audience": "Complete beginners",
        "level": "beginner",
        "outline": OUTLINE,
    }
    args.update(extra or {})
    return [
        tool_turn("mode_switch", {"mode": "build", "reason": "create a course"}, "c1"),
        tool_turn("propose_create_course", args, "c2"),
        FINAL_TURN,
    ]


# ---- the gate: what each mode may reach, with and without a course --------------------------


def test_create_tools_need_no_course_and_course_tools_need_one():
    create, add = "propose.create_course", "propose.add_lesson"
    for task_type in ("home_chat", "recommend"):
        assert authorize_tool_call(task_type, create, modes.BUILD, has_course=False)
        assert not authorize_tool_call(task_type, add, modes.BUILD, has_course=False)
        assert authorize_tool_call(task_type, add, modes.BUILD, has_course=True)
        assert not authorize_tool_call(task_type, create, modes.BUILD, has_course=True)
        # Chat mode never reaches a build tool, whatever the task type could build.
        assert not authorize_tool_call(task_type, create, modes.CHAT, has_course=False)
        assert not authorize_tool_call(task_type, add, modes.CHAT, has_course=True)
    # Without a mode (the LangGraph adapter, the legacy gate) a chat has no build tool at all.
    assert not authorize_tool_call("home_chat", create)
    # A lesson chat can never create a course.
    assert not authorize_tool_call("learner_chat", create, modes.BUILD, has_course=False)
    assert not authorize_tool_call("builder_chat", create, modes.BUILD, has_course=True)


def test_the_mode_prompt_still_fits_and_tells_chat_to_switch():
    for mode in modes.MODES:
        assert len(modes.prompt_for(mode, "")) <= modes.MODE_PROMPT_LIMIT_CHARS
    assert "mode.switch" in modes.spec(modes.CHAT).guideline
    assert "propose.create_course" in modes.spec(modes.BUILD).guideline


def _actor(*roles):
    return SimpleNamespace(roles=frozenset(roles))


def test_the_tool_refuses_a_learner_plainly():
    recorder = creation.CourseCreationRecorder()
    tool = build_agent_tools("home_chat", context={}, creation_recorder=recorder, recorder=None)
    create = next(item for item in tool if item.name == "propose.create_course")
    refused = asyncio.run(create.execute(_actor=_actor("learner"), title="Nope", summary="s"))
    assert not refused.success and "permission" in refused.content
    assert recorder.snapshot() is None
    # A tool call with no actor at all is refused the same way.
    assert not asyncio.run(create.execute(title="Nope", summary="s")).success


def test_a_bad_outline_is_rejected_and_stages_nothing():
    recorder = creation.CourseCreationRecorder()
    tool = next(
        item
        for item in build_agent_tools("home_chat", context={}, creation_recorder=recorder)
        if item.name == "propose.create_course"
    )
    creator = _actor("creator")
    for bad in (
        {"title": "", "summary": "s"},
        {"title": "T", "summary": "s", "level": "expert"},
        {"title": "T", "summary": "s", "outline": "not a list"},
        {"title": "T", "summary": "s", "outline": [{"lessons": ["no title"]}]},
        {"title": "T", "summary": "s", "outline": [{"title": "M"}] * 21},
    ):
        result = asyncio.run(tool.execute(_actor=creator, **bad))
        assert not result.success
    assert recorder.snapshot() is None
    ok = asyncio.run(tool.execute(_actor=creator, title="T", summary="s", outline=OUTLINE))
    assert ok.success
    # One course per turn: a second call is refused, not queued behind the first.
    again = asyncio.run(tool.execute(_actor=creator, title="T2", summary="s"))
    assert not again.success


# ---- end to end through the worker ---------------------------------------------------------


def test_chat_switches_to_build_without_a_course_creates_on_accept_and_keeps_building(
    planner_db, pg_factory
):
    session, actor, outsider, _, _ = prepare(planner_db)
    existing = {course.id for course in _courses(session, actor)}
    other_course = next(iter(existing))
    conversation = uuid4()

    # Turn 1: "create a basic python course" -> switch -> create_course. The model also tries to
    # pick the course, owner and tenant itself; none of that is read.
    client = ScriptedClient(
        _create_turns(
            {
                "course_id": str(other_course),
                "owner_id": str(outsider.user_id),
                "tenant_id": str(outsider.tenant_id),
            }
        )
    )
    gateway = ToolGateway(client)
    registry, ledger = _install(session, gateway, pg_factory)
    task = _home(session, actor, gateway, conversation, "create a basic python course")
    _run(session, pg_factory, gateway)

    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "succeeded"
    proposal = result["output"]["proposal"]
    assert proposal["kind"] == "create_course"
    assert proposal["status"] == "pending"
    assert proposal["course_id"] is None
    assert proposal["course"]["title"] == "Basic Python"
    assert [m["title"] for m in proposal["course"]["modules"]] == [
        "Getting started",
        "Control flow",
    ]
    assert [len(m["lessons"]) for m in proposal["course"]["modules"]] == [2, 2]
    assert proposal["ops"][0]["op"] == "create_course"
    # Staging wrote no course, and the model saw only provider-safe tool names. The tool list is
    # the union the task type may ever use, built once: the create tool is offered from the first
    # call (this person may create and has no course yet), and the course-bound add_lesson is not
    # in it at all (there is no course). A switch therefore does not move the list.
    assert {course.id for course in _courses(session, actor)} == existing
    offered = [
        {entry["function"]["name"] for entry in request.get("tools") or []}
        for request in client.requests
    ]
    assert offered[0] == offered[1]
    assert "propose_create_course" in offered[0]
    assert "propose_add_lesson" not in offered[0]
    assert all("." not in name for names in offered for name in names)

    # Accept: the course is created for the accepting person in their own tenant.
    accepted = accept_proposal(session, actor, UUID(task["id"]), None, None)
    created = UUID(accepted["course"]["id"])
    assert created not in existing
    course = session.get(CourseDraft, created)
    assert course.owner_id == actor.user_id and course.tenant_id == actor.tenant_id
    assert [m["title"] for m in course.content["modules"]] == ["Getting started", "Control flow"]
    assert course.content["description"].endswith("Audience: Complete beginners")
    assert accepted["proposal"]["status"] == "accepted"
    # A retried accept returns the same course; it never creates a second one.
    again = accept_proposal(session, actor, UUID(task["id"]), None, None)
    assert again["course"]["id"] == str(created)
    assert len(_courses(session, actor)) == len(existing) + 1
    # A discard after accept conflicts.
    with pytest.raises(PlatformError) as late:
        discard_proposal(session, actor, UUID(task["id"]))
    assert late.value.code == "conflict"

    # The server binds the conversation to that course. Another person cannot see it.
    assert creation.conversation_course(session, actor, conversation) == created
    assert creation.conversation_course(session, actor, uuid4()) is None
    assert creation.conversation_course(session, outsider, conversation) is None

    # Turn 2, same conversation: build mode now offers the course tools, bound to the new course
    # whatever the model passes as course_id.
    module_id = course.content["modules"][1]["id"]
    follow = ScriptedClient(
        [
            tool_turn("mode_switch", {"mode": "build"}, "d1"),
            tool_turn(
                "propose_add_lesson",
                {
                    "module_id": module_id,
                    "lesson": {"title": "While loops"},
                    "course_id": str(other_course),
                },
                "d2",
            ),
            tool_turn("propose_create_course", {"title": "Second", "summary": "s"}, "d3"),
            FINAL_TURN,
        ]
    )
    gateway.tool_client = follow
    second = _home(session, actor, gateway, conversation, "add a lesson on while loops")
    _run(session, pg_factory, gateway)

    done = tasks.get_task(session, actor, UUID(second["id"]))
    assert done["state"] == "succeeded"
    staged = done["output"]["proposal"]
    assert staged.get("kind") is None
    assert staged["course_id"] == str(created)
    assert [op["op"] for op in staged["ops"]] == ["add_lesson"]
    after_switch = {entry["function"]["name"] for entry in follow.requests[1]["tools"]}
    # The list is the run's union, unchanged by the switch; with a course bound, add_lesson is in
    # it and the create tool is not (it only exists while there is no course).
    assert "propose_add_lesson" in after_switch and "propose_create_course" not in after_switch
    # The model still asked to create a second course; the gate refuses it, so only one proposal
    # came out of the turn.
    assert any("not available" in text for text in _tool_texts(follow))

    result = accept_proposal(session, actor, UUID(second["id"]), None, 1)
    assert result["revision"] == 2
    session.expire_all()
    titles = [
        lesson["title"]
        for module in session.get(CourseDraft, created).content["modules"]
        for lesson in module["lessons"]
    ]
    assert "While loops" in titles
    # The other course, which the model named, was never touched.
    assert session.get(CourseDraft, other_course).revision == 1


def test_a_learner_cannot_switch_to_build_or_create(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    session.execute(
        Membership.__table__.update()
        .where(Membership.user_id == actor.user_id)
        .values(role="learner")
    )
    before = len(_courses(session, actor))
    client = ScriptedClient(
        [
            tool_turn("mode_switch", {"mode": "build"}, "c1"),
            tool_turn("propose_create_course", {"title": "Nope", "summary": "s"}, "c2"),
            FINAL_TURN,
        ]
    )
    gateway = ToolGateway(client)
    task = _home(session, actor, gateway, uuid4(), "create a course")
    _run(session, pg_factory, gateway)

    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "succeeded"
    assert "proposal" not in result["output"]
    texts = _tool_texts(client)
    assert any("permission to create courses" in text for text in texts)
    # The create tool was never even offered: the switch was refused.
    assert all(
        "propose_create_course" not in {e["function"]["name"] for e in r.get("tools") or []}
        for r in client.requests
    )
    assert len(_courses(session, actor)) == before


def test_a_role_withdrawn_after_staging_cannot_accept(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    gateway = ToolGateway(ScriptedClient(_create_turns()))
    task = _home(session, actor, gateway, uuid4(), "create a basic python course")
    _run(session, pg_factory, gateway)
    session.execute(
        Membership.__table__.update()
        .where(Membership.user_id == actor.user_id)
        .values(role="learner")
    )
    before = len(_courses(session, actor))
    with pytest.raises(PlatformError) as refused:
        accept_proposal(session, actor, UUID(task["id"]), None, None)
    assert refused.value.code == "forbidden"
    assert len(_courses(session, actor)) == before


def test_another_tenant_cannot_accept_or_discard_a_create_proposal(planner_db, pg_factory):
    session, actor, outsider, _, _ = prepare(planner_db)
    gateway = ToolGateway(ScriptedClient(_create_turns()))
    task = _home(session, actor, gateway, uuid4(), "create a basic python course")
    _run(session, pg_factory, gateway)
    before = len(session.scalars(select(CourseDraft)).all())
    for call in (
        lambda: accept_proposal(session, outsider, UUID(task["id"]), None, None),
        lambda: discard_proposal(session, outsider, UUID(task["id"])),
    ):
        with pytest.raises(PlatformError) as refused:
            call()
        assert refused.value.code == "not_found"
    assert len(session.scalars(select(CourseDraft)).all()) == before
    row = session.get(AgentTask, UUID(task["id"]))
    assert row.output["proposal"]["status"] == "pending"


def test_a_discarded_create_proposal_makes_no_course(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    conversation = uuid4()
    gateway = ToolGateway(ScriptedClient(_create_turns()))
    task = _home(session, actor, gateway, conversation, "create a basic python course")
    _run(session, pg_factory, gateway)
    before = len(_courses(session, actor))
    assert discard_proposal(session, actor, UUID(task["id"]))["status"] == "discarded"
    assert len(_courses(session, actor)) == before
    assert creation.conversation_course(session, actor, conversation) is None
    with pytest.raises(PlatformError) as refused:
        accept_proposal(session, actor, UUID(task["id"]), None, None)
    assert refused.value.code == "conflict"


def test_the_model_cannot_choose_the_course_in_the_loop(planner_db):
    """``course_id`` and ``_actor`` in the arguments never reach a create tool."""
    session, actor, _, _, _ = prepare(planner_db)
    seen = {}

    class Spy(creation.CourseCreationRecorder):
        def stage(self, args):
            seen.update(args)
            return super().stage(args)

    recorder = Spy()
    tools = build_agent_tools("home_chat", context={}, creation_recorder=recorder)
    client = ScriptedClient(
        _create_turns({"course_id": str(uuid4()), "_actor": {"roles": ["owner"]}})
    )
    outcome = asyncio.run(
        run_platform_agent(
            {
                "task_type": "home_chat",
                "user_id": actor.user_id,
                "tenant_id": actor.tenant_id,
                "inputs": {},
            },
            tools,
            budget_for("home_chat"),
            session=session,
            client=client,
            context={},
        )
    )
    assert outcome.status == "ok"
    # The tool saw the server's actor, not the model's, and no course id.
    assert seen["course_id"] is None
    assert "owner" in seen["_actor"].roles
    assert recorder.snapshot()["course_id"] is None
