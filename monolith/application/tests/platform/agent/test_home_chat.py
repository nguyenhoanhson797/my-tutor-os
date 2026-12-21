"""Home chat: a task with no enrollment, a learner-safe home context, and a bounded size.

The landing chat sends `message` and `conversation_id` only. Its context carries the
learner's own goals, enrollments, current lessons and recent turns, and never a quiz
answer key. A withdrawn release is skipped, so an old home task still reads.
"""

import asyncio
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
import json
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, func, select

from mytutoros.platform.agent import adapters, tasks
from mytutoros.platform.agent.conversations import conversation_messages
from mytutoros.platform.agent.loop import authorize_task_scope
from mytutoros.platform.agent.models import AgentConversation, AgentTask
from mytutoros.platform.agent.policy import AgentPolicy, TaskInputs
from mytutoros.platform.agent.router import register
from mytutoros.platform.agent.tools.builder import build_agent_tools
from mytutoros.platform.courses import service as courses
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.learning import service as learning
from mytutoros.platform.learning.models import Enrollment
from mytutoros.platform.planner.models import Goal, LearningProfile


class _Gateway:
    policy = AgentPolicy(enabled=True)
    secrets = ()

    def require_available(self):
        pass

    def require_tool_runtime(self):
        pass


def _setup(planner_db):
    session, actor, outsider, enrollment, lesson, *_ = planner_db
    AgentTask.__table__.create(session.connection())
    register(session.info["platform_registry"])
    return session, actor, outsider, enrollment, lesson


def _enroll_in_new_course(session, actor, markdown_chars, title=None, lesson_title="Long lesson"):
    """Publish a one-lesson course with a long text block and enroll the actor in it."""
    outline = {
        "title": title or f"Course {uuid4().hex[:8]}",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "Module",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid4()),
                        "title": lesson_title,
                        "position": 0,
                        "estimated_minutes": 20,
                        "blocks": [
                            {
                                "id": str(uuid4()),
                                "type": "rich_text",
                                "schemaVersion": 1,
                                "data": {"markdown": "x" * markdown_chars},
                            }
                        ],
                    }
                ],
            }
        ],
    }
    draft = courses.create_course(session, actor, outline)
    release = courses.publish_course(session, actor, UUID(draft["id"]), 1)
    return UUID(learning.enroll(session, actor, release.id, f"enroll-{uuid4()}")["id"])


@contextmanager
def _statements_on(session):
    seen = []
    engine = session.get_bind().engine

    def record(_conn, _cursor, statement, _parameters, _context, _executemany):
        seen.append(" ".join(statement.split()))

    event.listen(engine, "before_cursor_execute", record)
    try:
        yield seen
    finally:
        event.remove(engine, "before_cursor_execute", record)


def _keys(value):
    if isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from _keys(item)
    elif isinstance(value, list):
        for item in value:
            yield from _keys(item)


def test_home_chat_starts_without_enrollment(planner_db):
    session, actor, *_ = _setup(planner_db)
    conversation = uuid4()
    view = tasks.start_task(
        session,
        actor,
        "home_chat",
        {"message": "hi", "conversation_id": str(conversation)},
        f"home-{uuid4()}",
        _Gateway(),
    )
    assert view["task_type"] == "home_chat"
    assert view["state"] == "queued"
    stored = session.scalar(
        select(AgentConversation.kind).where(AgentConversation.id == conversation)
    )
    assert stored == "home"


def test_home_chat_requires_conversation_id(planner_db):
    session, actor, *_ = _setup(planner_db)
    with pytest.raises(PlatformError) as refused:
        tasks.start_task(
            session, actor, "home_chat", {"message": "hi"}, f"home-{uuid4()}", _Gateway()
        )
    assert refused.value.code == "validation_error"


def test_home_chat_requires_a_message(planner_db):
    session, actor, *_ = _setup(planner_db)
    with pytest.raises(PlatformError) as refused:
        tasks.start_task(
            session,
            actor,
            "home_chat",
            {"conversation_id": str(uuid4())},
            f"home-{uuid4()}",
            _Gateway(),
        )
    assert refused.value.code == "validation_error"


def test_home_chat_rejects_course_id(planner_db):
    session, actor, *_ = _setup(planner_db)
    with pytest.raises(PlatformError) as refused:
        tasks.start_task(
            session,
            actor,
            "home_chat",
            {
                "message": "hi",
                "conversation_id": str(uuid4()),
                "course_id": str(uuid4()),
            },
            f"home-{uuid4()}",
            _Gateway(),
        )
    assert refused.value.code == "validation_error"


