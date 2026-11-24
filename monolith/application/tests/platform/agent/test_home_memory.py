"""Home chat memory: the memory.remember tool, what a turn may save, and memory in the context.

The tool never writes. It stages a fact, checks that the learner's own words contain the
quoted evidence, and the task's write phase stores what was staged.
"""

import asyncio
import json
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select

from mytutoros.platform.agent import adapters, tasks
from mytutoros.platform.agent.loop import authorize_tool_call
from mytutoros.platform.agent.memory_recorder import (
    MAX_REMEMBERED,
    MemoryRecorder,
    store_remembered,
)
from mytutoros.platform.agent.models import AgentTask
from mytutoros.platform.agent.policy import AgentPolicy, TaskInputs, validate_output
from mytutoros.platform.agent.router import register
from mytutoros.platform.agent.tools.builder import build_agent_tools
from mytutoros.platform.memory import service as memory
from mytutoros.platform.memory.models import MemoryFact, MemoryPreference

MESSAGE = "I prefer worked examples, not long reading"


class _Gateway:
    policy = AgentPolicy(enabled=True)
    secrets = ()

    def require_available(self):
        pass

    def require_tool_runtime(self):
        pass


def _setup(planner_db):
    session, actor, *_ = planner_db
    AgentTask.__table__.create(session.connection())
    register(session.info["platform_registry"])
    return session, actor


def _names(task_type):
    return {tool.get_definition().name for tool in build_agent_tools(task_type, context={})}


def _stage(recorder, text="Prefers worked examples", quote="prefer worked examples"):
    recorder.stage("preferences", text, quote)


def _run_home_turn(
    monkeypatch,
    calls,
    *,
    message=MESSAGE,
    personalization=True,
    task_type="home_chat",
    inputs=None,
):
    """Run the tool task with a scripted loop that calls memory.remember like a model would."""
    handler = tasks.AgentTaskHandler(_Gateway(), None, None, None, None, None)
    monkeypatch.setattr(handler, "_store_event", lambda *args, **kwargs: None)
    results = []

    async def scripted_loop(task, tools, budget, **kwargs):
        remember = next(tool for tool in tools if tool.get_definition().name == "memory.remember")
        for call in calls:
            results.append(await remember.execute(**call))
        return SimpleNamespace(
            status="ok",
            proposal={"text": "Noted, I will use worked examples."},
            usage=None,
            events=[],
        )

    monkeypatch.setattr("mytutoros.platform.agent.loop.run_platform_agent", scripted_loop)
    monkeypatch.setattr("mytutoros.platform.agent.gateway.platform_priced", lambda usage: None)
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")
    loaded = SimpleNamespace(
        task_id=uuid4(),
        task_type=task_type,
        user_id=uuid4(),
        tenant_id=uuid4(),
        inputs={"message": message, "conversation_id": str(uuid4()), **(inputs or {})},
        prompt="",
        context={"personalization": personalization, "memory": []},
        scope=None,
    )
    output, _usage, _provenance = handler._run_tool_task(loaded, None)
    return output, results


def _call(text="Prefers worked examples", quote="prefer worked examples", category="preferences"):
    return {"category": category, "text": text, "quote": quote}


def test_recorder_accepts_a_quote_found_in_the_message_ignoring_case_and_spacing():
    recorder = MemoryRecorder(MESSAGE, enabled=True)
    _stage(recorder)
    recorder.stage("preferences", "Dislikes long reading", "  NOT   long reading ")
    assert [fact["text"] for fact in recorder.facts] == [
        "Prefers worked examples",
        "Dislikes long reading",
    ]


@pytest.mark.parametrize(
    ("enabled", "category", "text", "quote"),
    [
        (True, "preferences", "Prefers pair programming", "prefer pair programming"),
        (False, "preferences", "Prefers worked examples", "prefer worked examples"),
        (True, "recent", "Prefers worked examples", "prefer worked examples"),
        (True, "preferences", "x" * 301, "prefer worked examples"),
        (True, "preferences", "Prefers worked examples", "ab"),
        (True, "preferences", "", "prefer worked examples"),
    ],
)
def test_recorder_rejects_what_the_learner_did_not_say_or_may_not_be_saved(
    enabled, category, text, quote
):
    recorder = MemoryRecorder(MESSAGE, enabled=enabled)
    with pytest.raises(ValueError):
        recorder.stage(category, text, quote)
    assert recorder.facts == []


def test_recorder_drops_a_repeat_and_rejects_the_fourth_fact():
    message = "I like examples. I work evenings. I know Python. I use a laptop."
    recorder = MemoryRecorder(message, enabled=True)
    _stage(recorder, "Likes examples", "like examples")
    _stage(recorder, "  likes   EXAMPLES ", "like examples")
    assert len(recorder.facts) == 1
    recorder.stage("preferences", "Works evenings", "work evenings")
    recorder.stage("profile", "Knows Python", "know Python")
    assert len(recorder.facts) == MAX_REMEMBERED == 3
    with pytest.raises(ValueError):
        recorder.stage("profile", "Uses a laptop", "use a laptop")


