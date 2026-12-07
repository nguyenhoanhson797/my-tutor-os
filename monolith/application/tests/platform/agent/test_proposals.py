"""Proposals and the tool-enabled worker path (Tasks 4.1 and 4.2)."""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, update

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.events import AgentEvent
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.proposals import (
    accept_proposal,
    discard_proposal,
    list_proposals,
)
from mytutoros.platform.courses import service as course_service
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.jobs.dispatcher import run_one
from mytutoros.platform.jobs.models import Job
from mytutoros.platform.jobs.service import WorkerScope
from tests.platform.agent._scripted import (
    FINAL_TURN,
    ScriptedClient,
    text,
    tool_turn,
    with_usage,
)
from tests.platform.agent.test_tasks import _install, prepare


@pytest.fixture(autouse=True)
def _loop_engine(monkeypatch):
    """These tests script the tool loop's model turns, so they test the loop engine on purpose.

    deepagents is the default engine, and its agent does not follow these scripted turns.
    """
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")


class ToolGateway:
    """Test boundary for the tool loop; never registered by the shipped application."""

    policy = AgentPolicy(enabled=True)

    def __init__(self, client=None, *, provider_error=None):
        self.tool_client = client
        self.completion = None
        self.provider_error = provider_error

    def require_available(self):
        pass

    def require_tool_runtime(self):
        if self.provider_error is not None:
            raise self.provider_error


def _course(session, actor):
    return session.scalar(select(CourseDraft).where(CourseDraft.owner_id == actor.user_id))


def _stage(session, actor, gateway, ops, *, base_revision=1):
    course = _course(session, actor)
    task = tasks.start_task(
        session,
        actor,
        "builder_chat",
        {
            "course_id": str(course.id),
            "message": "Edit this course",
            "conversation_id": str(uuid4()),
        },
        f"proposal-{uuid4()}",
        gateway,
    )
    row = session.get(AgentTask, UUID(task["id"]))
    row.output = {
        "text": "Staged",
        "proposal": {
            "id": str(uuid4()),
            "course_id": str(course.id),
            "base_revision": base_revision,
            "ops": ops,
            "summary": "Staged changes",
            "status": "pending",
            "created_at": "2026-11-02T00:00:00+00:00",
        },
    }
    session.flush()
    return row, course


def _module(module_id, title, position):
    return {
        "id": module_id,
        "title": title,
        "position": position,
        "lessons": [],
        "objectives": [],
        "prerequisites": [],
        "estimated_minutes": None,
    }


def test_accept_all_applies_through_the_draft_ops_path(planner_db):
    session, actor, _, inputs, gateway = prepare(planner_db)
    module_id = str(uuid4())
    row, course = _stage(
        session,
        actor,
        gateway,
        [{"op": "add_module", "module": _module(module_id, "New", 1), "index": 1}],
    )
    assert session.get(CourseDraft, course.id).revision == 1

    result = accept_proposal(session, actor, row.id, None, 1)

    assert result["revision"] == 2
    assert result["proposal"]["status"] == "accepted"
    session.expire_all()
    draft = session.get(CourseDraft, course.id)
    assert draft.revision == 2
    assert [module["title"] for module in draft.content["modules"]][-1] == "New"
    listed = list_proposals(session, actor, course.id, "accepted")
    assert [item["task_id"] for item in listed["items"]] == [str(row.id)]


def test_partial_accept_applies_only_the_listed_ops_in_order(planner_db):
    session, actor, _, inputs, gateway = prepare(planner_db)
    first, second = str(uuid4()), str(uuid4())
    row, course = _stage(
        session,
        actor,
        gateway,
        [
            {"op": "add_module", "module": _module(first, "First", 1), "index": 1},
            {"op": "add_module", "module": _module(second, "Second", 1), "index": 1},
        ],
    )

    result = accept_proposal(session, actor, row.id, [1], 1)

    assert result["proposal"]["status"] == "partially_accepted"
    session.expire_all()
    draft = session.get(CourseDraft, course.id)
    titles = [module["title"] for module in draft.content["modules"]]
    assert "Second" in titles
    assert "First" not in titles


