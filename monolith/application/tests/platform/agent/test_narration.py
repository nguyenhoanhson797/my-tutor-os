"""Live narration: the events a run streams to the chat timeline.

The scripted client stands in for the provider, so these run the real loop and the real
host; only the model is fake. Redaction is asserted on every event the run produced.
"""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from uuid import uuid4

from mytutoros.core.tool_protocol import ToolDefinition, ToolResult
from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import narration
from mytutoros.platform.agent.events import EVENT_TYPES
from mytutoros.platform.context import ActorContext
from tests.platform.agent._scripted import ScriptedClient, text, tool_turn

ACTOR = ActorContext(user_id=uuid4(), tenant_id=uuid4(), session_id=uuid4())
LESSON_ID = str(uuid4())
ANSWER_KEY = "ANSWER-KEY-do-not-leak-42"
LESSON_TASK = {
    "task_type": "learner_chat",
    "prompt": "explain this",
    "course_id": uuid4(),
    "user_id": ACTOR.user_id,
    "tenant_id": ACTOR.tenant_id,
}
CONTEXT = {"lesson": {"id": LESSON_ID, "title": "Variables"}}


class FixedTool:
    """A tool whose raw output carries an answer key the timeline must never show."""

    def __init__(self, name, content):
        self.name = name
        self._content = content

    def get_definition(self):
        return ToolDefinition(name=self.name, description="test tool", parameters=[])

    async def execute(self, **kwargs):
        return ToolResult(content=self._content)


def _stub(monkeypatch):
    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", lambda *args: ACTOR)
    monkeypatch.setattr(agent_loop, "authorize_course", lambda *args, **kwargs: None)
    monkeypatch.setattr(agent_loop, "authorize_learning", lambda *args, **kwargs: None)


def _reasoning(content):
    delta = SimpleNamespace(content=None, tool_calls=None, reasoning_content=content)
    return SimpleNamespace(choices=[SimpleNamespace(delta=delta)])


def _run(client, tools, events, task=LESSON_TASK, context=CONTEXT):
    return asyncio.run(
        agent_loop.run_platform_agent(
            task,
            tools,
            agent_loop.Budget(),
            session=object(),
            client=client,
            context=context,
            emit=lambda kind, payload: events.append((kind, payload)),
        )
    )


def _collapse(events):
    kinds = []
    for kind, _ in events:
        if not kinds or kinds[-1] != kind:
            kinds.append(kind)
    return kinds


def _scripted_turn(monkeypatch):
    _stub(monkeypatch)
    skill = tool_turn("skill.read", {"name": "hint-ladder"}, "call_skill")
    read = tool_turn("lesson.read", {"lesson_id": LESSON_ID}, "call_read")
    client = ScriptedClient(
        [
            [_reasoning("The learner is stuck; "), _reasoning("load the hint skill."), *skill],
            read,
            [text("``FINISH``\n"), text("Try the "), text("first step "), text("again.")],
        ]
    )
    tools = [FixedTool("lesson.read", '{"blocks": [{"answer": "%s"}]}' % ANSWER_KEY)]
    return client, tools, []


def test_a_turn_streams_thinking_tools_a_skill_read_and_the_answer(monkeypatch):
    client, tools, events = _scripted_turn(monkeypatch)

    outcome = _run(client, tools, events)

    assert outcome.status == "ok"
    assert _collapse(events) == [
        "thinking",
        "tool_call",
        "tool_result",
        "tool_call",
        "tool_result",
        "content_delta",
    ]
    assert {kind for kind, _ in events} <= set(EVENT_TYPES)
    assert "".join(p["text"] for k, p in events if k == "thinking") == (
        "The learner is stuck; load the hint skill."
    )

    calls = [p for k, p in events if k == "tool_call"]
    results = [p for k, p in events if k == "tool_result"]
    assert [c["name"] for c in calls] == ["skill.read", "lesson.read"]
    assert calls[0] == {
        "call_id": "call_skill",
        "name": "skill.read",
        "label": "Reading skill 'hint-ladder'",
        "kind": "skill",
        "args": "hint-ladder",
    }
    # The learner sees the lesson's title, never its id.
    assert calls[1]["label"] == "Reading lesson 'Variables'"
    assert calls[1]["kind"] == "read"
    assert LESSON_ID not in json.dumps(calls)
    assert [(r["call_id"], r["ok"]) for r in results] == [("call_skill", True), ("call_read", True)]
    assert results[0]["summary"] == "Skill loaded"
    assert results[1]["summary"] == "Lesson read"
    assert all(isinstance(r["duration_ms"], int) and r["duration_ms"] >= 0 for r in results)

    # The answer arrives in order, and the outcome still carries the whole text.
    assert "".join(p["text"] for k, p in events if k == "content_delta") == (
        "Try the first step again."
    )
    assert outcome.proposal == {"text": "Try the first step again."}
    last_tool = max(i for i, (k, _) in enumerate(events) if k == "tool_result")
    first_delta = min(i for i, (k, _) in enumerate(events) if k == "content_delta")
    assert last_tool < first_delta


