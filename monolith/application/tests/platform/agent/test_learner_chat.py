"""Learner chat: the input contract and the event readers actually consume.

The web surfaces send `inputs.message` and listen for `content` events. Both were
untrue before this test file existed: the learner adapter only accepted
`message` (so `prompt` was rejected) and tool tasks stored their answer on the
task row without publishing it to the event log.
"""

from types import SimpleNamespace
from uuid import uuid4

import pytest

from mytutoros.platform.agent import tasks
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.agent.router import register
from mytutoros.platform.errors import PlatformError


class _Gateway:
    policy = AgentPolicy(enabled=True)
    secrets = ()

    def require_available(self):
        pass

    def require_tool_runtime(self):
        pass


def _setup(planner_db):
    session, actor, _, enrollment, lesson, *_ = planner_db
    AgentTask.__table__.create(session.connection())
    # The job handler for agent tasks is registered by the router, and start_task
    # enqueues through it.
    register(session.info["platform_registry"])
    return session, actor, enrollment, lesson


def test_learner_chat_requires_a_message(planner_db):
    session, actor, enrollment, _ = _setup(planner_db)
    with pytest.raises(PlatformError) as refused:
        tasks.start_task(
            session,
            actor,
            "learner_chat",
            {"prompt": "Why do angles add to 180?", "enrollment_id": str(enrollment)},
            f"chat-{uuid4()}",
            _Gateway(),
        )
    assert refused.value.code == "validation_error"


def test_learner_chat_accepts_a_message(planner_db):
    session, actor, enrollment, lesson = _setup(planner_db)
    row = tasks.start_task(
        session,
        actor,
        "learner_chat",
        {
            "message": "Why do angles add to 180?",
            "enrollment_id": str(enrollment),
            "lesson_id": str(lesson),
        },
        f"chat-{uuid4()}",
        _Gateway(),
    )
    assert row["task_type"] == "learner_chat"


def test_tool_task_publishes_its_answer_as_a_content_event(monkeypatch):
    recorded = []
    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(
        handler,
        "_store_event",
        lambda task_id, kind, payload, scope=None: recorded.append((kind, payload)),
    )

    async def fake_run(*args, **kwargs):
        return SimpleNamespace(
            status="ok",
            proposal={"text": "Angles in a triangle add to 180 degrees."},
            usage=None,
            events=[],
        )

    monkeypatch.setattr("mytutoros.platform.agent.loop.run_platform_agent", fake_run)
    monkeypatch.setattr("mytutoros.platform.agent.tools.build_agent_tools", lambda *a, **k: [])
    monkeypatch.setattr("mytutoros.platform.agent.gateway.platform_priced", lambda usage: None)
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")

    loaded = SimpleNamespace(
        task_id=uuid4(),
        task_type="learner_chat",
        user_id=uuid4(),
        tenant_id=uuid4(),
        inputs={},
        prompt="",
        context={},
        scope=None,
    )
    output, _usage, provenance = handler._run_tool_task(loaded, None)

    assert output["text"].startswith("Angles in a triangle")
    assert provenance["task_type"] == "learner_chat"
    assert recorded == [("content", {"text": "Angles in a triangle add to 180 degrees."})]


@pytest.fixture(autouse=True)
def _label_loop_engine(monkeypatch):
    """These tests script the label protocol, so they test the label loop on purpose."""
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")