def test_accept_rebases_on_the_current_revision(planner_db):
    session, actor, _, _, gateway = prepare(planner_db)
    course = _course(session, actor)
    block = course.content["modules"][0]["lessons"][0]["blocks"][0]
    lesson_id = course.content["modules"][0]["lessons"][0]["id"]
    row, course = _stage(
        session,
        actor,
        gateway,
        [
            {
                "op": "add_block",
                "lesson_id": str(lesson_id),
                "block": {
                    "id": str(uuid4()),
                    "type": "rich_text",
                    "schemaVersion": 1,
                    "data": {"markdown": "Added"},
                },
                "index": 1,
            }
        ],
    )
    # A person edits the draft after the proposal was staged: the If-Match names the
    # revision being replaced, so the selected ops are rebased on it.
    course_service.apply_draft_ops(
        session,
        actor,
        course.id,
        [
            {
                "op": "update_block",
                "id": str(block["id"]),
                "block": {**block, "data": {**block["data"], "prompt": "Changed?"}},
            }
        ],
        1,
    )
    session.flush()

    result = accept_proposal(session, actor, row.id, None, 2)

    assert result["revision"] == 3
    assert result["proposal"]["status"] == "accepted"
    session.expire_all()
    draft = session.get(CourseDraft, course.id)
    assert len(draft.content["modules"][0]["lessons"][0]["blocks"]) == 2


def test_accept_reports_stale_when_the_rebase_fails(planner_db):
    session, actor, _, _, gateway = prepare(planner_db)
    course = _course(session, actor)
    lesson = course.content["modules"][0]["lessons"][0]
    block_id = lesson["blocks"][0]["id"]
    row, course = _stage(session, actor, gateway, [{"op": "remove_block", "id": str(block_id)}])
    course_service.apply_draft_ops(
        session, actor, course.id, [{"op": "remove_block", "id": str(block_id)}], 1
    )
    session.flush()

    # The client holds the current ETag, not the proposal's base revision. Staleness
    # still comes from replaying the ops, never from If-Match.
    result = accept_proposal(session, actor, row.id, None, 2)

    assert result["stale"] is True
    assert result["code"] == "proposal_stale"
    assert result["details"]["index"] == 0
    session.expire_all()
    stored = session.get(AgentTask, row.id)
    assert stored.output["proposal"]["status"] == "stale"
    assert session.get(CourseDraft, course.id).revision == 2


def test_if_match_equal_to_the_base_after_a_draft_change_is_a_412(planner_db):
    session, actor, _, _, gateway = prepare(planner_db)
    course = _course(session, actor)
    lesson = course.content["modules"][0]["lessons"][0]
    row, course = _stage(
        session,
        actor,
        gateway,
        [{"op": "remove_block", "id": str(lesson["blocks"][0]["id"])}],
    )
    course_service.apply_draft_ops(
        session,
        actor,
        course.id,
        [{"op": "add_module", "module": _module(str(uuid4()), "Human", 1), "index": 1}],
        1,
    )
    session.flush()

    # If-Match names the replaced revision. A stale value is a strict 412, and the
    # stale check does not get a chance to run.
    with pytest.raises(PlatformError) as caught:
        accept_proposal(session, actor, row.id, None, 1)
    assert caught.value.status_code == 412
    assert caught.value.code == "revision_conflict"
    session.expire_all()
    stored = session.get(AgentTask, row.id)
    assert stored.output["proposal"]["status"] == "pending"


def test_if_match_from_another_revision_is_a_412(planner_db):
    session, actor, _, _, gateway = prepare(planner_db)
    row, _ = _stage(
        session,
        actor,
        gateway,
        [{"op": "add_module", "module": _module(str(uuid4()), "X", 1), "index": 1}],
    )
    with pytest.raises(PlatformError) as caught:
        accept_proposal(session, actor, row.id, None, 7)
    assert caught.value.status_code == 412


def test_only_the_task_owner_can_accept(planner_db):
    session, actor, outsider, _, gateway = prepare(planner_db)
    row, _ = _stage(
        session,
        actor,
        gateway,
        [{"op": "add_module", "module": _module(str(uuid4()), "X", 1), "index": 1}],
    )
    with pytest.raises(PlatformError) as caught:
        accept_proposal(session, outsider, row.id, None, 1)
    assert caught.value.code == "not_found"


