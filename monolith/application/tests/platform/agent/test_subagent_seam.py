"""The deepagents seam a user-defined SubAgent relies on, pinned with a plain fake model.

The memo and the runtime slice assume four things about deepagents 0.7.x. These tests pin them
without a provider, a database, a key or the runner: a spec may carry its own
:class:`BaseChatModel`, a compiled child never gets the ``task`` tool, a call to a tool outside the
child's list comes back as a refusal result instead of running, and a child's model calls are
attributable because the child has its own model instance.

What is *not* here, because the code does not exist yet (slice C): wiring a binding's model into
``build_subagents``, a scoped ``skill.read`` per sub-agent, and a child ``UsageTracker``. Those
tests belong to that slice; this module is the seam those changes sit on.
"""

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.tools import tool
import pytest

pytestmark = pytest.mark.requires_package("deepagents")

from deepagents._models import resolve_model  # noqa: E402
from deepagents.middleware.subagents import create_sub_agent  # noqa: E402

from mytutoros.core.tool_protocol import ToolDefinition, ToolResult  # noqa: E402
from mytutoros.platform.agent.deepagents_runner import build_subagents  # noqa: E402
from mytutoros.platform.agent.tool_names import ToolNames  # noqa: E402


class RecordingModel(BaseChatModel):
    """A BaseChatModel that replays text and records what it was asked to do."""

    replies: list
    bound: list = []
    seen: list = []

    @property
    def _llm_type(self):
        return "recording"

    def bind_tools(self, tools, **kwargs):
        self.bound.append([getattr(item, "name", None) or item.get("name") for item in tools])
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        self.seen.append(list(messages))
        text = self.replies.pop(0) if self.replies else "done"
        message = text if isinstance(text, AIMessage) else AIMessage(content=text)
        return ChatResult(generations=[ChatGeneration(message=message)])


def call(name, arguments, call_id="call_1"):
    return {"name": name, "args": arguments, "id": call_id}


@tool
def lesson_read(lesson_id: str) -> str:
    """Read one lesson by id."""
    return f"lesson {lesson_id}"


def user_spec(model, tools=None, name="fact-check"):
    """A spec in the shape a user's AGENT.md will compile to, with its own model."""
    return {
        "name": name,
        "description": "Checks numeric claims against the lesson text.",
        "system_prompt": f"You are {name}. Read the lesson, then check the claim.",
        "model": model,
        "tools": [lesson_read] if tools is None else tools,
    }


def test_a_spec_runs_on_its_own_model_with_its_own_prompt():
    model = RecordingModel(replies=["The claim is unsupported by lesson L1."])

    outcome = create_sub_agent(user_spec(model)).invoke(
        {"messages": [{"role": "user", "content": "Check the claim."}]}
    )

    assert outcome["messages"][-1].content == "The claim is unsupported by lesson L1."
    assert model.seen, "the child never called the model it was given"
    first = model.seen[0]
    assert first[0].type == "system"
    assert "You are fact-check." in first[0].content


def test_a_child_is_bound_only_its_own_tools_and_never_task():
    model = RecordingModel(replies=["done"])
    agent = create_sub_agent(user_spec(model))

    agent.invoke({"messages": [{"role": "user", "content": "Check."}]})

    bound = set().union(*model.bound)
    assert bound == {"lesson_read"}
    assert "task" not in bound
    # The child has no task tool to call, so no second sub-agent can be started from it.
    assert "task" not in agent.get_graph().nodes


def test_a_call_outside_the_childs_list_is_refused_and_never_runs():
    model = RecordingModel(
        replies=[
            AIMessage(content="", tool_calls=[call("memory_remember", {"text": "keep this"})]),
            "I cannot do that.",
        ]
    )

    outcome = create_sub_agent(user_spec(model)).invoke(
        {"messages": [{"role": "user", "content": "Remember this."}]}
    )

    results = [message for message in outcome["messages"] if message.type == "tool"]
    assert results, "the refusal must come back to the model as a tool result"
    assert "not a valid tool" in results[-1].content
    assert "lesson_read" in results[-1].content
    assert outcome["messages"][-1].content == "I cannot do that."


def test_a_bound_tool_runs_and_its_result_returns_to_the_child():
    model = RecordingModel(
        replies=[
            AIMessage(content="", tool_calls=[call("lesson_read", {"lesson_id": "L1"})]),
            "Checked L1.",
        ]
    )

    outcome = create_sub_agent(user_spec(model)).invoke(
        {"messages": [{"role": "user", "content": "Check L1."}]}
    )

    results = [message for message in outcome["messages"] if message.type == "tool"]
    assert results and results[-1].content == "lesson L1"
    assert outcome["messages"][-1].content == "Checked L1."


def test_resolve_model_returns_a_chat_model_unchanged():
    model = RecordingModel(replies=[])

    assert resolve_model(model) is model


class _RegistryTool:
    """A registry tool with just enough surface for the spec builder."""

    def __init__(self, name):
        self.name = name

    def get_definition(self):
        return ToolDefinition(name=self.name, description="test tool.")

    async def execute(self, **kwargs):
        return ToolResult(content="ok")


def test_the_built_in_researcher_spec_runs_on_its_own_model():
    safe = {"outline.read", "lesson.read", "lesson.search"}
    names = ToolNames(safe)
    tools = [_RegistryTool(name) for name in sorted(safe)]
    specs = build_subagents(
        tools,
        authorized=set(safe),
        names=names,
        host=object(),
        calls=[],
    )
    spec = next(item for item in specs if item["name"] == "researcher")
    model = RecordingModel(replies=["L1 says X."])

    outcome = create_sub_agent({**spec, "model": model}).invoke(
        {"messages": [{"role": "user", "content": "What does L1 say?"}]}
    )

    assert outcome["messages"][-1].content == "L1 says X."
    assert "You are a course researcher." in model.seen[0][0].content
    bound = set().union(*model.bound)
    assert bound == {"lesson_read", "lesson_search", "outline_read"}
    assert "task" not in bound
