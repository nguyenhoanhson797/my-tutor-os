"""Per-task-type tool allowlist in policy.authorize_tool (Task 3.5)."""

import pytest

from mytutoros.platform.agent.policy import AgentPolicy
from mytutoros.platform.errors import PlatformError


def test_one_argument_call_still_fails_closed():
    policy = AgentPolicy()
    for tool in ("exec", "publish", "web_search", "mcp", "write_note"):
        with pytest.raises(PlatformError) as caught:
            policy.authorize_tool(tool)
        assert caught.value.code == "forbidden"


def test_allowlisted_tool_is_authorized_for_its_task_type():
    AgentPolicy().authorize_tool("lesson.read", task_type="learner_chat")


def test_tool_outside_the_task_type_allowlist_is_refused():
    policy = AgentPolicy()
    with pytest.raises(PlatformError) as caught:
        policy.authorize_tool("ask_user", task_type="learner_chat")
    assert caught.value.code == "forbidden"
    with pytest.raises(PlatformError) as caught:
        policy.authorize_tool("web_search", task_type="builder_chat")
    assert caught.value.code == "forbidden"


def test_old_task_type_names_are_refused():
    with pytest.raises(PlatformError) as caught:
        AgentPolicy().authorize_tool("lesson.read", task_type="tutor")
    assert caught.value.code == "forbidden"