def test_discarded_proposal_cannot_be_accepted(planner_db):
    session, actor, _, _, gateway = prepare(planner_db)
    row, _ = _stage(
        session,
        actor,
        gateway,
        [{"op": "add_module", "module": _module(str(uuid4()), "X", 1), "index": 1}],
    )
    assert discard_proposal(session, actor, row.id)["status"] == "discarded"
    with pytest.raises(PlatformError) as caught:
        accept_proposal(session, actor, row.id, None, 1)
    assert caught.value.code == "conflict"


def test_stale_proposal_can_be_discarded(planner_db):
    session, actor, _, _, gateway = prepare(planner_db)
    course = _course(session, actor)
    lesson = course.content["modules"][0]["lessons"][0]
    row, course = _stage(
        session,
        actor,
        gateway,
        [{"op": "remove_block", "id": str(lesson["blocks"][0]["id"])}],
    )
    course_service.apply_draft_ops(
        session, actor, course.id, [{"op": "remove_block", "id": str(lesson["blocks"][0]["id"])}], 1
    )
    session.flush()
    assert accept_proposal(session, actor, row.id, None, 2)["stale"] is True

    discarded = discard_proposal(session, actor, row.id)

    assert discarded["status"] == "discarded"
    session.expire_all()
    assert session.get(AgentTask, row.id).output["proposal"]["status"] == "discarded"


def test_repeated_accept_with_the_same_selection_is_idempotent(planner_db):
    session, actor, _, _, gateway = prepare(planner_db)
    row, _ = _stage(
        session,
        actor,
        gateway,
        [{"op": "add_module", "module": _module(str(uuid4()), "Once", 1), "index": 1}],
    )

    first = accept_proposal(session, actor, row.id, None, 1)
    second = accept_proposal(session, actor, row.id, None, 1)

    assert second["proposal"]["status"] == "accepted"
    assert second["proposal"]["accepted_indexes"] == [0]
    assert second["revision"] == first["revision"]
    assert second["content"] == first["content"]


def test_invalid_selection_is_rejected(planner_db):
    session, actor, _, _, gateway = prepare(planner_db)
    row, _ = _stage(
        session,
        actor,
        gateway,
        [{"op": "add_module", "module": _module(str(uuid4()), "X", 1), "index": 1}],
    )
    for indexes in ([], [0, 0], [2], [-1]):
        with pytest.raises(PlatformError):
            accept_proposal(session, actor, row.id, indexes, 1)


def test_builder_conversation_continues_and_defaults_are_stable(planner_db):
    from mytutoros.platform.agent.adapters import AgentContextAdapter
    from mytutoros.platform.agent.conversations import get_conversation

    session, actor, _, _, gateway = prepare(planner_db)
    course = _course(session, actor)
    conversation_id = uuid4()
    first = tasks.start_task(
        session,
        actor,
        "builder_chat",
        {
            "course_id": str(course.id),
            "message": "Hello",
            "conversation_id": str(conversation_id),
        },
        "turn-one",
        gateway,
    )
    row = session.get(AgentTask, UUID(first["id"]))
    row.output = {"text": "Hello back"}
    session.flush()

    context, _ = AgentContextAdapter().build(
        session,
        actor,
        "builder_chat",
        {
            "course_id": str(course.id),
            "message": "Again",
            "conversation_id": str(conversation_id),
        },
    )
    assert context["conversation"] == [
        {"role": "user", "content": "Hello"},
        {"role": "assistant", "content": "Hello back"},
    ]
    conversation = get_conversation(session, actor, conversation_id)
    assert conversation["course_id"] == str(course.id)
    assert [message["role"] for message in conversation["messages"]] == ["user", "assistant"]

    # A retry with the same idempotency key keeps one conversation id.
    generated = tasks.start_task(
        session,
        actor,
        "builder_chat",
        {"course_id": str(course.id), "message": "First"},
        "same-key",
        gateway,
    )
    repeated = tasks.start_task(
        session,
        actor,
        "builder_chat",
        {"course_id": str(course.id), "message": "First"},
        "same-key",
        gateway,
    )
    assert generated["id"] == repeated["id"]
    assert generated["conversation_id"] == repeated["conversation_id"]


def _builder_task(session, actor, gateway, key, *, max_attempts=None):
    course = _course(session, actor)
    task = tasks.start_task(
        session,
        actor,
        "builder_chat",
        {
            "course_id": str(course.id),
            "message": "Add a module",
            "conversation_id": str(uuid4()),
        },
        key,
        gateway,
    )
    if max_attempts is not None:
        session.execute(
            update(Job).where(Job.id == UUID(task["job_id"])).values(max_attempts=max_attempts)
        )
    return task, course