def test_home_context_contents(planner_db):
    session, actor, _, enrollment, lesson = _setup(planner_db)
    conversation = uuid4()
    session.add(
        Goal(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            enrollment_id=enrollment,
            title="Finish the angles unit",
            target_date=date(2026, 12, 1),
        )
    )
    session.flush()
    view = tasks.start_task(
        session,
        actor,
        "home_chat",
        {"message": "What next?", "conversation_id": str(conversation)},
        f"home-{uuid4()}",
        _Gateway(),
    )
    session.get(AgentTask, UUID(view["id"])).output = {"text": "Try the angles lesson."}
    session.flush()

    context = adapters._home_context(
        session,
        actor,
        TaskInputs.model_validate(
            {"message": "Anything else?", "conversation_id": str(conversation)}
        ),
    )

    assert context["enrollments"][0]["enrollment_id"] == str(enrollment)
    assert context["enrollments"][0]["current_lesson_id"] == str(lesson)
    assert context["enrollments"][0]["current_lesson_title"] == "Lesson"
    assert context["enrollments"][0]["percent"] == 0
    assert context["goals"] == [{"title": "Finish the angles unit", "target_date": "2026-12-01"}]
    assert context["history"] == [
        {"role": "user", "content": "What next?"},
        {"role": "assistant", "content": "Try the angles lesson."},
    ]
    assert context["lessons"][0]["id"] == str(lesson)
    assert context["message"] == "Anything else?"
    # The planner fixture's quiz block carries an answer key; it must not reach the context.
    assert not {"answer", "explanation"} & set(_keys(context))


def test_home_context_skips_withdrawn_release(planner_db, monkeypatch):
    session, actor, _, enrollment, _ = _setup(planner_db)
    release_id = session.get(Enrollment, enrollment).release_id
    conversation = str(uuid4())
    view = tasks.start_task(
        session,
        actor,
        "home_chat",
        {"message": "hi", "conversation_id": conversation},
        f"home-{uuid4()}",
        _Gateway(),
    )
    # Withdrawal is simulated at the courses boundary: the release can no longer be
    # authorized for this enrollment. A real release cannot be deleted under its enrollment.
    authorize_release = courses._authorize

    def withdrawn(session_, actor_, action, record, kind):
        if record.id == release_id:
            raise PlatformError("not_found")
        return authorize_release(session_, actor_, action, record, kind)

    monkeypatch.setattr(courses, "_authorize", withdrawn)

    context, _ = adapters.AgentContextAdapter().build(
        session,
        actor,
        "home_chat",
        {"message": "hi", "conversation_id": conversation},
    )
    assert context["enrollments"] == []
    assert context["lessons"] == []
    # The earlier home task still reads, as GET /agent/tasks/{id} does.
    assert tasks.get_task(session, actor, UUID(view["id"]))["id"] == view["id"]


def test_home_build_uses_bounded_sql_and_start_does_not_build(planner_db, monkeypatch):
    session, actor, *_ = _setup(planner_db)
    for _ in range(2):
        _enroll_in_new_course(session, actor, markdown_chars=50)
    inputs = {"message": "What next?", "conversation_id": str(uuid4())}

    builds, checks = [], []
    real_build = adapters.AgentContextAdapter.build
    real_check = adapters.AgentContextAdapter.check_access

    def counted_build(self, *args, **kwargs):
        builds.append(args[2])
        return real_build(self, *args, **kwargs)

    def counted_check(self, *args, **kwargs):
        checks.append(args[2])
        return real_check(self, *args, **kwargs)

    monkeypatch.setattr(adapters.AgentContextAdapter, "build", counted_build)
    monkeypatch.setattr(adapters.AgentContextAdapter, "check_access", counted_check)
    tasks.start_task(session, actor, "home_chat", inputs, f"home-{uuid4()}", _Gateway())
    # start_task validates and authorizes without building the context. The direct check plus
    # the enqueue and view authorizations (both resolve the task through owned()) stay light.
    assert builds == []
    assert checks and set(checks) == {"home_chat"}

    with _statements_on(session) as seen:
        context, _ = adapters.AgentContextAdapter().build(session, actor, "home_chat", inputs)
    assert len(context["enrollments"]) == 3
    assert len(seen) <= 12, [
        statement.split(" FROM ", 1)[-1].split(" WHERE ", 1)[0] for statement in seen
    ]
    release_reads = [item for item in seen if "FROM platform_course_releases" in item]
    assert len(release_reads) == 1, seen


