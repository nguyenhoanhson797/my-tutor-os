"""Full-lane hardening (item 609): producers of the bounded partner bus.

#579 made both lanes bounded, so ``publish_outbound`` / ``publish_inbound``
refuse with ``MessageBusError`` instead of waiting. These arms prove what each
producer does with that refusal: progress frames are dropped without unwinding
the turn, the final answer stays visible to its caller, a cron result reports a
failed delivery, and an inbound channel keeps its connection instead of
treating one unqueueable message as a gateway error.
"""

from __future__ import annotations

import logging
from typing import Any
from unittest.mock import AsyncMock

import pytest

from mytutoros.core.stream import StreamEventType
from mytutoros.partners.bus.events import InboundMessage, OutboundMessage
from mytutoros.partners.bus.queue import MessageBus, MessageBusError
from mytutoros.partners.channels import base as channel_base
from mytutoros.services.partners.manager import PartnerConfig
from mytutoros.services.partners.runtime import PartnerRunner
from tests.services.partners.scripts import event, finish, narration_round


def _full_bus() -> MessageBus:
    """A bounded bus whose lanes hold one message: every publish is refused."""
    return MessageBus(max_queue_size=1)


async def _fill_outbound(bus: MessageBus) -> None:
    await bus.publish_outbound(
        OutboundMessage(channel="telegram", chat_id="42", content="sentinel")
    )


def _runner(partners_root, bus: MessageBus, config: PartnerConfig | None = None) -> PartnerRunner:
    return PartnerRunner("ada", config or PartnerConfig(name="Ada"), bus)


def _msg(channel: str = "telegram", **metadata: Any) -> InboundMessage:
    return InboundMessage(
        channel=channel,
        sender_id="42",
        chat_id="42",
        content="hello",
        metadata=dict(metadata),
    )


class TestRuntimeProgress:
    @pytest.mark.asyncio
    async def test_full_lane_swallows_progress_frames_and_the_turn_finishes(
        self, partners_root, fake_orchestrator, caplog
    ):
        # Narration + finish while streaming: every frame is refused (deltas,
        # ends and the final stream end after the loop), yet the turn must
        # return the answer instead of unwinding.
        fake_orchestrator.script = narration_round("c1", "working") + finish("answer")
        bus = _full_bus()
        await _fill_outbound(bus)
        runner = _runner(partners_root, bus)
        delivery_meta: dict[str, Any] = {}

        with caplog.at_level(logging.WARNING, logger="mytutoros.services.partners.runtime"):
            final = await runner.process_message(
                _msg(_wants_stream=True), delivery_meta=delivery_meta
            )

        assert final == "answer"
        # The sentinel is still the only queued message: nothing squeezed in.
        assert bus.outbound_size == 1
        # Nothing was delivered live, so the caller must still send the answer.
        assert "_streamed" not in delivery_meta
        refusals = [r.getMessage() for r in caplog.records if "bus refused" in r.getMessage()]
        # One warning per kind (stream delta, stream end), not one per frame.
        assert len(refusals) == 2
        assert all("bus_queue_full" in line for line in refusals)

    @pytest.mark.asyncio
    async def test_full_lane_swallows_tool_and_narration_hints(
        self, partners_root, fake_orchestrator
    ):
        fake_orchestrator.script = [
            event(StreamEventType.TOOL_CALL, content="rag", metadata={"args": {"query": "q"}}),
            *narration_round("c1", "working"),
            *finish("answer"),
        ]
        bus = _full_bus()
        await _fill_outbound(bus)
        runner = _runner(partners_root, bus)

        assert await runner.process_message(_msg()) == "answer"

    @pytest.mark.asyncio
    async def test_full_lane_thinking_notice_does_not_abort_the_turn(
        self, partners_root, fake_orchestrator
    ):
        # The notice is posted before the loop; a refusal used to fold into the
        # turn's error list and abort it before the model ever ran.
        fake_orchestrator.script = finish("answer")
        bus = _full_bus()
        await _fill_outbound(bus)
        runner = _runner(partners_root, bus, PartnerConfig(name="Ada", language="zh"))

        assert await runner.process_message(_msg("feishu")) == "answer"


