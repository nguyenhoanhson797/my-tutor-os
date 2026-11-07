"""Agentic chat capability."""

from __future__ import annotations

from mytutoros.agents.chat.agentic_pipeline import AgenticChatPipeline
from mytutoros.core.capability_protocol import TurnCapability
from mytutoros.core.context import UnifiedContext
from mytutoros.runtime.bootstrap.builtin_capabilities import builtin_capability_manifest
from mytutoros.runtime.stream_bus import StreamBus


class ChatCapability(TurnCapability):
    manifest = builtin_capability_manifest("chat")

    async def run(self, context: UnifiedContext, stream: StreamBus) -> None:
        pipeline = AgenticChatPipeline(language=context.language)
        await pipeline.run(context, stream)
