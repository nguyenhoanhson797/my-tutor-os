"""MessageBus bounds (item 604): queue maxsize, message size, overflow.

Overflow is a refusal, never a silent drop: the producer gets a
``MessageBusError`` with a stable code, and a consumer that keeps draining
always frees capacity.
"""

from __future__ import annotations

import asyncio

import pytest

from mytutoros.partners.bus.events import InboundMessage, OutboundMessage
from mytutoros.partners.bus.queue import (
    DEFAULT_MAX_MESSAGE_BYTES,
    DEFAULT_MAX_QUEUE_SIZE,
    MessageBus,
    MessageBusError,
)


def _inbound(content: str = "hi") -> InboundMessage:
    return InboundMessage(channel="telegram", sender_id="1", chat_id="2", content=content)


def _outbound(content: str = "hi") -> OutboundMessage:
    return OutboundMessage(channel="telegram", chat_id="2", content=content)


def test_defaults_are_the_documented_constants() -> None:
    bus = MessageBus()
    assert bus.inbound.maxsize == DEFAULT_MAX_QUEUE_SIZE
    assert bus.outbound.maxsize == DEFAULT_MAX_QUEUE_SIZE
    assert bus.max_message_bytes == DEFAULT_MAX_MESSAGE_BYTES


def test_invalid_limits_are_rejected() -> None:
    with pytest.raises(ValueError):
        MessageBus(max_queue_size=0)
    with pytest.raises(ValueError):
        MessageBus(max_message_bytes=0)


@pytest.mark.asyncio
async def test_normal_messages_are_still_delivered() -> None:
    bus = MessageBus(max_queue_size=2)
    await bus.publish_inbound(_inbound("one"))
    await bus.publish_inbound(_inbound("two"))

    assert bus.inbound_size == 2
    assert (await bus.consume_inbound()).content == "one"
    assert (await bus.consume_inbound()).content == "two"


@pytest.mark.asyncio
async def test_over_maxsize_is_refused_not_dropped() -> None:
    bus = MessageBus(max_queue_size=1)
    await bus.publish_inbound(_inbound("first"))

    # Refuses promptly instead of blocking the producer forever.
    with pytest.raises(MessageBusError) as info:
        await asyncio.wait_for(bus.publish_inbound(_inbound("second")), timeout=1)

    assert info.value.code == "bus_queue_full"
    # The queued message is intact: nothing was silently dropped or replaced.
    assert (await bus.consume_inbound()).content == "first"


@pytest.mark.asyncio
async def test_draining_consumer_frees_capacity() -> None:
    bus = MessageBus(max_queue_size=1)
    await bus.publish_inbound(_inbound("one"))

    received = await asyncio.wait_for(bus.consume_inbound(), timeout=1)

    assert received.content == "one"
    await bus.publish_inbound(_inbound("two"))  # the slot is free again


@pytest.mark.asyncio
async def test_oversized_message_is_refused() -> None:
    bus = MessageBus(max_message_bytes=8)

    with pytest.raises(MessageBusError) as info:
        await bus.publish_inbound(_inbound("123456789"))

    assert info.value.code == "bus_message_too_large"
    assert bus.inbound_size == 0


@pytest.mark.asyncio
async def test_outbound_lane_is_bounded_too() -> None:
    bus = MessageBus(max_queue_size=1)
    await bus.publish_outbound(_outbound("first"))

    with pytest.raises(MessageBusError) as info:
        await bus.publish_outbound(_outbound("second"))

    assert info.value.code == "bus_queue_full"
    assert (await bus.consume_outbound()).content == "first"