class TestRuntimeFinalAnswer:
    @pytest.mark.asyncio
    async def test_full_lane_surfaces_the_final_answer_failure(
        self, partners_root, fake_orchestrator, caplog
    ):
        # The reply is the product of the turn: losing it silently is worse
        # than an error, so the refusal propagates to the caller.
        fake_orchestrator.script = finish("answer")
        bus = _full_bus()
        await _fill_outbound(bus)
        runner = _runner(partners_root, bus)

        with (
            caplog.at_level(logging.ERROR, logger="mytutoros.services.partners.runtime"),
            pytest.raises(MessageBusError) as info,
        ):
            await runner._handle_inbound(_msg())

        assert info.value.code == "bus_queue_full"
        assert fake_orchestrator.seen_contexts, "the turn ran before delivery failed"
        assert any("refused the final answer" in r.getMessage() for r in caplog.records)


class TestChannelInbound:
    @pytest.mark.asyncio
    async def test_discord_full_inbound_lane_drops_without_a_gateway_error(self, monkeypatch):
        from mytutoros.partners.channels.discord import DiscordChannel

        warnings: list[str] = []

        class _Recorder:
            def warning(self, template: str, *args: Any) -> None:
                warnings.append(template.format(*args))

        monkeypatch.setattr(channel_base, "_logger", lambda: _Recorder())
        bus = _full_bus()
        await bus.publish_inbound(
            InboundMessage(channel="discord", sender_id="1", chat_id="2", content="queued")
        )
        channel = DiscordChannel({"enabled": True, "token": "t", "allowFrom": ["*"]}, bus)
        monkeypatch.setattr(channel, "_start_typing", AsyncMock())

        # This is the gateway dispatch path. Raising here would escape
        # _gateway_loop into start()'s reconnect handler; returning normally
        # keeps the connection.
        await channel._handle_message_create(
            {
                "id": "m1",
                "channel_id": "2",
                "content": "hello",
                "author": {"id": "1"},
            }
        )

        assert bus.inbound_size == 1  # the queued message; the new one was dropped
        assert len(warnings) == 1
        assert "bus_queue_full" in warnings[0]


class TestCronResult:
    @pytest.mark.asyncio
    async def test_full_lane_reports_the_undelivered_cron_reply(self, monkeypatch):
        from mytutoros.services.cron import executor
        from mytutoros.services.cron.service import CronJob, CronOwner, CronSchedule

        bus = _full_bus()
        await _fill_outbound(bus)

        class FakeRunner:
            def __init__(self) -> None:
                self.bus = bus

            async def process_message(self, msg, *, delivery_meta=None):
                return "Reminder: stretch"

        class FakeInstance:
            running = True

            def __init__(self) -> None:
                self.runner = FakeRunner()

        class FakeMgr:
            def get_partner(self, partner_id):
                return FakeInstance() if partner_id == "ada" else None

        import mytutoros.services.partners as partners_mod

        monkeypatch.setattr(partners_mod, "get_partner_manager", lambda: FakeMgr())

        async def _noop_notify(*_args, **_kwargs):
            return None

        monkeypatch.setattr(executor, "_maybe_send_desktop_notification", _noop_notify)

        job = CronJob(
            id="j1",
            name="briefing",
            message="what's new today?",
            schedule=CronSchedule(kind="every", every_seconds=3600),
            owner=CronOwner(
                kind="partner",
                partner_id="ada",
                channel="telegram",
                chat_id="42",
                session_key="telegram:42",
            ),
        )

        status, error = await executor.execute_job(job)

        assert status == "error"
        assert "bus_queue_full" in (error or "")
