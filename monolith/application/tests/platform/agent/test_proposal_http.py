"""HTTP contracts for staged course proposals (review C1, I1, I2 and I4)."""

from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.events import AgentEvent
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.router import register
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.courses import service as course_service
from mytutoros.platform.courses.models import CourseDraft
from mytutoros.platform.identity.models import Membership, User
from mytutoros.platform.identity.service import signup
from mytutoros.platform.jobs.dispatcher import run_one
from mytutoros.platform.jobs.service import JobHandler, WorkerScope
from tests.platform.agent._scripted import FINAL_TURN, ScriptedClient, tool_turn


@pytest.fixture(autouse=True)
def _loop_engine(monkeypatch):
    """These tests script the tool loop's model turns, so they test the loop engine on purpose.

    deepagents is the default engine, and its agent does not follow these scripted turns.
    """
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")


PASSWORD = "Strong-password-482!"
ORIGIN = {"Origin": "http://localhost:3000"}


class _Gateway:
    policy = AgentPolicy(enabled=True, daily_tasks=1000)

    def require_available(self):
        pass


class _ToolGateway(_Gateway):
    def __init__(self, client):
        self.tool_client = client
        self.completion = None

    def require_tool_runtime(self):
        pass


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _course(session, actor):
    return session.scalar(select(CourseDraft).where(CourseDraft.owner_id == actor.user_id))


def _module(title):
    return {
        "id": str(uuid4()),
        "title": title,
        "position": 1,
        "lessons": [],
        "objectives": [],
        "prerequisites": [],
        "estimated_minutes": None,
    }


def _stage(session, actor, course, ops, *, base_revision=1):
    view = tasks.start_task(
        session,
        actor,
        "builder_chat",
        {
            "course_id": str(course.id),
            "message": "Edit this course",
            "conversation_id": str(uuid4()),
        },
        f"http-{uuid4()}",
        _Gateway(),
    )
    row = session.get(AgentTask, UUID(view["id"]))
    row.output = {
        "text": "Staged",
        "proposal": {
            # C1: the persisted id is the task id, which is what the API returns.
            "id": str(row.id),
            "course_id": str(course.id),
            "base_revision": base_revision,
            "ops": ops,
            "summary": "Staged changes",
            "status": "pending",
            "created_at": "2026-11-02T00:00:00+00:00",
        },
    }
    session.flush()
    return row


def _worker_task(session, actor, gateway, factory):
    course = _course(session, actor)
    view = tasks.start_task(
        session,
        actor,
        "builder_chat",
        {
            "course_id": str(course.id),
            "message": "Add a module",
            "conversation_id": str(uuid4()),
        },
        f"http-{uuid4()}",
        gateway,
    )
    registry, ledger = session.info["platform_registry"], session.info["deletion_ledger"]
    registry.job_handlers[tasks.JOB_KIND] = JobHandler(
        "agent.run", tasks.task_handler(gateway, factory, registry, deletion_ledger=ledger)
    )
    session.commit()
    assert run_one(
        factory,
        registry,
        WorkerScope("test", frozenset({tasks.JOB_KIND})),
        deletion_ledger=ledger,
    )
    session.expire_all()
    return session.get(AgentTask, UUID(view["id"])), course


def _app(session, pg_factory, tmp_path):
    AgentTask.__table__.create(session.connection(), checkfirst=True)
    AgentEvent.__table__.create(session.connection(), checkfirst=True)
    register(session.info["platform_registry"])
    session.commit()
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("", encoding="utf-8")
    return create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
    )


