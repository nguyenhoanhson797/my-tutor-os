"""Home conversations: the kind column, the owner-scoped list, the endpoint and the latest window."""

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.conversations import (
    conversation_messages,
    ensure_conversation,
    list_home_conversations,
)
from mytutoros.platform.agent.models import AgentConversation, AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.router import register
from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.models import User
from mytutoros.platform.jobs.models import Job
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

DAY_ONE = datetime(2026, 11, 1, 9, tzinfo=timezone.utc)
DAY_TWO = datetime(2026, 11, 2, 9, tzinfo=timezone.utc)
# Longer than 80 characters, so the title must be cut.
FIRST_MESSAGE = (
    "Why do the angles in a triangle add up to 180 degrees, and does that still hold on a sphere?"
)
HOME_URL = "/api/v1/agent/home/conversations"
LEARNER_PASSWORD = "Strong-password-482!"
ITEM_KEYS = {"id", "created_at", "last_message_at", "title", "turns"}


class _Gateway:
    # Raised above the default daily cap of 20 so the window test can write 25 turns.
    policy = AgentPolicy(enabled=True, daily_tasks=100)
    secrets = ()

    def require_available(self):
        pass

    def require_tool_runtime(self):
        pass


class _NoMail:
    def send(self, address, purpose, token):
        pass


def _setup(planner_db):
    session, actor, outsider, enrollment, lesson, *_ = planner_db
    AgentTask.__table__.create(session.connection())
    register(session.info["platform_registry"])
    return session, actor, outsider, enrollment, lesson


def _turn(session, actor, enrollment, lesson, conversation_id, message, key, created_at):
    view = tasks.start_task(
        session,
        actor,
        "home_chat",
        {
            "message": message,
            "enrollment_id": str(enrollment),
            "lesson_id": str(lesson),
            "conversation_id": str(conversation_id),
        },
        key,
        _Gateway(),
    )
    row = session.get(AgentTask, UUID(view["id"]))
    row.created_at = created_at
    session.flush()
    return row


def _foreign_turn(session, *, tenant_id, user_id, conversation_id, message, created_at):
    """A turn owned by another (tenant, user) pair, written directly.

    The start path only ever writes the caller's own turns, so the cross-owner cases
    cannot be reached through it. Each turn needs its own job row for the foreign key.
    """
    job = Job(
        tenant_id=tenant_id,
        actor_id=user_id,
        session_id=uuid4(),
        kind=tasks.JOB_KIND,
        resource_kind="agent_task",
        resource_id=uuid4(),
        resource_tenant_id=tenant_id,
        resource_owner_id=user_id,
        idempotency_key=f"foreign-{uuid4()}",
        request_digest="a" * 64,
    )
    session.add(job)
    session.flush()
    session.add(
        AgentTask(
            id=uuid4(),
            tenant_id=tenant_id,
            user_id=user_id,
            job_id=job.id,
            task_type="learner_chat",
            inputs={"message": message, "conversation_id": str(conversation_id)},
            output={"text": "Foreign reply"},
            conversation_id=conversation_id,
            created_at=created_at,
        )
    )
    session.flush()


def _stored_kind(session, conversation_id):
    return session.scalar(
        select(AgentConversation.kind).where(AgentConversation.id == conversation_id)
    )


def _seed_home(session, actor, outsider, enrollment, lesson):
    ids = {name: uuid4() for name in ("older", "newer", "plain", "outsider_home")}
    ensure_conversation(session, actor, ids["older"], kind="home")
    _turn(session, actor, enrollment, lesson, ids["older"], "Older question", "older-1", DAY_ONE)

    ensure_conversation(session, actor, ids["newer"], kind="home")
    _turn(
        session,
        actor,
        enrollment,
        lesson,
        ids["newer"],
        FIRST_MESSAGE,
        "newer-1",
        DAY_ONE - timedelta(hours=1),
    )
    _turn(session, actor, enrollment, lesson, ids["newer"], "Follow-up", "newer-2", DAY_TWO)

    # A conversation that is not a home conversation, with the newest turn of all.
    ensure_conversation(session, actor, ids["plain"])
    # Written directly: a started home chat would file its conversation under the home kind.
    _foreign_turn(
        session,
        tenant_id=actor.tenant_id,
        user_id=actor.user_id,
        conversation_id=ids["plain"],
        message="Plain",
        created_at=DAY_TWO + timedelta(hours=1),
    )

    ensure_conversation(session, outsider, ids["outsider_home"], kind="home")
    session.flush()
    return ids


def test_ensure_conversation_sets_home_kind(planner_db):
    session, actor, *_ = _setup(planner_db)
    conversation = uuid4()
    ensure_conversation(session, actor, conversation, kind="home")
    assert _stored_kind(session, conversation) == "home"


