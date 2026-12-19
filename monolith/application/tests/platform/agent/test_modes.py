"""Agent modes: per-mode tools, the skill index, and self-switch inside one run."""

from __future__ import annotations

import asyncio
from uuid import uuid4

import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import modes
from mytutoros.platform.agent.tool_names import ToolNames
from mytutoros.platform.context import ActorContext
from tests.platform.agent._scripted import FINAL_TURN, ScriptedClient, tool_turn

ACTOR = ActorContext(user_id=uuid4(), tenant_id=uuid4(), session_id=uuid4())
COURSE = uuid4()
SESSION = object()
# The loop's own refusal text: every gate layer answers with exactly this line.
REFUSAL = (
    "This tool is not available for this task. Only the tools listed in the prompt can be called."
)

BUILDER_TASK = {
    "task_type": "builder_chat",
    "prompt": "add a lesson",
    "course_id": COURSE,
    "user_id": ACTOR.user_id,
    "tenant_id": ACTOR.tenant_id,
}
HOME_TASK = {
    "task_type": "home_chat",
    "prompt": "which lesson next",
    "user_id": ACTOR.user_id,
    "tenant_id": ACTOR.tenant_id,
}
LESSON_TASK = {
    "task_type": "learner_chat",
    "prompt": "explain this",
    "course_id": COURSE,
    "enrollment_id": uuid4(),
    "lesson_id": uuid4(),
    "user_id": ACTOR.user_id,
    "tenant_id": ACTOR.tenant_id,
}


class RecordingTool:
    def __init__(self, name):
        self.name = name
        self.calls = []

    def get_definition(self):
        from mytutoros.core.tool_protocol import ToolDefinition

        return ToolDefinition(name=self.name, description="test tool", parameters=[])

    async def execute(self, **kwargs):
        from mytutoros.core.tool_protocol import ToolResult

        self.calls.append(kwargs)
        return ToolResult(content="ok")


def _stub(monkeypatch):
    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", lambda *args: ACTOR)
    monkeypatch.setattr(agent_loop, "authorize_course", lambda *args, **kwargs: None)
    monkeypatch.setattr(agent_loop, "authorize_learning", lambda *args, **kwargs: None)


def _run(task, tools, client, *, emit=None, monkeypatch=None):
    return asyncio.run(
        agent_loop.run_platform_agent(
            task,
            tools,
            agent_loop.Budget(),
            session=SESSION,
            client=client,
            emit=emit,
        )
    )


def _offered(client, turn=0):
    """The internal tool names offered to the model, mapped back from the provider-safe ones."""
    names = ToolNames(sorted(set().union(*(modes.tools_for_mode(mode) for mode in modes.MODES))))
    return {
        names.internal(schema["function"]["name"])
        for schema in client.requests[turn].get("tools") or []
    }


def _system_prompt(client, turn=0):
    return client.messages[turn][0]["content"]


# --- the registry itself -----------------------------------------------------------------


def test_each_task_type_starts_in_its_mode():
    assert modes.mode_for_task_type("home_chat") == modes.CHAT
    assert modes.mode_for_task_type("recommend") == modes.CHAT
    assert modes.mode_for_task_type("builder_chat") == modes.BUILD
    assert modes.mode_for_task_type("assist_quiz") == modes.BUILD
    assert modes.mode_for_task_type("learner_chat") == modes.TEACH
    assert modes.mode_for_task_type("something_new") == modes.CHAT


def test_chat_and_teach_cannot_write_and_build_can():
    write_tools = {
        "propose.add_module",
        "propose.add_lesson",
        "propose.add_block",
        "propose.update_block",
        "propose.move",
        "propose.remove",
        "quiz.generate",
    }
    for mode in (modes.CHAT, modes.TEACH):
        assert not write_tools & modes.tools_for_mode(mode)
    assert write_tools <= modes.tools_for_mode(modes.BUILD)
    for mode in modes.MODES:
        assert modes.MODE_TOOL_NAMES <= modes.tools_for_mode(mode)