def test_only_the_home_and_lesson_chats_get_the_remember_tool():
    for task_type in ("home_chat", "learner_chat"):
        assert "memory.remember" in _names(task_type)
        assert authorize_tool_call(task_type, "memory.remember")
    for task_type in ("recommend", "builder_chat", "assist_explain"):
        assert "memory.remember" not in _names(task_type)
        assert not authorize_tool_call(task_type, "memory.remember")


def test_the_tool_reports_why_a_fact_was_not_kept():
    recorder = MemoryRecorder(MESSAGE, enabled=True)
    tool = next(
        item
        for item in build_agent_tools("home_chat", context={}, memory_recorder=recorder)
        if item.get_definition().name == "memory.remember"
    )
    refused = asyncio.run(
        tool.execute(**_call(quote="never said this"), _actor=None, course_id=None)
    )
    kept = asyncio.run(tool.execute(**_call()))
    assert refused.success is False and "Not saved" in refused.content
    assert kept.success is True
    assert len(recorder.facts) == 1


def test_a_turn_with_a_true_quote_returns_what_it_staged(monkeypatch):
    output, results = _run_home_turn(monkeypatch, [_call()])
    assert results[0].success is True
    assert output["remembered"] == [{"category": "preferences", "text": "Prefers worked examples"}]


def test_a_turn_with_an_invented_quote_completes_without_staging(monkeypatch):
    output, results = _run_home_turn(monkeypatch, [_call(quote="I love group projects")])
    assert results[0].success is False
    assert "remembered" not in output
    assert output["text"]


def test_a_turn_with_personalization_off_stages_nothing(monkeypatch):
    output, results = _run_home_turn(monkeypatch, [_call()], personalization=False)
    assert results[0].success is False
    assert "remembered" not in output


def test_a_lesson_turn_stages_what_the_learner_typed(monkeypatch):
    output, results = _run_home_turn(monkeypatch, [_call()], task_type="learner_chat")
    assert results[0].success is True
    assert output["remembered"] == [{"category": "preferences", "text": "Prefers worked examples"}]


def test_a_lesson_turn_with_personalization_off_stages_nothing(monkeypatch):
    output, results = _run_home_turn(
        monkeypatch, [_call()], task_type="learner_chat", personalization=False
    )
    assert results[0].success is False
    assert "remembered" not in output


def test_a_server_triggered_adapt_turn_has_no_learner_words_to_quote(monkeypatch):
    output, results = _run_home_turn(
        monkeypatch,
        [_call(text="Wants help", quote="help me with this")],
        message="I need help with this question",
        task_type="learner_chat",
        inputs={"turn": "adapt"},
    )
    assert results[0].success is False
    assert "remembered" not in output


def test_a_server_triggered_opening_turn_has_no_learner_words_to_quote(monkeypatch):
    output, results = _run_home_turn(
        monkeypatch,
        [_call(text="Wants an introduction", quote="introduce this lesson")],
        message="Please introduce this lesson.",
        task_type="learner_chat",
        inputs={"turn": "start"},
    )
    assert results[0].success is False
    assert "remembered" not in output


def test_validate_output_allows_remembered_only_for_the_home_and_lesson_chats():
    item = {"category": "preferences", "text": "Prefers worked examples"}
    for task_type in ("home_chat", "learner_chat"):
        assert validate_output(task_type, {"text": "Ok", "remembered": [item]})["remembered"] == [
            item
        ]
    with pytest.raises(Exception, match="Invalid assistant output"):
        validate_output("recommend", {"text": "Ok", "remembered": [item]})
    for bad in ([item] * 4, [{**item, "extra": 1}], [{"category": "recent", "text": "x"}], "x"):
        with pytest.raises(Exception, match="Invalid assistant output"):
            validate_output("home_chat", {"text": "Ok", "remembered": bad})


def _answered_home_turn(session, actor, remembered):
    view = tasks.start_task(
        session,
        actor,
        "home_chat",
        {"message": MESSAGE, "conversation_id": str(uuid4())},
        f"home-{uuid4()}",
        _Gateway(),
    )
    row = session.get(AgentTask, UUID(view["id"]))
    row.output = {"text": "Noted.", "remembered": remembered}
    session.flush()
    return row


def test_the_write_phase_saves_what_the_learner_stated_and_a_replay_adds_nothing(planner_db):
    session, actor = _setup(planner_db)
    staged = [{"category": "preferences", "text": "Prefers worked examples"}]
    row = _answered_home_turn(session, actor, staged)

    store_remembered(session, actor, row)
    [fact] = memory.prompt_facts(session, actor)
    assert (fact["text"], fact["source"], fact["category"]) == (
        "Prefers worked examples",
        "user",
        "preferences",
    )
    stored = session.scalar(select(MemoryFact))
    assert stored.provenance["task_id"] == str(row.id)
    assert row.output["remembered"] == staged

    row.output = {"text": "Noted.", "remembered": staged}
    store_remembered(session, actor, row)
    assert session.scalar(select(func.count()).select_from(MemoryFact)) == 1