def _login(client, email):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers={**ORIGIN, "X-CSRF-Token": csrf},
    )
    assert response.status_code == 200, response.text
    return {**ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _member(session, actor):
    user, _ = signup(session, f"{uuid4()}@test.invalid", PASSWORD, "Member")
    membership = session.scalar(select(Membership).where(Membership.user_id == user.id))
    session.delete(membership)
    session.add(Membership(user_id=user.id, tenant_id=actor.tenant_id, role="learner"))
    session.flush()
    return user.email


def test_list_accept_and_discard_use_only_the_returned_id(planner_db, pg_factory, tmp_path):
    session, actor, _, *_ = planner_db
    course = _course(session, actor)
    app = _app(session, pg_factory, tmp_path)
    # The accepted proposal is produced by the real worker, so its persisted id is
    # whatever tasks.py writes. Nothing in this test supplies that id by hand.
    gateway = _ToolGateway(
        ScriptedClient(
            [
                tool_turn("propose.add_module", {"module": {"title": "A"}}, "c1"),
                FINAL_TURN,
            ]
        )
    )
    accepted, course = _worker_task(session, actor, gateway, pg_factory)
    assert accepted.output["proposal"]["id"] == str(accepted.id)
    discarded = _stage(
        session, actor, course, [{"op": "add_module", "module": _module("B"), "index": 1}]
    )
    session.commit()
    email = session.get(User, actor.user_id).email
    with TestClient(app) as owner:
        auth = _login(owner, email)
        listed = owner.get(f"/api/v1/courses/{course.id}/proposals")
        assert listed.status_code == 200, listed.text
        items = {item["id"]: item for item in listed.json()["items"]}
        assert set(items) == {str(accepted.id), str(discarded.id)}
        assert all(item["task_id"] == item["id"] for item in items.values())

        # No request body: the whole proposal is accepted.
        accepted_response = owner.post(
            f"/api/v1/proposals/{items[str(accepted.id)]['id']}/accept",
            headers={**auth, "If-Match": '"1"'},
        )
        assert accepted_response.status_code == 200, accepted_response.text
        body = accepted_response.json()
        assert body["proposal"]["id"] == str(accepted.id)
        assert body["proposal"]["status"] == "accepted"
        assert body["revision"] == 2

        after = owner.get(f"/api/v1/courses/{course.id}/proposals", params={"status": "accepted"})
        assert [item["id"] for item in after.json()["items"]] == [str(accepted.id)]

        discarded_response = owner.post(f"/api/v1/proposals/{discarded.id}/discard", headers=auth)
        assert discarded_response.status_code == 200, discarded_response.text
        assert discarded_response.json()["status"] == "discarded"

        assert owner.get(f"/api/v1/courses/{course.id}/proposals").json()["items"] == []

    session.expire_all()
    draft = session.get(CourseDraft, course.id)
    assert draft.revision == 2
    titles = [module["title"] for module in draft.content["modules"]]
    assert len(titles) == 2
    assert "A" in titles


def test_partial_accept_and_relist(planner_db, pg_factory, tmp_path):
    session, actor, _, *_ = planner_db
    course = _course(session, actor)
    app = _app(session, pg_factory, tmp_path)
    row = _stage(
        session,
        actor,
        course,
        [
            {"op": "add_module", "module": _module("First"), "index": 1},
            {"op": "add_module", "module": _module("Second"), "index": 1},
        ],
    )
    session.commit()
    email = session.get(User, actor.user_id).email
    with TestClient(app) as owner:
        auth = _login(owner, email)
        response = owner.post(
            f"/api/v1/proposals/{row.id}/accept",
            json={"op_indexes": [1]},
            headers={**auth, "If-Match": '"1"'},
        )
        assert response.status_code == 200, response.text
        assert response.json()["proposal"]["status"] == "partially_accepted"
        assert response.json()["proposal"]["accepted_indexes"] == [1]
        relisted = owner.get(
            f"/api/v1/courses/{course.id}/proposals",
            params={"status": "partially_accepted"},
        ).json()["items"]
        assert [item["id"] for item in relisted] == [str(row.id)]

    session.expire_all()
    draft = session.get(CourseDraft, course.id)
    titles = [module["title"] for module in draft.content["modules"]]
    assert "Second" in titles and "First" not in titles


def test_stale_accept_is_409_with_the_failing_index_then_discards(planner_db, pg_factory, tmp_path):
    session, actor, _, *_ = planner_db
    course = _course(session, actor)
    block_id = course.content["modules"][0]["lessons"][0]["blocks"][0]["id"]
    app = _app(session, pg_factory, tmp_path)
    row = _stage(session, actor, course, [{"op": "remove_block", "id": str(block_id)}])
    # A person deletes the same block after staging: the rebase now fails.
    course_service.apply_draft_ops(
        session, actor, course.id, [{"op": "remove_block", "id": str(block_id)}], 1
    )
    session.commit()
    email = session.get(User, actor.user_id).email
    with TestClient(app) as owner:
        auth = _login(owner, email)
        # The client sends the current ETag, as a normal reload-then-accept does.
        stale = owner.post(
            f"/api/v1/proposals/{row.id}/accept",
            headers={**auth, "If-Match": '"2"'},
        )
        assert stale.status_code == 409, stale.text
        assert stale.json()["code"] == "proposal_stale"
        assert stale.json()["details"]["index"] == 0

        discarded = owner.post(f"/api/v1/proposals/{row.id}/discard", headers=auth)
        assert discarded.status_code == 200, discarded.text
        assert discarded.json()["status"] == "discarded"


def test_proposal_routes_check_the_owner_the_editor_role_and_the_tenant(
    planner_db, pg_factory, tmp_path
):
    session, actor, outsider, *_ = planner_db
    course = _course(session, actor)
    app = _app(session, pg_factory, tmp_path)
    row = _stage(session, actor, course, [{"op": "add_module", "module": _module("X"), "index": 1}])
    member_email = _member(session, actor)
    owner_email = session.get(User, actor.user_id).email
    outsider_email = session.get(User, outsider.user_id).email
    session.commit()
    url = f"/api/v1/courses/{course.id}/proposals"
    with (
        TestClient(app) as owner,
        TestClient(app) as member,
        TestClient(app) as other,
    ):
        _login(owner, owner_email)
        member_auth = _login(member, member_email)
        other_auth = _login(other, outsider_email)
        assert owner.get(url).status_code == 200
        # Same tenant, no course.edit: the list is forbidden and the owner's
        # proposal is invisible to accept.
        assert member.get(url).status_code == 403
        denied = member.post(
            f"/api/v1/proposals/{row.id}/accept",
            headers={**member_auth, "If-Match": '"1"'},
        )
        assert denied.status_code == 404
        # Another tenant sees the same 404 as an unknown proposal.
        assert other.get(url).status_code == 404
        assert (
            other.post(f"/api/v1/proposals/{row.id}/discard", headers=other_auth).status_code == 404
        )
