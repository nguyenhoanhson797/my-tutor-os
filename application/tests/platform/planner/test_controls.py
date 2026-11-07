from uuid import UUID

import pytest
from sqlalchemy import func, select

from mytutoros.platform.errors import PlatformError
from mytutoros.platform.events.consumers.planner import (
    JOB_KIND,
    consume_learning_event,
    handle_job,
    queue_pending_events,
)
from mytutoros.platform.events.models import OutboxEvent
from mytutoros.platform.jobs.service import WorkerScope, claim_job
from mytutoros.platform.learning import service as learning
from mytutoros.platform.mastery.models import Evidence
from mytutoros.platform.memory import service as memory
from mytutoros.platform.memory.models import MemoryFact
from mytutoros.platform.planner import service
from mytutoros.platform.planner.models import Goal, LearningPlan


def proposal(db):
    session, actor, _, enrollment, _, _, day = db
    goal = service.create_goal(
        session,
        actor,
        {"title": "Learn", "enrollment_id": enrollment, "target_date": day, "priority": 1},
    )
    plan = service.propose_plan(
        session, actor, UUID(goal["id"]), [{"date": day.isoformat(), "minutes": 30}]
    )
    return goal, plan


def test_proposal_acceptance_revision_replay_and_private_ownership(planner_db):
    session, actor, outsider, *_ = planner_db
    goal, plan = proposal(planner_db)
    assert plan["state"] == "proposed" and "accepted_at" not in plan
    assert (
        session.scalar(
            select(func.count()).select_from(LearningPlan).where(LearningPlan.state == "accepted")
        )
        == 0
    )
    accepted = service.accept_plan(session, actor, UUID(plan["id"]), 1, "accept")
    assert accepted["state"] == "accepted"
    assert service.accept_plan(session, actor, UUID(plan["id"]), 1, "accept") == accepted
    with pytest.raises(PlatformError) as error:
        service.accept_plan(session, actor, UUID(plan["id"]), 2, "accept")
    assert error.value.code == "idempotency_conflict"
    with pytest.raises(PlatformError) as error:
        service.owned(session, outsider, Goal, UUID(goal["id"]))
    assert error.value.code == "not_found"
    with pytest.raises(PlatformError) as error:
        service.edit_plan(session, actor, UUID(plan["id"]), 1, {"item_index": 0, "action": "skip"})
    assert error.value.code == "revision_conflict"
    day = planner_db[-1]
    with pytest.raises(PlatformError) as error:
        service.edit_plan(
            session,
            actor,
            UUID(plan["id"]),
            2,
            {"item_index": 0, "action": "edit", "date": day, "minutes": 31},
        )
    assert error.value.code == "validation_error"
    assert (
        service.owned(session, actor, LearningPlan, UUID(plan["id"])).schedule["items"][0][
            "minutes"
        ]
        == 20
    )


def test_evidence_replay_durable_job_and_optout(planner_db):
    session, actor, _, enrollment, lesson, block, _ = planner_db
    learning.submit_attempt(session, actor, enrollment, lesson, block, {"value": False}, "attempt")
    event = session.scalar(
        select(OutboxEvent).where(OutboxEvent.event_type == "learning.attempt_submitted.v1")
    )
    assert queue_pending_events(session) == 1
    assert queue_pending_events(session) == 0
    lease = claim_job(session, WorkerScope("fixture", frozenset({JOB_KIND})))
    assert lease and lease.actor.user_id == actor.user_id
    assert handle_job(session, lease) == {"event_id": str(event.id)}
    assert consume_learning_event(session, event.id) is False
    assert session.scalar(select(func.count()).select_from(Evidence)) == 1
    assert session.scalar(select(func.count()).select_from(MemoryFact)) == 0
    memory.preferences(session, actor, False)
    _, plan = proposal(planner_db)
    assert plan["schedule"]["personalization"] is False
    assert all(x["kind"] == "lesson" for x in plan["schedule"]["items"])


def test_confirm_correct_export_delete_and_optout(planner_db):
    session, actor, outsider, *_ = planner_db
    data = {"text": "Prefer mornings", "category": "preferences", "user_confirmed": True}
    row = memory.create_memory(session, actor, data)
    rid = UUID(row["id"])
    assert row["provenance"]["source"] == "user"
    with pytest.raises(PlatformError):
        memory.delete_memory(session, outsider, rid)
    corrected = memory.correct_memory(session, actor, rid, 1, data | {"text": "Prefer evenings"})
    assert corrected["revision"] == 2
    assert memory.export_memory(session, actor)["items"][0]["text"] == "Prefer evenings"
    memory.preferences(session, actor, False)
    assert memory.personalization_context(session, actor) == []
    assert len(memory.export_memory(session, actor)["items"]) == 1
    memory.delete_memory(session, actor, rid)
    assert memory.export_memory(session, actor)["items"] == []