def test_the_write_phase_saves_what_a_lesson_turn_staged(planner_db):
    session, actor = _setup(planner_db)
    enrollment, lesson = planner_db[3], planner_db[4]
    view = tasks.start_task(
        session,
        actor,
        "learner_chat",
        {"message": MESSAGE, "enrollment_id": str(enrollment), "lesson_id": str(lesson)},
        "lesson-memory",
        _Gateway(),
    )
    row = session.get(AgentTask, UUID(view["id"]))
    row.output = {
        "text": "Noted.",
        "remembered": [{"category": "preferences", "text": "Prefers worked examples"}],
    }
    session.flush()

    store_remembered(session, actor, row)

    [fact] = memory.prompt_facts(session, actor)
    assert (fact["text"], fact["source"]) == ("Prefers worked examples", "user")
    assert session.scalar(select(MemoryFact)).provenance["task_id"] == str(row.id)


def test_switching_personalization_off_before_the_write_phase_saves_nothing(planner_db):
    session, actor = _setup(planner_db)
    row = _answered_home_turn(
        session, actor, [{"category": "profile", "text": "I write TypeScript daily"}]
    )
    memory.preferences(session, actor, False)
    store_remembered(session, actor, row)
    assert session.scalar(select(func.count()).select_from(MemoryFact)) == 0
    assert row.output["remembered"] == []


def test_home_context_recalls_the_facts_the_turn_mentions_and_respects_the_switch(planner_db):
    session, actor = _setup(planner_db)
    memory.create_memory(
        session,
        actor,
        {"text": "I write TypeScript", "category": "profile", "user_confirmed": True},
    )
    memory.record_noticed(
        session,
        actor,
        category="preferences",
        text="Prefers runnable examples",
        evidence=[{"kind": "attempt", "id": str(uuid4())}],
        confidence=0.7,
    )

    # Recall is per turn by design: a greeting mentions neither fact, so it recalls none of them
    # (the learner profile block, not this list, is what every turn carries).
    greeting = TaskInputs.model_validate({"message": "Hi", "conversation_id": str(uuid4())})
    assert adapters._home_context(session, actor, greeting)["memory"] == []

    # A turn that does mention them recalls both, still scoped to this actor.
    inputs = TaskInputs.model_validate(
        {"message": "Show me TypeScript runnable examples", "conversation_id": str(uuid4())}
    )
    context = adapters._home_context(session, actor, inputs)
    assert context["personalization"] is True
    assert {(item["text"], item["source"]) for item in context["memory"]} == {
        ("I write TypeScript", "user"),
        ("Prefers runnable examples", "noticed"),
    }
    assert not {"answer", "explanation"} & set(_keys(context))

    memory.preferences(session, actor, False)
    context = adapters._home_context(session, actor, inputs)
    assert context["personalization"] is False and context["memory"] == []


def test_building_the_home_context_does_not_create_a_preference_row(planner_db):
    session, actor = _setup(planner_db)
    inputs = TaskInputs.model_validate({"message": "Hi", "conversation_id": str(uuid4())})
    context = adapters._home_context(session, actor, inputs)
    assert context["personalization"] is True and context["memory"] == []
    assert session.scalar(select(func.count()).select_from(MemoryPreference)) == 0


def test_home_context_trims_memory_before_the_profile_and_stays_under_the_cap():
    facts = [
        {"text": f"{index} " + "z" * 200, "category": "preferences", "source": "user"}
        for index in range(100)
    ]
    context = {
        "profile": {"pace": "steady", "tutor_lead": "only_when_asked"},
        "goals": [],
        "enrollments": [],
        "lessons": [],
        "history": [],
        "memory": facts,
        "personalization": True,
        "message": "keep me",
    }
    trimmed = adapters._fit_home_context(context)
    assert len(json.dumps(trimmed, ensure_ascii=False)) <= adapters.HOME_CONTEXT_MAX_CHARS
    assert 0 < len(trimmed["memory"]) < len(facts)
    assert trimmed["memory"] == facts[: len(trimmed["memory"])]
    assert trimmed["profile"] == {"pace": "steady", "tutor_lead": "only_when_asked"}
    assert trimmed["message"] == "keep me"
    assert trimmed["personalization"] is True


def _keys(value):
    if isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from _keys(item)
    elif isinstance(value, list):
        for item in value:
            yield from _keys(item)


@pytest.fixture(autouse=True)
def _label_loop_engine(monkeypatch):
    """These tests script the label protocol, so they test the label loop on purpose."""
    monkeypatch.setenv("PLATFORM_AGENT_ENGINE", "loop")
