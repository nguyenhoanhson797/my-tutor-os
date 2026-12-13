"""Research-specific tool execution policy propagation."""

from __future__ import annotations

import pytest

from mytutoros.agents.research.data_structures import DynamicTopicQueue, TopicBlock
from mytutoros.agents.research.pipeline import ResearchPipeline, _BlockLoopHost
from mytutoros.core.context import UnifiedContext
from mytutoros.runtime.agentic.tool_dispatch import DispatchOutcome
from mytutoros.runtime.stream_bus import StreamBus


class _FakeLLM:
    binding = "openai"
    model = "gpt-x"
    api_key = "k"
    base_url = "u"
    api_version = None
    extra_headers = {}


class _FakeRegistry:
    def build_openai_schemas(self, _names):
        return []

    def build_prompt_text(self, _names, **_kwargs):
        return "- none"

    def get(self, _name):
        return None

    def get_enabled(self, _names):
        return []


@pytest.mark.asyncio
async def test_block_host_passes_tool_policy_to_dispatcher(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, object] = {}

    async def fake_dispatch_tool_calls(**kwargs):
        captured.update(kwargs)
        return DispatchOutcome()

    monkeypatch.setattr("mytutoros.agents.research.pipeline.get_llm_config", lambda: _FakeLLM())
    monkeypatch.setattr(
        "mytutoros.agents.research.pipeline.get_tool_registry", lambda: _FakeRegistry()
    )
    monkeypatch.setattr(
        "mytutoros.agents.research.pipeline.dispatch_tool_calls",
        fake_dispatch_tool_calls,
    )

    pipeline = ResearchPipeline(
        language="en",
        runtime_config={
            "researching": {"tool_timeout": 7, "tool_max_retries": 2},
        },
    )
    queue = DynamicTopicQueue("topic", max_length=1)
    host = _BlockLoopHost(
        pipeline=pipeline,
        block=TopicBlock(block_id="block_1", sub_topic="topic", overview=""),
        queue=queue,
        citations=object(),
        topic="topic",
        stream=StreamBus(),
        context=UnifiedContext(session_id="s1", user_message="m"),
        client=None,
    )

    await host.dispatch_tools(
        iteration=0,
        tool_calls=[{"id": "c1", "name": "web_search", "arguments": "{}"}],
    )

    assert captured["tool_timeout"] == 7
    assert captured["tool_max_retries"] == 2


@pytest.mark.asyncio
async def test_block_dispatch_refuses_tools_outside_the_evidence_allowlist(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Audit F-f732671910: a steered block-loop model naming a non-evidence
    built-in (``write_memory``, ``exec``) must be refused at dispatch —
    the registry never executes it — while an offered evidence tool runs."""
    import asyncio as _asyncio

    from mytutoros.core.tool_protocol import ToolDefinition, ToolResult

    class _RecordingRegistry:
        def __init__(self) -> None:
            self.executed: list[str] = []

        def get(self, name: str):
            if name not in {"web_search", "write_memory", "exec"}:
                return None

            class _Tool:
                def get_definition(self) -> ToolDefinition:
                    return ToolDefinition(name=name, description="tool", parameters=[])

            return _Tool()

        async def execute(self, name: str, **kwargs) -> ToolResult:
            self.executed.append(name)
            return ToolResult(content=f"ran {name}", success=True)

    class _FakeCitations:
        async def generate_research_citation_id_async(self, _block_id):
            return "cite1"

        async def add_citation_async(self, *_args):
            return None

    monkeypatch.setattr("mytutoros.agents.research.pipeline.get_llm_config", lambda: _FakeLLM())
    monkeypatch.setattr(
        "mytutoros.agents.research.pipeline.get_tool_registry", lambda: _FakeRegistry()
    )

    pipeline = ResearchPipeline(language="en", runtime_config={})
    registry = _RecordingRegistry()
    pipeline.registry = registry
    pipeline._block_tool_names = lambda: ["web_search"]

    async def _fake_summary(**_kwargs):
        return "summary"

    pipeline._summarise_tool_result = _fake_summary

    bus = StreamBus()
    events: list = []

    async def _consume() -> None:
        async for event in bus.subscribe():
            events.append(event)

    reader = _asyncio.create_task(_consume())
    await _asyncio.sleep(0)
    host = _BlockLoopHost(
        pipeline=pipeline,
        block=TopicBlock(block_id="block_1", sub_topic="topic", overview=""),
        queue=DynamicTopicQueue("topic", max_length=1),
        citations=_FakeCitations(),
        topic="topic",
        stream=bus,
        context=UnifiedContext(session_id="s1", user_message="m"),
        client=None,
    )
    outcome = await host.dispatch_tools(
        iteration=0,
        tool_calls=[
            {"id": "c1", "name": "write_memory", "arguments": "{}"},
            {"id": "c2", "name": "exec", "arguments": "{}"},
            {"id": "c3", "name": "web_search", "arguments": "{}"},
        ],
    )
    await bus.close()
    await reader

    assert registry.executed == ["web_search"]
    by_id = {m["tool_call_id"]: m for m in outcome.tool_messages}
    assert "not offered" in by_id["c1"]["content"]
    assert "not offered" in by_id["c2"]["content"]
    assert outcome.tool_metadata_by_id["c1"]["error"] == "tool_not_offered"
    assert outcome.tool_metadata_by_id["c2"]["error"] == "tool_not_offered"
    # Offered evidence tool ran and was summarised/recorded as usual; the
    # refusals reached the model as refusals, not as summaries of refusals.
    assert by_id["c3"]["content"] == "[cite1] summary"


def test_tool_policy_defaults_bound_a_stall_without_multiplying_a_slow_tool(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The shipped pair is deliberate, so pin it.

    A research tool is slow by nature — one ``rag`` call against a LightRAG or
    GraphRAG index makes its own LLM calls first, and search-then-fetch waits
    on someone else's site — so the ceiling has to be one only a stalled
    provider reaches, and a retry must not re-pay it for a tool that was going
    to succeed. Neither number is pinned anywhere else: the policy tests above
    pass whatever they configure.
    """
    monkeypatch.setattr("mytutoros.agents.research.pipeline.get_llm_config", lambda: _FakeLLM())
    monkeypatch.setattr(
        "mytutoros.agents.research.pipeline.get_tool_registry", lambda: _FakeRegistry()
    )

    pipeline = ResearchPipeline(language="en", runtime_config={})

    assert pipeline.tool_timeout == 240
    assert pipeline.tool_max_retries == 0


def test_settings_layer_defaults_match_the_pipeline_defaults() -> None:
    """The two layers that can decide the tool policy must not disagree.

    ``_MAIN_YAML_RUNTIME_DEFAULTS`` is the fallback applied when a research
    settings payload is written to main.yaml. If it holds different numbers
    than ``ResearchPipeline`` reads as its own defaults, then saving settings
    once — without touching either field — persists the table's values and the
    pipeline default becomes unreachable, which is how #1316 hid a 4096 token
    budget no user could raise.
    """
    from mytutoros.services.config.capabilities_settings import (
        _MAIN_YAML_RUNTIME_DEFAULTS,
    )

    researching = _MAIN_YAML_RUNTIME_DEFAULTS["research"]["researching"]
    assert researching["tool_timeout"] == 240
    assert researching["tool_max_retries"] == 0