def test_switches_follow_the_declared_targets():
    assert modes.can_switch(modes.CHAT, modes.BUILD)
    assert modes.can_switch(modes.BUILD, modes.CHAT)
    assert modes.can_switch(modes.TEACH, modes.CHAT)
    assert not modes.can_switch(modes.CHAT, modes.CHAT)
    assert not modes.can_switch(modes.CHAT, "admin")


def test_a_skill_is_readable_only_inside_its_own_mode():
    assert modes.read_skill(modes.TEACH, "hint-ladder")
    assert modes.read_skill(modes.TEACH, "quiz-quality") is None
    assert modes.read_skill(modes.CHAT, "quiz-quality") is None
    assert modes.read_skill(modes.BUILD, "quiz-quality")


def test_the_mode_block_stays_within_its_prompt_budget():
    for mode in modes.MODES:
        prompt = modes.prompt_for(mode, "base")
        assert len(prompt) - len("base") <= modes.MODE_PROMPT_LIMIT_CHARS
        # The index is one line per card and nothing else.
        index = modes.skill_index(mode).splitlines()
        assert len(index) == len(modes.skill_cards(mode))
        assert all(len(line) < 90 for line in index)


def test_the_mode_gate_bounds_the_task_allowlist():
    # A builder task in chat mode may not call the write tools it would have in build mode.
    assert agent_loop.authorize_tool_call("builder_chat", "propose.add_block", modes.BUILD)
    assert not agent_loop.authorize_tool_call("builder_chat", "propose.add_block", modes.CHAT)
    # Mode tools do not exist for callers that run without a mode.
    assert agent_loop.authorize_tool_call("builder_chat", "mode.switch") is False
    assert agent_loop.authorize_tool_call("builder_chat", "mode.switch", modes.BUILD)


def test_each_mode_has_its_own_job_in_its_tool_set():
    chat_only = {"progress.read", "plan.today"}
    teach_only = {"quiz.check", "practice.next", "progress.mark"}
    assert chat_only <= modes.tools_for_mode(modes.CHAT)
    assert not chat_only & modes.tools_for_mode(modes.TEACH)
    assert teach_only <= modes.tools_for_mode(modes.TEACH)
    assert not teach_only & modes.tools_for_mode(modes.CHAT)
    # Build keeps its proposal tools and gains nothing from either learner job.
    assert not (chat_only | teach_only) & modes.tools_for_mode(modes.BUILD)


def test_every_mode_carries_at_least_four_skill_cards_with_a_body():
    for mode in modes.MODES:
        cards = modes.skill_cards(mode)
        assert len(cards) >= 4
        assert len({card.name for card in cards}) == len(cards)
        for card in cards:
            assert card.summary.strip() and card.body.strip()
            assert modes.read_skill(mode, card.name) == card.body


def _tool_text(client):
    return [
        str(message.get("content", ""))
        for turn in client.messages
        for message in turn
        if message.get("role") == "tool"
    ]


def test_a_tool_outside_the_active_mode_is_refused_with_the_existing_text(monkeypatch):
    _stub(monkeypatch)
    propose = RecordingTool("propose.add_block")
    client = ScriptedClient(
        [
            tool_turn("mode.switch", {"mode": "chat"}, "c1"),
            tool_turn("propose.add_block", {"lesson_id": "l1"}, "c2"),
            FINAL_TURN,
        ]
    )

    _run(BUILDER_TASK, [RecordingTool("outline.read"), propose], client)

    # The write tool is still on the task allowlist, so only the mode gate stops it.
    assert agent_loop.authorize_tool_call("builder_chat", "propose.add_block", modes.CHAT) is False
    assert propose.calls == []
    assert REFUSAL in _tool_text(client)


def test_a_chat_tool_is_refused_in_a_teach_run(monkeypatch):
    _stub(monkeypatch)
    reader = RecordingTool("progress.read")
    client = ScriptedClient([tool_turn("progress.read", {}, "c1"), FINAL_TURN])

    _run(LESSON_TASK, [RecordingTool("lesson.read"), reader], client)

    assert reader.calls == []
    assert REFUSAL in _tool_text(client)


# --- a run -------------------------------------------------------------------------------