def test_ensure_conversation_sets_kind_on_a_row_without_one(planner_db):
    session, actor, *_ = _setup(planner_db)
    conversation = uuid4()
    ensure_conversation(session, actor, conversation)
    assert _stored_kind(session, conversation) is None
    ensure_conversation(session, actor, conversation, kind="home")
    assert _stored_kind(session, conversation) == "home"


def test_a_call_without_kind_keeps_an_existing_home_kind(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    conversation = uuid4()
    ensure_conversation(session, actor, conversation, kind="home")
    ensure_conversation(session, actor, conversation)
    assert _stored_kind(session, conversation) == "home"
    # A later home turn starts under the same kind.
    _turn(session, actor, enrollment, lesson, conversation, "Hello", "keeps-kind", DAY_ONE)
    assert _stored_kind(session, conversation) == "home"


def test_ensure_conversation_rejects_kind_mismatch(planner_db):
    session, actor, *_ = _setup(planner_db)
    conversation = uuid4()
    ensure_conversation(session, actor, conversation, kind="home")
    with pytest.raises(PlatformError) as refused:
        ensure_conversation(session, actor, conversation, kind="builder")
    assert refused.value.code == "validation_error"


def test_conversation_messages_returns_latest_window(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    conversation = uuid4()
    for index in range(25):
        row = _turn(
            session,
            actor,
            enrollment,
            lesson,
            conversation,
            f"m{index}",
            f"window-{index}",
            DAY_ONE + timedelta(minutes=index),
        )
        row.output = {"text": f"r{index}"}
    session.flush()

    assert conversation_messages(
        session, actor.user_id, actor.tenant_id, conversation, limit=4
    ) == [
        {"role": "user", "content": "m23"},
        {"role": "assistant", "content": "r23"},
        {"role": "user", "content": "m24"},
        {"role": "assistant", "content": "r24"},
    ]


def test_list_home_conversations_scoped_and_ordered(planner_db):
    session, actor, outsider, enrollment, lesson = _setup(planner_db)
    ids = _seed_home(session, actor, outsider, enrollment, lesson)
    assert len(FIRST_MESSAGE) > 80

    page = list_home_conversations(session, actor)
    assert [item["id"] for item in page["items"]] == [str(ids["newer"]), str(ids["older"])]
    assert page["items"][0]["title"] == FIRST_MESSAGE[:80]
    assert page["items"][0]["turns"] == 2


def test_list_home_conversations_ignores_other_owners_turns(planner_db):
    session, actor, outsider, enrollment, lesson = _setup(planner_db)
    ids = _seed_home(session, actor, outsider, enrollment, lesson)
    newer = str(ids["newer"])
    baseline = next(
        item for item in list_home_conversations(session, actor)["items"] if item["id"] == newer
    )

    # Same tenant, other user. The early turn would become the title if the user term
    # were lost from the title query; the late turn would change the count and the
    # last activity if it were lost from the task join.
    _foreign_turn(
        session,
        tenant_id=actor.tenant_id,
        user_id=outsider.user_id,
        conversation_id=ids["newer"],
        message="Foreign opener",
        created_at=DAY_ONE - timedelta(hours=2),
    )
    _foreign_turn(
        session,
        tenant_id=actor.tenant_id,
        user_id=outsider.user_id,
        conversation_id=ids["newer"],
        message="Foreign late",
        created_at=DAY_TWO + timedelta(hours=12),
    )
    # Same user id, other tenant. Only the tenant term keeps this turn out.
    _foreign_turn(
        session,
        tenant_id=outsider.tenant_id,
        user_id=actor.user_id,
        conversation_id=ids["newer"],
        message="Other tenant",
        created_at=DAY_TWO + timedelta(hours=13),
    )

    page = list_home_conversations(session, actor)
    item = next(entry for entry in page["items"] if entry["id"] == newer)
    assert item == baseline
    assert item["turns"] == 2
    assert item["title"] == FIRST_MESSAGE[:80]
    assert datetime.fromisoformat(item["last_message_at"]) == DAY_TWO
    assert [entry["id"] for entry in page["items"]] == [newer, str(ids["older"])]


def _seed_route_rows(planner_db):
    session, actor, outsider, enrollment, lesson, *_ = _setup(planner_db)
    chatted = uuid4()
    ensure_conversation(session, actor, chatted, kind="home")
    _turn(session, actor, enrollment, lesson, chatted, "Why do angles add to 180?", "r-1", DAY_ONE)
    _turn(session, actor, enrollment, lesson, chatted, "And on a sphere?", "r-2", DAY_TWO)
    # Twenty more, so the owner has 21 home conversations and the default page is full.
    empty = [uuid4() for _ in range(20)]
    for conversation in empty:
        ensure_conversation(session, actor, conversation, kind="home")
    outsider_home = uuid4()
    ensure_conversation(session, outsider, outsider_home, kind="home")
    seeded = {
        "chatted": str(chatted),
        "owner_ids": {str(chatted), *(str(c) for c in empty)},
        "outsider_home": str(outsider_home),
        "owner_email": session.get(User, actor.user_id).email,
        "outsider_email": session.get(User, outsider.user_id).email,
    }
    # The app runs in its own sessions, so the fixture's rows must be committed first.
    session.commit()
    return seeded


def _route_app(planner_db, pg_factory, tmp_path):
    seeded = _seed_route_rows(planner_db)
    ledger = tmp_path / "deletions.jsonl"
    ledger.write_text("")
    app = create_app(
        PlatformSettings(insecure_loopback_cookies=True, deletion_ledger_path=str(ledger)),
        session_factory=pg_factory,
        email_adapter=_NoMail(),
    )
    return app, seeded


def _login(client, email):
    csrf = client.get("/api/v1/auth/session").json()["csrf_token"]
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": LEARNER_PASSWORD},
        headers={"Origin": "http://localhost:3000", "X-CSRF-Token": csrf},
    )
    assert response.status_code == 200, response.text


def test_home_route_lists_only_the_callers_home_conversations(planner_db, pg_factory, tmp_path):
    app, seeded = _route_app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as owner, TestClient(app) as other:
        _login(owner, seeded["owner_email"])
        response = owner.get(HOME_URL, params={"limit": 50})
        assert response.status_code == 200, response.text
        body = response.json()
        assert set(body) == {"items"}
        assert {item["id"] for item in body["items"]} == seeded["owner_ids"]
        chatted = next(item for item in body["items"] if item["id"] == seeded["chatted"])
        assert set(chatted) == ITEM_KEYS
        assert chatted["title"] == "Why do angles add to 180?"
        assert chatted["turns"] == 2
        assert datetime.fromisoformat(chatted["last_message_at"]) == DAY_TWO

        _login(other, seeded["outsider_email"])
        listed = other.get(HOME_URL).json()["items"]
        assert [item["id"] for item in listed] == [seeded["outsider_home"]]


def test_home_route_returns_twenty_by_default(planner_db, pg_factory, tmp_path):
    app, seeded = _route_app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as owner:
        _login(owner, seeded["owner_email"])
        default = owner.get(HOME_URL)
        assert default.status_code == 200, default.text
        assert len(default.json()["items"]) == 20
        # The owner has 21, so the 20 is the default page size and not the total.
        everything = owner.get(HOME_URL, params={"limit": 50}).json()["items"]
        assert len(everything) == 21


@pytest.mark.parametrize("limit", [0, 51], ids=["below_minimum", "above_maximum"])
def test_home_route_refuses_limits_outside_one_to_fifty(planner_db, pg_factory, tmp_path, limit):
    app, seeded = _route_app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as owner:
        _login(owner, seeded["owner_email"])
        response = owner.get(HOME_URL, params={"limit": limit})
    assert response.status_code == 422
    assert response.json()["code"] == "validation_error"


def test_home_route_requires_a_session(planner_db, pg_factory, tmp_path):
    app, _ = _route_app(planner_db, pg_factory, tmp_path)
    with TestClient(app) as anonymous:
        response = anonymous.get(HOME_URL)
    assert response.status_code == 401
    assert response.json()["code"] == "unauthenticated"


def test_a_home_chat_turn_posts_as_the_web_sends_it_and_then_lists_in_history(
    planner_db, pg_factory, tmp_path
):
    # The body, headers and verified-session rules are exactly what the learner home sends.
    app, email, _, _ = limits_route_app(
        planner_db, pg_factory, tmp_path, verified=True, limiter=_CountingLimiter()
    )
    conversation = str(uuid4())
    message = "What should I study today?"
    with TestClient(app) as learner:
        limits_login(learner, email)
        csrf = learner.get("/api/v1/auth/session").json()["csrf_token"]
        started = learner.post(
            "/api/v1/agent/tasks",
            json={
                "task_type": "home_chat",
                "inputs": {"message": message, "conversation_id": conversation},
            },
            headers={**ORIGIN, "X-CSRF-Token": csrf, "Idempotency-Key": f"home-{uuid4()}"},
        )
        listed = learner.get(HOME_URL)
    assert started.status_code == 202, started.text
    assert listed.status_code == 200, listed.text
    [item] = listed.json()["items"]
    assert item["id"] == conversation
    assert item["title"] == message
    assert item["turns"] == 1