def test_no_event_carries_raw_tool_output_or_an_answer_key(monkeypatch):
    client, tools, events = _scripted_turn(monkeypatch)

    _run(client, tools, events)

    assert ANSWER_KEY not in json.dumps(events)
    for kind, payload in events:
        if kind == "tool_result":
            assert set(payload) == {"call_id", "name", "ok", "summary", "duration_ms"}
            assert len(payload["summary"]) <= 240
        if kind == "tool_call":
            assert set(payload) == {"call_id", "name", "label", "kind", "args"}
            assert len(payload["args"]) <= 200


def test_a_model_with_no_reasoning_produces_no_thinking_event(monkeypatch):
    _stub(monkeypatch)
    events = []

    _run(ScriptedClient([[text("``FINISH``\n"), text("Hi.")]]), [], events)

    assert [k for k, _ in events] == ["content_delta"]


def test_an_inline_think_block_streams_as_thinking_without_its_tags(monkeypatch):
    _stub(monkeypatch)
    events = []
    chunks = [text("<think>weigh the options</think>"), text("``FINISH``\nDone.")]

    _run(ScriptedClient([chunks]), [], events)

    thinking = "".join(p["text"] for k, p in events if k == "thinking")
    assert "weigh the options" in thinking
    assert "think>" not in thinking
    assert "".join(p["text"] for k, p in events if k == "content_delta") == "Done."


def test_a_call_the_task_may_not_make_is_shown_as_failed(monkeypatch):
    _stub(monkeypatch)
    events = []
    client = ScriptedClient(
        [tool_turn("propose.remove", {"id": "x"}, "call_bad"), [text("``FINISH``\nOk.")]]
    )

    _run(client, [FixedTool("propose.remove", "removed")], events)

    result = next(p for k, p in events if k == "tool_result")
    assert result["call_id"] == "call_bad"
    assert result["ok"] is False
    assert result["summary"] == "Not available here"


def test_a_mode_switch_is_a_status_event_and_a_mode_row(monkeypatch):
    _stub(monkeypatch)
    events = []
    client = ScriptedClient(
        [
            tool_turn("mode.switch", {"mode": "chat", "reason": "off topic"}, "c1"),
            [text("``FINISH``\nOk.")],
        ]
    )

    _run(client, [], events)

    status = next(p for k, p in events if k == "status")
    assert status["code"] == "mode_changed"
    assert status["text"] == "Switched to chat mode"
    call = next(p for k, p in events if k == "tool_call")
    assert (call["kind"], call["label"]) == ("mode", "Switching to chat mode")


# --- units ---------------------------------------------------------------------------------


def test_describe_call_never_shows_an_id_or_a_secret():
    described = narration.describe_call(
        "propose.update_block",
        {"block_id": str(uuid4()), "type": "text", "api_key": "sk-abcdefghijklmnop12345"},
        None,
    )
    assert described["kind"] == "propose"
    assert "block_id" not in described["args"]
    assert "sk-abcdefghijklmnop12345" not in json.dumps(described)
    searched = narration.describe_call(
        "lesson.search", {"query": "mail me at a@b.co sk-abcdefghijklmnop12345"}, None
    )
    assert "a@b.co" not in searched["args"]
    assert "sk-abcdefghijklmnop12345" not in searched["args"]


def test_a_search_summary_is_a_count_never_the_passages():
    body = json.dumps({"matches": [{"snippet": ANSWER_KEY}, {"snippet": ANSWER_KEY}]})
    assert narration.summarize_result("lesson.search", True, body) == "2 passages found"
    assert narration.summarize_result("lesson.search", True, "not json") == "No passages found"
    assert narration.summarize_result("lesson.read", False, ANSWER_KEY) == "Could not complete"


def test_text_is_batched_and_flushed_before_the_next_event():
    now = [0.0]
    sent = []
    narrator = narration.Narrator(lambda k, p: sent.append((k, p)), clock=lambda: now[0])
    for piece in ("a", "b", "c"):
        narrator.text("content_delta", piece)
        now[0] += 0.01
    # The first piece went out at once; the rest wait for the interval.
    assert sent == [("content_delta", {"text": "a"})]
    narrator.status("x", "y")
    assert [k for k, _ in sent] == ["content_delta", "content_delta", "status"]
    assert sent[1][1]["text"] == "bc"
    now[0] += 1
    narrator.text("thinking", "t")
    narrator.text("content_delta", "z")
    narrator.flush()
    assert [k for k, _ in sent[-2:]] == ["thinking", "content_delta"]


def test_thinking_is_capped_per_run():
    sent = []
    narrator = narration.Narrator(lambda k, p: sent.append(p["text"]))
    narrator.THINKING_CAP = 10
    narrator.text("thinking", "x" * 25)
    narrator.flush()
    assert "".join(sent) == "x" * 10


def test_the_delta_guard_catches_a_secret_split_across_chunks():
    guard = narration.DeltaGuard(("sk-split-secret-0123",))
    assert guard.allows("content_delta", {"text": "the key is sk-split"})
    assert not guard.allows("content_delta", {"text": "-secret-0123 ok"})
    # Once tripped the stream stays closed; other types are unaffected.
    assert not guard.allows("content_delta", {"text": "anything"})
    assert guard.allows("thinking", {"text": "fine"})
    assert guard.allows("tool_call", {"text": "sk-split-secret-0123"})