def test_a_builder_run_starts_with_build_tools_and_guidance(monkeypatch):
    _stub(monkeypatch)
    tools = [RecordingTool("outline.read"), RecordingTool("propose.add_block")]
    client = ScriptedClient([FINAL_TURN])

    _run(BUILDER_TASK, tools, client)

    offered = _offered(client)
    assert {"outline.read", "propose.add_block", "skill.read", "mode.switch"} <= offered
    assert "build mode" in _system_prompt(client)
    assert "quiz-quality" in _system_prompt(client)


def test_a_switch_keeps_the_request_prefix_byte_identical_and_emits_one_event(monkeypatch):
    _stub(monkeypatch)
    tools = [RecordingTool("outline.read"), RecordingTool("propose.add_block")]
    events = []
    client = ScriptedClient([tool_turn("mode.switch", {"mode": "chat"}, "c1"), FINAL_TURN])

    _run(BUILDER_TASK, tools, client, emit=lambda kind, payload: events.append((kind, payload)))

    # The schema list and the system message are the cacheable prefix: a switch must not move
    # either, or every following call re-bills the whole prompt.
    first, second = client.requests[0], client.requests[1]
    assert first["tools"] == second["tools"]
    assert first["messages"][0] == second["messages"][0]
    assert "build mode" in _system_prompt(client, 1), "the start mode's prompt is the one kept"
    # The union list the run may ever use is offered once: the write tool stays listed after the
    # switch to chat, and the gate refuses it at dispatch instead.
    offered = _offered(client, 1)
    assert {"outline.read", "propose.add_block", "skill.read", "mode.switch"} <= offered
    # What the model learns from the switch is the new mode's job, in the tool result itself.
    tool_text = [
        str(message.get("content", ""))
        for message in client.messages[1]
        if message.get("role") == "tool"
    ]
    assert any(
        "Switched to chat mode" in text and "cannot change a course" in text for text in tool_text
    )
    changes = [payload for kind, payload in events if kind == "status"]
    assert [payload["code"] for payload in changes] == ["mode_changed"]
    changed = changes[0]
    assert changed["from"] == modes.BUILD and changed["to"] == modes.CHAT
    assert changed["text"] == "Switched to chat mode"


def test_a_write_tool_is_refused_after_a_switch_out_of_build(monkeypatch):
    _stub(monkeypatch)
    propose = RecordingTool("propose.add_block")
    client = ScriptedClient(
        [
            tool_turn("mode.switch", {"mode": "chat"}, "c1"),
            tool_turn("propose.add_block", {"lesson_id": "l1"}, "c2"),
            FINAL_TURN,
        ]
    )

    _run(BUILDER_TASK, [RecordingTool("outline.read"), propose], client)

    # Still offered, because the schema list never changes; never run, because the gate reads
    # the live mode on every call.
    assert "propose_add_block" in {s["function"]["name"] for s in client.requests[1]["tools"]}
    assert propose.calls == []
    assert REFUSAL in _tool_text(client)


def test_a_switch_outside_the_targets_is_refused_and_changes_nothing(monkeypatch):
    _stub(monkeypatch)
    client = ScriptedClient([tool_turn("mode.switch", {"mode": "teach"}, "c1"), FINAL_TURN])
    tools = [RecordingTool("outline.read")]

    _run(HOME_TASK, tools, client)

    # Home/chat may declare teach as a target, but a teach run needs an enrolment and a lesson;
    # the tool says so and the second request still carries chat mode.
    assert _offered(client, 0) == _offered(client, 1)
    assert "chat mode" in _system_prompt(client, 1)
    assert any("needs an enrolment" in str(m.get("content", "")) for m in client.messages[1])


def _as(monkeypatch, *roles):
    actor = ActorContext(
        user_id=ACTOR.user_id,
        tenant_id=ACTOR.tenant_id,
        session_id=ACTOR.session_id,
        roles=frozenset(roles),
    )
    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", lambda *args: actor)


