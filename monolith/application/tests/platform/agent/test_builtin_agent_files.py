"""The built-in AGENT.md files compile to exactly the specs the hard-coded dict produced.

The fixture was captured from the code before the move: name, description, prompt, requested
tools, modes, budget, and the effective tool names per task type. Any drift in the files or in
the authorization intersection fails here.
"""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from mytutoros.core.tool_protocol import ToolDefinition, ToolResult
from mytutoros.platform.agent import deepagents_runner
from mytutoros.platform.agent.agent_files import AgentFileError, builtin_agents
from mytutoros.platform.agent.deepagents_runner import (
    SUBAGENT_SAFE_TOOLS,
    build_subagents,
)
from mytutoros.platform.agent.loop import authorize_tool_call
from mytutoros.platform.agent.tool_names import ToolNames

FIXTURE = Path(__file__).parent / "fixtures" / "builtin_agents.json"


class _Tool:
    """Just enough of a registry tool for the spec builder; it never executes here."""

    def __init__(self, name):
        self.name = name

    def get_definition(self):
        return ToolDefinition(name=self.name, description="test tool.")

    async def execute(self, **kwargs):
        return ToolResult(content="ok")


def golden():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_the_files_compile_to_the_golden_definitions():
    expected = golden()["agents"]
    compiled = {item.name: item for item in builtin_agents(SUBAGENT_SAFE_TOOLS)}

    assert list(compiled) == [item["name"] for item in expected]
    for item in expected:
        definition = compiled[item["name"]]
        assert definition.description == item["description"]
        assert definition.system_prompt == item["system_prompt"]
        assert sorted(definition.tools) == item["tools"]
        assert list(definition.modes) == item["modes"]
        assert dict(definition.budget) == item["budget"]
        assert definition.model == "inherit" and dict(definition.params) == {}


def test_the_effective_tools_match_the_golden_for_every_task_type():
    expected = golden()["effective_tools"]
    names = ToolNames(SUBAGENT_SAFE_TOOLS)
    tools = [_Tool(name) for name in sorted(SUBAGENT_SAFE_TOOLS)]

    for task_type, per_agent in expected.items():
        authorized = {name for name in SUBAGENT_SAFE_TOOLS if authorize_tool_call(task_type, name)}
        specs = build_subagents(
            tools,
            authorized=authorized,
            names=names,
            host=SimpleNamespace(),
            calls=[],
        )
        actual = {spec["name"]: sorted(tool.name for tool in spec["tools"]) for spec in specs}
        wanted = {
            agent: sorted(names.provider(tool) for tool in tools)
            for agent, tools in per_agent.items()
        }
        assert actual == wanted, task_type


def test_the_compiled_dict_has_only_the_fields_deepagents_received_before():
    names = ToolNames(SUBAGENT_SAFE_TOOLS)
    specs = build_subagents(
        [_Tool(name) for name in sorted(SUBAGENT_SAFE_TOOLS)],
        authorized=set(SUBAGENT_SAFE_TOOLS),
        names=names,
        host=SimpleNamespace(),
        calls=[],
    )
    assert [spec["name"] for spec in specs] == ["lesson-critic", "researcher"]
    for spec in specs:
        assert set(spec) == {"name", "description", "system_prompt", "tools"}


def test_a_broken_builtin_file_fails_before_any_subagent_is_offered(tmp_path, monkeypatch):
    (tmp_path / "lesson-critic").mkdir()
    (tmp_path / "lesson-critic" / "AGENT.md").write_text(
        "---\nname: lesson-critic\ndescription: x\ntools: [not.a.tool]\n---\n\nPrompt.\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(deepagents_runner, "builtin_agents", builtin_agents_for(tmp_path))
    with pytest.raises(AgentFileError, match="unknown tool"):
        build_subagents(
            [],
            authorized=set(),
            names=ToolNames([]),
            host=SimpleNamespace(),
            calls=[],
        )


def builtin_agents_for(root):
    """A loader bound to a temporary agents root, bypassing the module cache."""

    from mytutoros.platform.agent import agent_files

    def load(safe_tools):
        paths = sorted(root.glob("*/AGENT.md"))
        return tuple(agent_files.parse_agent_file(path, safe_tools=safe_tools) for path in paths)

    return load


#: What the master pays on every model call for the delegation catalogue: the fixed `task`
#: description plus one line per built-in. Measured at 244 tokens / 1,219 chars for the two
#: built-ins; the ceilings leave a little room but make a growth in purpose text a deliberate
#: edit, not a silent cost increase. Adding a built-in means measuring and bumping deliberately.
TASK_DESCRIPTION_CHAR_CEILING = 1_400
TASK_DESCRIPTION_TOKEN_CEILING = 300


@pytest.mark.requires_package("deepagents")
def test_the_delegation_catalogue_stays_within_the_pinned_budget():
    from deepagents.middleware.subagents import TASK_TOOL_DESCRIPTION, _describe_subagent_for_tool
    import tiktoken

    lines = [
        _describe_subagent_for_tool(item.name, item.description, forked=False)
        for item in builtin_agents(SUBAGENT_SAFE_TOOLS)
    ]
    text = TASK_TOOL_DESCRIPTION.format(available_agents="\n".join(lines))
    tokens = len(tiktoken.get_encoding("o200k_base").encode(text))

    assert len(text) <= TASK_DESCRIPTION_CHAR_CEILING, len(text)
    assert tokens <= TASK_DESCRIPTION_TOKEN_CEILING, tokens
    # The description is one line the master reads to choose; the validator caps it at 200.
    assert all(len(item.description) <= 200 for item in builtin_agents(SUBAGENT_SAFE_TOOLS))
