from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

import pytest

from mytutoros.services.rag.pipelines.pageindex import tools as tools_mod
from mytutoros.services.rag.pipelines.pageindex import validate_pageindex_oss_selection
from mytutoros.services.rag.pipelines.pageindex.storage import CLOUD_PROVIDER, OSS_PROVIDER
from mytutoros.services.rag.pipelines.pageindex.tools import (
    PageIndexSDKTool,
    pageindex_sources_from_text,
)


class _SDKTool:
    name = "get_page_content"
    description = "Read pages"
    params_json_schema = {
        "type": "object",
        "properties": {"doc_name": {"type": "string"}, "pages": {"type": "string"}},
        "required": ["doc_name", "pages"],
    }

    async def on_invoke_tool(self, _context, _args_json: str) -> str:
        return json.dumps(
            {
                "success": True,
                "doc_name": "manual.pdf",
                "content": [{"page": 3, "text": "grounded"}],
            }
        )


def test_page_content_emits_real_structured_sources() -> None:
    tool = PageIndexSDKTool(
        _SDKTool(),
        provider=OSS_PROVIDER,
        kb_name="manuals",
        doc_ids={"manual.pdf": "pi-1"},
    )

    result = asyncio.run(tool.execute(doc_name="manual.pdf", pages="3"))

    assert tool.name == "pageindex_oss_get_page_content"
    assert result.sources == [
        {
            "type": "pageindex",
            "provider": "pageindex-oss",
            "kb_name": "manuals",
            "document_name": "manual.pdf",
            "doc_id": "pi-1",
            "source": "manual.pdf",
            "page": 3,
        }
    ]
    assert result.metadata["sources"] == result.sources


def test_cloud_sdk_tool_uses_cloud_identity_and_sources() -> None:
    tool = PageIndexSDKTool(
        _SDKTool(),
        provider=CLOUD_PROVIDER,
        kb_name="hosted",
        doc_ids={"manual.pdf": "cloud-1"},
    )

    result = asyncio.run(tool.execute(doc_name="manual.pdf", pages="3"))

    assert tool.name == "pageindex_cloud_get_page_content"
    assert tool.provider_kind == "pageindex"
    assert tool.provider_id == CLOUD_PROVIDER
    assert result.sources[0]["provider"] == CLOUD_PROVIDER
    assert result.sources[0]["doc_id"] == "cloud-1"


class _SDKClient:
    def __init__(self) -> None:
        self.tool_calls: list[dict] = []
        self.instruction_calls: list[object] = []

    def as_openai_tools(self, **kwargs):
        self.tool_calls.append(kwargs)
        return [_SDKTool()]

    def agent_instructions(self, doc_id=None):
        self.instruction_calls.append(doc_id)
        return "SDK instructions"


@pytest.mark.parametrize("provider", [CLOUD_PROVIDER, OSS_PROVIDER])
def test_bundle_uses_unscoped_sdk_instructions(monkeypatch, provider: str) -> None:
    sdk_client = _SDKClient()

    class _Pipeline:
        def __init__(self, **_kwargs) -> None:
            pass

        def document_map(self, _kb_name: str) -> dict[str, str]:
            return {"manual.pdf": "cloud-1"}

        def sdk_client_for_read(self, _kb_name: str):
            return sdk_client

    monkeypatch.setattr(tools_mod, "PageIndexPipeline", _Pipeline)

    bundle = asyncio.run(tools_mod.build_sdk_tool_bundle("hosted", "/kb", provider=provider))

    assert sdk_client.tool_calls == [{"include_management": False}]
    assert sdk_client.instruction_calls == [None]
    assert bundle.provider == provider
    assert bundle.instructions == "SDK instructions"
    assert [tool.name for tool in bundle.tools] == [
        f"{'pageindex_oss' if provider == OSS_PROVIDER else 'pageindex_cloud'}_get_page_content"
    ]


def test_structure_or_failure_does_not_invent_page_sources() -> None:
    assert (
        pageindex_sources_from_text(
            json.dumps({"success": True, "doc_name": "manual.pdf", "structure": []}),
            provider="pageindex-oss",
        )
        == []
    )
    assert (
        pageindex_sources_from_text(
            json.dumps(
                {
                    "success": False,
                    "doc_name": "manual.pdf",
                    "content": [{"page": 9, "text": "not real"}],
                }
            ),
            provider="pageindex-oss",
        )
        == []
    )


def _patch_selection(monkeypatch, providers: dict[str, str]) -> None:
    monkeypatch.setattr(
        "mytutoros.multi_user.knowledge_access.resolve_kb",
        lambda name, **_kwargs: SimpleNamespace(base_dir="/kb", name=name),
    )
    monkeypatch.setattr(
        "mytutoros.services.rag.provider_binding.resolve_bound_provider",
        lambda _base, name: providers[name],
    )


def test_rejects_two_oss_kbs(monkeypatch) -> None:
    _patch_selection(monkeypatch, {"one": "pageindex-oss", "two": "pageindex-oss"})
    with pytest.raises(ValueError, match="at most one"):
        validate_pageindex_oss_selection(["one", "two"])


def test_cloud_and_oss_can_coexist(monkeypatch) -> None:
    _patch_selection(
        monkeypatch,
        {"cloud": "pageindex", "oss": "pageindex-oss", "vectors": "llamaindex"},
    )
    validate_pageindex_oss_selection(["cloud", "oss", "vectors"])