def test_worker_stages_a_proposal_without_touching_the_draft(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    client = ScriptedClient(
        [
            tool_turn("propose.add_module", {"module": {"title": "Worker module"}}, "c1"),
            FINAL_TURN,
        ]
    )
    gateway = ToolGateway(client)
    registry, ledger = _install(session, gateway, pg_factory)
    task, course = _builder_task(session, actor, gateway, "worker-proposal")
    session.commit()

    assert run_one(
        pg_factory,
        registry,
        WorkerScope("test", frozenset({tasks.JOB_KIND})),
        deletion_ledger=ledger,
    )

    session.expire_all()
    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "succeeded"
    proposal = result["output"]["proposal"]
    assert proposal["status"] == "pending"
    assert proposal["base_revision"] == 1
    assert [op["op"] for op in proposal["ops"]] == ["add_module"]
    # No product data was written by the agent run.
    assert session.get(CourseDraft, course.id).revision == 1
    kinds = [
        event.type
        for event in session.query(AgentEvent)
        .filter(AgentEvent.task_id == UUID(task["id"]))
        .order_by(AgentEvent.seq)
    ]
    # The stream also carries narration events (content_delta, thinking, ...); only the order of
    # the events that matter is pinned, so a new event type does not break this test.
    mattering = [kind for kind in kinds if kind in {"tool_call", "tool_result", "proposal"}]
    assert mattering == ["tool_call", "tool_result", "proposal"]


def test_worker_budget_exhaustion_leaves_no_pending_proposal(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    turns = [
        with_usage(tool_turn("propose.add_module", {"module": {"title": f"M{i}"}}, f"c{i}"), 10)
        for i in range(41)
    ]
    gateway = ToolGateway(ScriptedClient(turns + [FINAL_TURN]))
    registry, ledger = _install(session, gateway, pg_factory)
    task, course = _builder_task(session, actor, gateway, "worker-budget")
    session.commit()

    assert run_one(
        pg_factory,
        registry,
        WorkerScope("test", frozenset({tasks.JOB_KIND})),
        deletion_ledger=ledger,
    )

    session.expire_all()
    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "failed"
    assert result["output"] is None
    assert session.get(CourseDraft, course.id).revision == 1
    errors = [
        event
        for event in session.query(AgentEvent).filter(AgentEvent.task_id == UUID(task["id"]))
        if event.type == "error"
    ]
    assert errors and errors[-1].payload["code"] == "budget_exhausted"
    # A deterministic failure is final on the first attempt and its spent tokens are
    # still recorded, so they count against the daily cap.
    job = session.get(Job, UUID(task["job_id"]))
    assert job.attempt_count == 1
    stored = session.get(AgentTask, UUID(task["id"]))
    assert stored.usage["total_tokens"] == 410


def test_worker_keeps_the_error_reason_and_records_failed_usage(
    planner_db, pg_factory, monkeypatch
):
    from mytutoros.platform.agent import loop as agent_loop

    session, actor, _, _, _ = prepare(planner_db)

    async def fake_run(*args, **kwargs):
        return agent_loop.AgentOutcome(
            status="error",
            code="budget_exhausted",
            events=[{"type": "error", "code": "budget_exhausted", "reason": "time"}],
            usage={"total_tokens": 12, "total_cost_usd": 0.25, "total_calls": 1},
        )

    monkeypatch.setattr(agent_loop, "run_platform_agent", fake_run)
    gateway = ToolGateway(None)
    registry, ledger = _install(session, gateway, pg_factory)
    task, _ = _builder_task(session, actor, gateway, "worker-reason")
    session.commit()

    assert run_one(
        pg_factory,
        registry,
        WorkerScope("test", frozenset({tasks.JOB_KIND})),
        deletion_ledger=ledger,
    )

    session.expire_all()
    errors = [
        event
        for event in session.query(AgentEvent).filter(AgentEvent.task_id == UUID(task["id"]))
        if event.type == "error"
    ]
    assert errors[-1].payload == {"code": "budget_exhausted", "reason": "time"}
    assert session.get(AgentTask, UUID(task["id"])).usage["total_tokens"] == 12
    job = session.get(Job, UUID(task["job_id"]))
    assert job.state == "failed"
    assert job.attempt_count == 1


def test_worker_validation_failure_is_final_and_records_usage(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    answer = with_usage([text("``FINISH``\n<b>bad</b>")], 7)
    gateway = ToolGateway(ScriptedClient([answer]))
    registry, ledger = _install(session, gateway, pg_factory)
    task, _ = _builder_task(session, actor, gateway, "worker-validation")
    session.commit()

    assert run_one(
        pg_factory,
        registry,
        WorkerScope("test", frozenset({tasks.JOB_KIND})),
        deletion_ledger=ledger,
    )

    session.expire_all()
    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "failed"
    errors = [
        event
        for event in session.query(AgentEvent).filter(AgentEvent.task_id == UUID(task["id"]))
        if event.type == "error"
    ]
    assert errors[-1].payload["code"] == "validation_error"
    assert session.get(AgentTask, UUID(task["id"])).usage["total_tokens"] == 7
    job = session.get(Job, UUID(task["job_id"]))
    assert job.state == "failed"
    assert job.attempt_count == 1


def test_worker_without_a_provider_fails_honestly(planner_db, pg_factory):
    session, actor, _, _, _ = prepare(planner_db)
    gateway = ToolGateway(
        None,
        provider_error=PlatformError(
            "provider_unavailable",
            "No provider",
            details={"reason": "not_configured"},
        ),
    )
    registry, ledger = _install(session, gateway, pg_factory)
    task, _ = _builder_task(session, actor, gateway, "worker-provider", max_attempts=1)
    session.commit()

    assert run_one(
        pg_factory,
        registry,
        WorkerScope("test", frozenset({tasks.JOB_KIND})),
        deletion_ledger=ledger,
    )

    session.expire_all()
    result = tasks.get_task(session, actor, UUID(task["id"]))
    assert result["state"] == "failed"
    assert result["output"] is None
    errors = [
        event
        for event in session.query(AgentEvent).filter(AgentEvent.task_id == UUID(task["id"]))
        if event.type == "error"
    ]
    assert errors and errors[-1].payload["code"] == "provider_unavailable"


def test_event_payload_names_the_proposal_and_its_changes():
    from mytutoros.platform.agent.proposals import event_payload

    snapshot = {
        "id": "7b0f6c0e-61a5-4e84-9f27-2f2d1d1f0a11",
        "course_id": "0d6f3f2e-1f50-4a6d-8a0e-6f1f3c5a9b22",
        "base_revision": 3,
        "ops": [{"op": "add_block"}, {"op": "add_module"}],
        "summary": "Add block; Add module Fractions",
        "status": "pending",
    }
    payload = event_payload(snapshot)
    assert payload["id"] == snapshot["id"]
    assert payload["kind"] == "course_ops"
    assert payload["status"] == "pending"
    assert payload["ops"] == 2
    assert payload["changes"] == ["Add block", "Add module Fractions"]
    assert payload["course_id"] == snapshot["course_id"]
    assert "path_id" not in payload


def test_event_payload_for_rowless_kinds_keeps_the_kind_and_path():
    from mytutoros.platform.agent.proposals import event_payload

    payload = event_payload(
        {
            "id": "7b0f6c0e-61a5-4e84-9f27-2f2d1d1f0a11",
            "kind": "path",
            "course_id": None,
            "path_id": "0d6f3f2e-1f50-4a6d-8a0e-6f1f3c5a9b22",
            "base_revision": 2,
            "ops": [{"op": "add_course"}],
            "summary": "Change path: 1 edit(s), 3 courses after",
            "status": "pending",
        }
    )
    assert payload["kind"] == "path"
    assert payload["path_id"] == "0d6f3f2e-1f50-4a6d-8a0e-6f1f3c5a9b22"
    assert "course_id" not in payload
    assert payload["changes"] == ["Change path: 1 edit(s), 3 courses after"]


def test_block_descriptions_name_the_block_type():
    from mytutoros.platform.agent.proposals import _describe

    assert _describe({"op": "add_block", "block": {"type": "quiz.mcq"}}) == "Add quiz.mcq block"
    assert (
        _describe({"op": "update_block", "block": {"type": "rich_text"}})
        == "Update rich_text block"
    )
    assert _describe({"op": "add_block"}) == "Add block"