def test_a_chat_without_a_course_can_switch_to_build_and_the_gate_offers_the_create_tool(
    monkeypatch,
):
    _stub(monkeypatch)
    _as(monkeypatch, "creator")
    client = ScriptedClient([tool_turn("mode.switch", {"mode": "build"}, "c1"), FINAL_TURN])

    tools = [
        RecordingTool("outline.read"),
        RecordingTool("propose.create_course"),
        RecordingTool("propose.add_lesson"),
    ]
    _run(HOME_TASK, tools, client)

    assert "You are in chat mode" in _system_prompt(client, 0)
    # The system message is not rewritten, so it still carries the start mode; the switch result
    # is what tells the model it now builds, and which of the offered tools the gate will accept.
    assert _system_prompt(client, 0) == _system_prompt(client, 1)
    tool_text = [
        str(message.get("content", ""))
        for message in client.messages[1]
        if message.get("role") == "tool"
    ]
    assert any(
        "Switched to build mode" in text and "Stage every change as a proposal" in text
        for text in tool_text
    )
    # The union of what the task type may reach is offered from the first call on: the create
    # tool, never the course-bound one this run has no course for.
    assert {name for name in _offered(client, 0) if name.startswith("propose.")} == {
        "propose.create_course"
    }
    assert _offered(client, 0) == _offered(client, 1)
    assert not any("needs a course" in str(m.get("content", "")) for m in client.messages[1])


def test_a_chat_without_a_course_is_refused_plainly_when_the_person_cannot_create(monkeypatch):
    _stub(monkeypatch)
    _as(monkeypatch, "learner")
    client = ScriptedClient([tool_turn("mode.switch", {"mode": "build"}, "c1"), FINAL_TURN])

    _run(HOME_TASK, [RecordingTool("outline.read")], client)

    assert "You are in chat mode" in _system_prompt(client, 1)
    assert any(
        "permission to create courses" in str(m.get("content", "")) for m in client.messages[1]
    )


def test_build_mode_still_needs_a_course_where_no_task_can_create_one(monkeypatch):
    _stub(monkeypatch)
    _as(monkeypatch, "creator")
    client = ScriptedClient([tool_turn("mode.switch", {"mode": "build"}, "c1"), FINAL_TURN])

    _run(LESSON_TASK, [RecordingTool("outline.read")], client)

    assert any("needs a course" in str(m.get("content", "")) for m in client.messages[1])


def test_read_skill_returns_the_card_body_and_refuses_another_modes_card(monkeypatch):
    _stub(monkeypatch)
    client = ScriptedClient(
        [
            tool_turn("skill.read", {"name": "study-plan"}, "c1"),
            tool_turn("skill.read", {"name": "quiz-quality"}, "c2"),
            FINAL_TURN,
        ]
    )

    _run(HOME_TASK, [RecordingTool("outline.read")], client)

    tool_text = [
        str(message.get("content", ""))
        for turn in client.messages
        for message in turn
        if message.get("role") == "tool"
    ]
    assert any("at most three lessons" in text for text in tool_text)
    assert any("No skill named 'quiz-quality'" in text for text in tool_text)


def test_a_lesson_run_starts_in_teach_with_no_write_tools(monkeypatch):
    _stub(monkeypatch)
    client = ScriptedClient([FINAL_TURN])

    _run(LESSON_TASK, [RecordingTool("lesson.read"), RecordingTool("memory.remember")], client)

    offered = _offered(client)
    assert {"lesson.read", "memory.remember", "skill.read", "mode.switch"} <= offered
    assert "propose.add_block" not in offered
    assert "teach mode" in _system_prompt(client)


@pytest.mark.parametrize("mode", list(modes.MODES))
def test_every_mode_offers_its_own_skill_index(monkeypatch, mode):
    _stub(monkeypatch)
    task = {"learner_chat": LESSON_TASK, "builder_chat": BUILDER_TASK, "home_chat": HOME_TASK}[
        {"chat": "home_chat", "build": "builder_chat", "teach": "learner_chat"}[mode]
    ]
    client = ScriptedClient([FINAL_TURN])

    _run(task, [], client)

    prompt = _system_prompt(client)
    for card in modes.skill_cards(mode):
        assert card.name in prompt and card.summary in prompt
