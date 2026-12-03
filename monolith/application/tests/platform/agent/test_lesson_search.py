"""lesson.search: retrieval inside the one lesson a teach turn may read."""

from __future__ import annotations

import asyncio

import pytest

from mytutoros.platform.agent import loop as agent_loop
from mytutoros.platform.agent import modes
from mytutoros.platform.agent.tools.builder import LessonSearchTool

LESSON = {
    "id": "lesson-1",
    "title": "Photosynthesis",
    "blocks": [
        {
            "id": "block-1",
            "type": "prose",
            "text": "Photosynthesis turns light energy into sugar inside the chloroplast.",
            "answer": "the answer must never be searchable",
        },
        {
            "id": "block-2",
            "type": "quiz.single_choice",
            "text": "Which gas leaves the leaf during photosynthesis?",
            "answer": "oxygen",
            "explanation": "Oxygen is released when water is split.",
        },
        {
            "id": "block-3",
            "type": "prose",
            "text": "Water is split, and oxygen leaves through the stoma.",
        },
    ],
}
CONTEXT = {"lesson": LESSON}


def _search(query, **kwargs):
    tool = LessonSearchTool(CONTEXT)
    return asyncio.run(tool.execute(query=query, **kwargs))


def test_a_match_returns_the_block_id_and_a_snippet():
    result = _search("light energy")
    assert result.success is not False
    payload = result.content
    assert "block-1" in payload
    assert "Photosynthesis turns light energy" in payload
    assert "lesson-1" in payload


def test_an_answer_key_is_never_searchable_or_returned():
    # The quiz block's answer and explanation are excluded from both the index and the snippet.
    result = _search("oxygen")
    assert "block-3" in result.content
    assert "Oxygen is released when water is split" not in result.content
    quiz = _search("during photosynthesis")
    assert "block-2" in quiz.content
    assert "oxygen" not in quiz.content.lower()
    assert "plausible-distractor" in _search("plausible-distractor").content  # no match, no answer
    assert "the answer must never be searchable" not in _search("plausible-distractor").content


def test_no_match_says_so_instead_of_guessing():
    result = _search("mitochondrial membrane")
    assert "No block in this lesson" in result.content
    assert "not in the lesson" in result.content


def test_an_empty_query_is_refused():
    result = _search("   ")
    assert result.success is False
    assert "query is required" in result.content


def test_the_limit_is_bounded():
    result = _search("photosynthesis", limit=99)
    matches = result.content.count("block_id")
    assert 1 <= matches <= LessonSearchTool.MAX_MATCHES


def test_without_a_lesson_the_tool_refuses():
    tool = LessonSearchTool({})
    result = asyncio.run(tool.execute(query="photosynthesis"))
    assert result.success is False
    assert "No lesson is available" in result.content


def test_teach_mode_carries_the_tool_and_the_other_modes_do_not():
    assert "lesson.search" in modes.tools_for_mode(modes.TEACH)
    assert "lesson.search" not in modes.tools_for_mode(modes.CHAT)
    assert "lesson.search" not in modes.tools_for_mode(modes.BUILD)
    # The mode gate sits inside the task-type allowlist, and only learner_chat has it.
    assert agent_loop.authorize_tool_call("learner_chat", "lesson.search", modes.TEACH)
    assert not agent_loop.authorize_tool_call("learner_chat", "lesson.search", modes.CHAT)
    assert not agent_loop.authorize_tool_call("builder_chat", "lesson.search", modes.BUILD)


def test_the_teach_guideline_tells_the_model_to_search():
    prompt = modes.prompt_for(modes.TEACH, "base")
    assert "lesson.search" in prompt
    assert "lesson.search" not in modes.prompt_for(modes.CHAT, "base")
    # The three reads and the practice step are named with their trigger, not just offered: the
    # live cases teach-practice-next-01, tool-teach-lesson-read-01 and tool-teach-search-01
    # fail when the guideline only lists the tool.
    assert "call lesson.read" in prompt
    assert "call practice.next" in prompt


def test_the_search_cannot_be_pointed_at_another_lesson(monkeypatch):
    # The schema offers no lesson_id, but a text-protocol call can put one in the arguments.
    # It is ignored: the tool searches only the lesson of this turn, even when the outline in the
    # same context carries another lesson's blocks.
    other = {
        "id": "lesson-2",
        "title": "Respiration",
        "blocks": [
            {
                "id": "other-1",
                "type": "prose",
                "text": "Respiration releases energy and carbon dioxide.",
            }
        ],
    }
    context = {
        "lesson": LESSON,
        "course": {"id": "c1", "modules": [{"id": "m1", "lessons": [LESSON, other]}]},
    }
    tool = LessonSearchTool(context)
    result = asyncio.run(tool.execute(query="carbon dioxide", lesson_id="lesson-2", course_id="c1"))
    assert "other-1" not in result.content
    assert "Respiration releases energy" not in result.content
    assert "No block in this lesson" in result.content


def test_a_lesson_without_blocks_is_refused_rather_than_searched():
    tool = LessonSearchTool({"lesson": {"id": "empty", "blocks": []}})
    result = asyncio.run(tool.execute(query="anything"))
    assert result.success is False
    assert "No lesson is available" in result.content


@pytest.mark.parametrize("mode", [modes.CHAT, modes.BUILD, modes.TEACH])
def test_the_mode_prompt_still_fits_its_budget(mode):
    assert len(modes.prompt_for(mode, "base")) - len("base") <= modes.MODE_PROMPT_LIMIT_CHARS


def test_a_teach_run_offers_the_tool_and_returns_a_cited_snippet(monkeypatch):
    from uuid import uuid4

    from mytutoros.platform.context import ActorContext
    from tests.platform.agent._scripted import FINAL_TURN, ScriptedClient, tool_turn

    actor = ActorContext(user_id=uuid4(), tenant_id=uuid4(), session_id=uuid4())
    monkeypatch.setattr("mytutoros.platform.identity.service.actor_for_user", lambda *args: actor)
    monkeypatch.setattr(agent_loop, "authorize_course", lambda *args, **kwargs: None)
    monkeypatch.setattr(agent_loop, "authorize_learning", lambda *args, **kwargs: None)
    task = {
        "task_type": "learner_chat",
        "prompt": "where does oxygen leave?",
        "course_id": uuid4(),
        "enrollment_id": uuid4(),
        "lesson_id": uuid4(),
        "user_id": actor.user_id,
        "tenant_id": actor.tenant_id,
    }
    client = ScriptedClient(
        [tool_turn("lesson.search", {"query": "oxygen leaves"}, "c1"), FINAL_TURN]
    )
    from mytutoros.platform.agent.tools import build_agent_tools

    outcome = asyncio.run(
        agent_loop.run_platform_agent(
            task,
            build_agent_tools("learner_chat", context=CONTEXT),
            agent_loop.Budget(),
            session=object(),
            client=client,
            context=CONTEXT,
        )
    )
    assert outcome.status == "ok"
    offered = {schema["function"]["name"] for schema in client.requests[0].get("tools") or []}
    # Provider-safe names on the wire: the dot becomes an underscore.
    assert "lesson_search" in offered
    tool_text = [
        str(message.get("content", ""))
        for turn in client.messages
        for message in turn
        if message.get("role") == "tool"
    ]
    assert any("block-3" in text for text in tool_text)