def test_home_context_fits_cap(planner_db):
    session, actor, *_ = _setup(planner_db)
    for _ in range(10):
        _enroll_in_new_course(session, actor, markdown_chars=3000)
    message = "Plan my week around the angles unit."

    context = adapters._home_context(
        session,
        actor,
        TaskInputs.model_validate({"message": message, "conversation_id": str(uuid4())}),
    )

    assert len(json.dumps(context, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS
    assert context["message"] == message
    assert len(context["enrollments"]) == 10
    assert len(context["lessons"]) < len(context["enrollments"])


def test_home_context_trims_lessons_before_history():
    history = [
        {"role": "user" if index % 2 == 0 else "assistant", "content": f"turn {index}"}
        for index in range(4)
    ]
    context = {
        "profile": {},
        "goals": [],
        "enrollments": [],
        "lessons": [
            {"id": str(index), "blocks": [{"data": {"markdown": "x" * 4000}}]} for index in range(3)
        ],
        "history": history,
        "message": "keep me",
    }

    trimmed = adapters._fit_home_context(context)

    assert len(json.dumps(trimmed, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS
    # Lessons go from the end; the history that fits is kept whole.
    assert [item["id"] for item in trimmed["lessons"]] == ["0", "1"]
    assert trimmed["history"] == history
    assert trimmed["message"] == "keep me"


def test_home_context_trims_oldest_history_after_lessons():
    history = [
        {"role": "user" if index % 2 == 0 else "assistant", "content": f"{index} " + "y" * 1000}
        for index in range(20)
    ]
    context = {
        "profile": {},
        "goals": [],
        "enrollments": [],
        "lessons": [{"id": "only", "blocks": [{"data": {"markdown": "x" * 100}}]}],
        "history": history,
        "message": "keep me",
    }

    trimmed = adapters._fit_home_context(context)

    assert len(json.dumps(trimmed, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS
    assert trimmed["lessons"] == []
    assert 0 < len(trimmed["history"]) < len(history)
    assert trimmed["history"] == history[-len(trimmed["history"]) :]
    assert trimmed["message"] == "keep me"


def test_home_context_is_scoped_to_the_actor(planner_db):
    session, actor, outsider, enrollment, _ = _setup(planner_db)
    shared_conversation = uuid4()
    session.add_all(
        [
            Goal(
                tenant_id=outsider.tenant_id,
                user_id=outsider.user_id,
                enrollment_id=uuid4(),
                title="Outsider goal",
                target_date=date(2026, 12, 1),
            ),
            LearningProfile(
                tenant_id=outsider.tenant_id,
                user_id=outsider.user_id,
                preferences={"secret": "outsider"},
            ),
        ]
    )
    session.flush()
    outsider_task = tasks.start_task(
        session,
        outsider,
        "home_chat",
        {"message": "outsider question", "conversation_id": str(shared_conversation)},
        f"home-{uuid4()}",
        _Gateway(),
    )
    session.get(AgentTask, UUID(outsider_task["id"])).output = {"text": "outsider answer"}
    session.flush()

    context = adapters._home_context(
        session,
        actor,
        TaskInputs.model_validate({"message": "mine", "conversation_id": str(shared_conversation)}),
    )

    assert context["goals"] == []
    assert context["profile"] == {}
    assert context["history"] == []
    assert [item["enrollment_id"] for item in context["enrollments"]] == [str(enrollment)]


def test_home_context_reads_profile_preferences_without_writing(planner_db):
    session, actor, *_ = _setup(planner_db)
    inputs = TaskInputs.model_validate({"message": "hi", "conversation_id": str(uuid4())})

    context = adapters._home_context(session, actor, inputs)
    assert context["profile"] == {}
    profiles = session.scalar(
        select(func.count())
        .select_from(LearningProfile)
        .where(LearningProfile.user_id == actor.user_id)
    )
    assert profiles == 0

    session.add(
        LearningProfile(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            preferences={
                "pace": "steady",
                "answer": "free text the learner chose",
                "content_style": "video_images",
                "content_style_note": "short clips",
            },
        )
    )
    session.flush()
    context = adapters._home_context(session, actor, inputs)
    # A preference named like a quiz answer key never reaches the context, and neither does
    # the content style: it is rendered as its own labelled block by content_style.
    assert context["profile"] == {"pace": "steady"}


def test_home_chat_emits_content_event(monkeypatch):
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
            proposal={"text": "Try the angles lesson next."},
            usage=None,
            events=[],
        )

    monkeypatch.setattr("mytutoros.platform.agent.loop.run_platform_agent", fake_run)
    monkeypatch.setattr("mytutoros.platform.agent.tools.build_agent_tools", lambda *a, **k: [])
    monkeypatch.setattr("mytutoros.platform.agent.gateway.platform_priced", lambda usage: None)
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")

    loaded = SimpleNamespace(
        task_id=uuid4(),
        task_type="home_chat",
        user_id=uuid4(),
        tenant_id=uuid4(),
        inputs={},
        prompt="",
        context={},
        scope=None,
    )
    output, _usage, provenance = handler._run_tool_task(loaded, None)

    assert output["text"] == "Try the angles lesson next."
    assert provenance["task_type"] == "home_chat"
    assert recorded == [("content", {"text": "Try the angles lesson next."})]


def test_a_run_falls_back_to_the_loop_when_deepagents_cannot_serve_it(monkeypatch):
    recorded = []
    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(
        handler,
        "_store_event",
        lambda task_id, kind, payload, scope=None: recorded.append((kind, payload)),
    )
    monkeypatch.delenv("PLATFORM_AGENT_ENGINE", raising=False)
    monkeypatch.setattr(
        "mytutoros.platform.agent.deepagents_runner.deepagents_installed", lambda: False
    )

    async def fake_run(*args, **kwargs):
        return SimpleNamespace(
            status="ok",
            proposal={"text": "Try the angles lesson next."},
            usage=None,
            events=[],
        )

    monkeypatch.setattr("mytutoros.platform.agent.loop.run_platform_agent", fake_run)
    monkeypatch.setattr("mytutoros.platform.agent.tools.build_agent_tools", lambda *a, **k: [])
    monkeypatch.setattr("mytutoros.platform.agent.gateway.platform_priced", lambda usage: None)

    loaded = SimpleNamespace(
        task_id=uuid4(),
        task_type="home_chat",
        user_id=uuid4(),
        tenant_id=uuid4(),
        inputs={},
        prompt="",
        context={},
        scope=None,
    )
    output, _usage, provenance = handler._run_tool_task(loaded, None)

    # The label loop answered, and the run says why it did.
    assert output["text"] == "Try the angles lesson next."
    assert provenance["adapter_version"] == "tool-loop-v1"
    assert provenance["engine_fallback"] == "not_installed"
    assert ("status", {"code": "engine_fallback", "reason": "not_installed"}) in recorded


def test_authorize_scope_allows_home_without_enrollment(planner_db):
    session, actor, outsider, enrollment, _ = _setup(planner_db)
    inputs = {"message": "x", "conversation_id": str(uuid4())}

    assert authorize_task_scope(session, actor, "home_chat", None, inputs, False) is None

    # An enrollment named on a home task is still gated by the enrollment itself.
    named = {**inputs, "enrollment_id": str(enrollment)}
    assert authorize_task_scope(session, actor, "home_chat", None, named, False) is None
    with pytest.raises(PlatformError) as refused:
        authorize_task_scope(session, outsider, "home_chat", None, named, False)
    assert refused.value.code == "not_found"


T0 = datetime(2026, 11, 1, 9, tzinfo=timezone.utc)
BUILDER_REPLY = "BUILDER-DRAFT-ANSWER: the angles of a triangle add up to 180 degrees."


def _answered_turn(session, actor, task_type, inputs, reply, created_at):
    """Start one task and store its answer, as the worker would. Turns sort by created_at."""
    view = tasks.start_task(session, actor, task_type, inputs, f"{task_type}-{uuid4()}", _Gateway())
    row = session.get(AgentTask, UUID(view["id"]))
    row.output = {"text": reply}
    row.created_at = created_at
    session.flush()
    return row


def _builder_and_home_conversation(session, actor, enrollment):
    """One builder turn and then one home turn, both under the same conversation id."""
    conversation = uuid4()
    course = session.get(Enrollment, enrollment).course_id
    _answered_turn(
        session,
        actor,
        "builder_chat",
        {
            "course_id": str(course),
            "message": "Draft a summary",
            "conversation_id": str(conversation),
        },
        BUILDER_REPLY,
        T0,
    )
    _answered_turn(
        session,
        actor,
        "home_chat",
        {"message": "What next?", "conversation_id": str(conversation)},
        "Try the angles lesson.",
        T0 + timedelta(minutes=1),
    )
    return conversation


def test_outline_read_for_home_names_each_course_and_current_lesson(planner_db):
    session, actor, _, enrollment, lesson, *_ = _setup(planner_db)
    context, _ = adapters.AgentContextAdapter().build(
        session, actor, "home_chat", {"message": "hi", "conversation_id": str(uuid4())}
    )
    outline = next(
        tool
        for tool in build_agent_tools("home_chat", context=context)
        if tool.name == "outline.read"
    )

    payload = json.loads(asyncio.run(outline.execute()).content)

    [item] = payload["enrollments"]
    assert item["enrollment_id"] == str(enrollment)
    assert item["title"] == "Course"
    assert item["lessons"] == [{"id": str(lesson), "title": "Lesson"}]


def test_home_context_keeps_non_latin_lessons_that_fit():
    # Two 4000-character CJK lessons are about 8100 characters as the loop sends them, but
    # about 48000 once json.dumps escapes them, so the cap must keep both.
    lessons = [
        {"id": str(index), "blocks": [{"data": {"markdown": "数" * 4000}}]} for index in range(2)
    ]
    context = {
        "profile": {},
        "goals": [],
        "enrollments": [],
        "lessons": lessons,
        "history": [],
        "message": "保留",
    }
    assert len(json.dumps(context, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS

    trimmed = adapters._fit_home_context(context)

    assert [item["id"] for item in trimmed["lessons"]] == ["0", "1"]
    assert len(json.dumps(trimmed, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS


def test_home_context_unshrinkable_parts_end_under_cap(planner_db):
    session, actor, *_ = _setup(planner_db)
    for _ in range(10):
        _enroll_in_new_course(
            session, actor, markdown_chars=10, title="T" * 1000, lesson_title="L" * 1000
        )
    session.add(
        LearningProfile(
            tenant_id=actor.tenant_id,
            user_id=actor.user_id,
            preferences={f"pref{index}": "v" * 2000 for index in range(20)},
        )
    )
    session.flush()
    message = "Plan my week."

    context = adapters._home_context(
        session,
        actor,
        TaskInputs.model_validate({"message": message, "conversation_id": str(uuid4())}),
    )

    assert len(json.dumps(context, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS
    assert context["message"] == message
    assert len(context["enrollments"]) == 10
    assert max(len(item["course_title"]) for item in context["enrollments"]) <= 200
    assert max(len(item["current_lesson_title"]) for item in context["enrollments"]) <= 200
    assert all(len(value) <= 300 for value in context["profile"].values())


def test_home_history_reads_only_home_turns(planner_db):
    session, actor, _, enrollment, *_ = _setup(planner_db)
    conversation = _builder_and_home_conversation(session, actor, enrollment)

    context = adapters._home_context(
        session,
        actor,
        TaskInputs.model_validate({"message": "And then?", "conversation_id": str(conversation)}),
    )

    assert context["history"] == [
        {"role": "user", "content": "What next?"},
        {"role": "assistant", "content": "Try the angles lesson."},
    ]
    assert "BUILDER-DRAFT-ANSWER" not in json.dumps(context, ensure_ascii=False)


def test_a_question_only_turn_reaches_the_next_turns_history(planner_db, monkeypatch):
    """The turn says nothing but its question; the answer turn must still see what was asked."""
    session, actor, *_ = _setup(planner_db)
    conversation = uuid4()
    started = tasks.start_task(
        session,
        actor,
        "home_chat",
        {"message": "Teach me to code", "conversation_id": str(conversation)},
        "question-history",
        _Gateway(),
    )
    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(handler, "_store_event", lambda *args, **kwargs: None)

    async def fake_run(*args, **kwargs):
        # The tool asks; the loop emits it on the task stream and the turn carries no answer text.
        kwargs["emit"](
            "ask_user", {"question": "Which language first?", "options": ["Python", "Rust"]}
        )
        return SimpleNamespace(status="ok", proposal={"text": ""}, usage=None, events=[])

    monkeypatch.setattr("mytutoros.platform.agent.loop.run_platform_agent", fake_run)
    monkeypatch.setattr("mytutoros.platform.agent.tools.build_agent_tools", lambda *a, **k: [])
    monkeypatch.setattr("mytutoros.platform.agent.gateway.platform_priced", lambda usage: None)
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")

    row = session.get(AgentTask, UUID(started["id"]))
    loaded = SimpleNamespace(
        task_id=row.id,
        task_type="home_chat",
        user_id=actor.user_id,
        tenant_id=actor.tenant_id,
        inputs=row.inputs,
        prompt="",
        context={},
        scope=None,
    )
    output, _usage, _provenance = handler._run_tool_task(loaded, None)
    row.output = output
    row.created_at = T0
    session.flush()
    _answered_turn(
        session,
        actor,
        "home_chat",
        {"message": "Python", "conversation_id": str(conversation)},
        "Python it is. Start with variables.",
        T0 + timedelta(minutes=1),
    )

    context = adapters._home_context(
        session,
        actor,
        TaskInputs.model_validate({"message": "What next?", "conversation_id": str(conversation)}),
    )

    assert context["history"] == [
        {"role": "user", "content": "Teach me to code"},
        {"role": "assistant", "content": "Which language first?"},
        {"role": "user", "content": "Python"},
        {"role": "assistant", "content": "Python it is. Start with variables."},
    ]


def test_conversation_messages_keeps_every_turn_without_a_filter(planner_db):
    session, actor, _, enrollment, *_ = _setup(planner_db)
    conversation = _builder_and_home_conversation(session, actor, enrollment)

    messages = conversation_messages(session, actor.user_id, actor.tenant_id, conversation)

    assert [item["content"] for item in messages] == [
        "Draft a summary",
        BUILDER_REPLY,
        "What next?",
        "Try the angles lesson.",
    ]


def test_conversation_messages_can_be_limited_to_task_types(planner_db):
    session, actor, _, enrollment, *_ = _setup(planner_db)
    conversation = _builder_and_home_conversation(session, actor, enrollment)

    messages = conversation_messages(
        session,
        actor.user_id,
        actor.tenant_id,
        conversation,
        task_types=frozenset({"home_chat"}),
    )

    assert [item["content"] for item in messages] == ["What next?", "Try the angles lesson."]


def test_task_type_filter_applies_before_the_latest_window(planner_db):
    session, actor, _, enrollment, *_ = _setup(planner_db)
    conversation = uuid4()
    course = session.get(Enrollment, enrollment).course_id
    _answered_turn(
        session,
        actor,
        "home_chat",
        {"message": "Where was I?", "conversation_id": str(conversation)},
        "On the angles lesson.",
        T0,
    )
    for minute in range(1, 4):
        _answered_turn(
            session,
            actor,
            "builder_chat",
            {
                "course_id": str(course),
                "message": f"Draft {minute}",
                "conversation_id": str(conversation),
            },
            BUILDER_REPLY,
            T0 + timedelta(minutes=minute),
        )

    messages = conversation_messages(
        session,
        actor.user_id,
        actor.tenant_id,
        conversation,
        limit=2,
        task_types=frozenset({"home_chat"}),
    )

    assert [item["content"] for item in messages] == ["Where was I?", "On the angles lesson."]


@pytest.fixture(autouse=True)
def _label_loop_engine(monkeypatch):
    """These tests script the label protocol, so they test the label loop on purpose."""
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")


def test_a_turn_that_asks_a_question_stores_the_card_with_the_turn(monkeypatch):
    recorded = []
    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(
        handler,
        "_store_event",
        lambda task_id, kind, payload, scope=None: recorded.append((kind, payload)),
    )

    async def fake_run(*args, **kwargs):
        # The tool asks; the loop emits it on the task stream and the turn carries no answer text.
        kwargs["emit"](
            "ask_user", {"question": "Which language first?", "options": ["Python", "Rust"]}
        )
        return SimpleNamespace(status="ok", proposal={"text": ""}, usage=None, events=[])

    monkeypatch.setattr("mytutoros.platform.agent.loop.run_platform_agent", fake_run)
    monkeypatch.setattr("mytutoros.platform.agent.tools.build_agent_tools", lambda *a, **k: [])
    monkeypatch.setattr("mytutoros.platform.agent.gateway.platform_priced", lambda usage: None)
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")

    loaded = SimpleNamespace(
        task_id=uuid4(),
        task_type="home_chat",
        user_id=uuid4(),
        tenant_id=uuid4(),
        inputs={},
        prompt="",
        context={},
        scope=None,
    )
    output, _usage, _provenance = handler._run_tool_task(loaded, None)

    assert output["ask_user"] == {
        "question": "Which language first?",
        "options": ["Python", "Rust"],
    }, "the stored turn must carry the card, not only the live event"
    assert output["text"] == "Which language first?", "the history read needs the question"
    assert (
        "ask_user",
        {"question": "Which language first?", "options": ["Python", "Rust"]},
    ) in recorded