class _RecordingTool:
    """Minimal BaseTool-shaped fake for registry/host dispatch tests."""

    def __init__(self, name: str, *, deferred: bool = False) -> None:
        self._name = name
        self.deferred = deferred
        self.calls: list[dict] = []

    @property
    def name(self) -> str:
        return self._name

    def get_definition(self):
        from mytutoros.core.tool_protocol import ToolDefinition

        return ToolDefinition(name=self._name, description=f"desc {self._name}")

    async def execute(self, **kwargs):
        from mytutoros.core.tool_protocol import ToolResult

        self.calls.append(kwargs)
        return ToolResult(content=f"ran {self._name}", success=True)


@pytest.mark.asyncio
async def test_pageindex_context_allows_only_bundle_tools(monkeypatch) -> None:
    """Audit F-d9c6b645fe: the PageIndex site passes its bundle allowlist —
    bundle tools run, deferred base-registry tools are refused."""
    from mytutoros.runtime.registry.tool_registry import ToolRegistry
    from mytutoros.services.rag.pipelines.pageindex.tools import (
        PageIndexSDKToolBundle,
    )

    sdk_tool = PageIndexSDKTool(
        _SDKTool(), provider=OSS_PROVIDER, kb_name="manuals", doc_ids={"manual.pdf": "pi-1"}
    )
    bundle = PageIndexSDKToolBundle(
        provider=OSS_PROVIDER, tools=(sdk_tool,), instructions="i", documents={"manual.pdf": "pi-1"}
    )

    async def _fake_bundle(*_args, **_kwargs):
        return bundle

    monkeypatch.setattr(
        "mytutoros.multi_user.knowledge_access.resolve_kb",
        lambda _name, require_write=False: SimpleNamespace(base_dir="/kb", name="manuals"),
    )
    monkeypatch.setattr(
        "mytutoros.services.rag.provider_binding.resolve_bound_provider",
        lambda _base, _name: OSS_PROVIDER,
    )
    monkeypatch.setattr(tools_mod, "build_sdk_tool_bundle", _fake_bundle)

    deferred_base = _RecordingTool("mcp_secret_read", deferred=True)
    base = ToolRegistry()
    base.register(deferred_base)

    context = await tools_mod.build_pageindex_tool_context("manuals", base_registry=base)

    assert context is not None
    ran = await context.registry.execute(
        "pageindex_oss_get_page_content", doc_name="manual.pdf", pages="3"
    )
    assert ran.success is True
    refused = await context.registry.execute("mcp_secret_read")
    assert refused.success is False
    assert deferred_base.calls == []


@pytest.mark.asyncio
async def test_reading_host_dispatch_refuses_non_bundle_tools() -> None:
    """The reasoning host wires the bundle names as offered_tool_names, so
    built-in fallthrough names are refused at dispatch, never executed."""
    from mytutoros.core.context import UnifiedContext
    from mytutoros.runtime.providers.allowlist import Allowlist
    from mytutoros.runtime.registry.scoped_registry import ScopedToolRegistry
    from mytutoros.runtime.registry.tool_registry import ToolRegistry
    from mytutoros.runtime.stream_bus import StreamBus
    from mytutoros.services.rag.pipelines.pageindex.reasoning import _ReadingHost
    from mytutoros.services.rag.pipelines.pageindex.tools import PageIndexToolContext

    sdk_tool = PageIndexSDKTool(
        _SDKTool(), provider=OSS_PROVIDER, kb_name="manuals", doc_ids={"manual.pdf": "pi-1"}
    )
    exec_tool = _RecordingTool("exec")
    deferred_tool = _RecordingTool("mcp_secret_read", deferred=True)
    base = ToolRegistry()
    base.register(exec_tool)
    base.register(deferred_tool)
    registry = ScopedToolRegistry(
        base=base,
        overlay=[sdk_tool],
        allowed=Allowlist.of([sdk_tool.name]),
    )
    context = PageIndexToolContext(
        provider=OSS_PROVIDER,
        registry=registry,
        tools=(sdk_tool,),
        instructions="",
        documents={"manual.pdf": "pi-1"},
    )
    bus = StreamBus()
    events: list = []

    async def _consume() -> None:
        async for event in bus.subscribe():
            events.append(event)

    reader = asyncio.create_task(_consume())
    await asyncio.sleep(0)
    host = _ReadingHost(
        tool_context=context,
        context=UnifiedContext(session_id="s1", user_message="read"),
        stream=bus,
        client=None,
        model=None,
        binding="openai",
        reasoning_effort=None,
        source="test",
        stage="reading",
    )
    outcome = await host.dispatch_tools(
        iteration=0,
        tool_calls=[
            {
                "id": "c1",
                "name": "pageindex_oss_get_page_content",
                "arguments": '{"doc_name": "manual.pdf", "pages": "3"}',
            },
            {"id": "c2", "name": "exec", "arguments": "{}"},
            {"id": "c3", "name": "mcp_secret_read", "arguments": "{}"},
        ],
    )
    await bus.close()
    await reader

    assert exec_tool.calls == []
    assert deferred_tool.calls == []
    by_id = {m["tool_call_id"]: m for m in outcome.tool_messages}
    assert "grounded" in by_id["c1"]["content"]
    assert "not offered" in by_id["c2"]["content"]
    assert "not offered" in by_id["c3"]["content"]
    assert outcome.tool_metadata_by_id["c2"]["error"] == "tool_not_offered"
