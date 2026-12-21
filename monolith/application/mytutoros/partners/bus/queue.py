"""Async message queue for decoupled channel-agent communication."""

import asyncio
import time

from mytutoros.partners.bus.events import InboundMessage, OutboundMessage

#: Messages one lane (inbound or outbound) may hold before producers are
#: refused. Bounds memory when a channel bursts faster than the consumer
#: drains, without throttling normal traffic.
DEFAULT_MAX_QUEUE_SIZE = 1000

#: Largest accepted message payload in UTF-8 bytes: the text content plus every
#: media reference. Metadata is channel bookkeeping and is not counted.
DEFAULT_MAX_MESSAGE_BYTES = 1_000_000


class MessageBusError(RuntimeError):
    """A bus operation refused with a stable machine-readable code.

    ``code`` is one of ``bus_queue_full`` (the lane is at maxsize) or
    ``bus_message_too_large`` (the payload exceeds the byte bound).
    """

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def _payload_bytes(message: InboundMessage | OutboundMessage) -> int:
    """Size of the user-visible payload: content plus media references."""
    size = len(str(getattr(message, "content", "") or "").encode("utf-8"))
    for item in getattr(message, "media", None) or []:
        size += len(str(item).encode("utf-8"))
    return size


class MessageBus:
    """
    Async message bus that decouples chat channels from the agent core.

    Channels push messages to the inbound queue, and the agent processes
    them and pushes responses to the outbound queue.

    Both lanes are bounded. Publishing never waits on a full lane: the
    producer is refused with :class:`MessageBusError` (code
    ``bus_queue_full``) instead, so a consumer that keeps draining always
    makes progress and no producer can deadlock it. Messages larger than
    ``max_message_bytes`` are refused with code ``bus_message_too_large``;
    nothing is silently dropped.
    """

    def __init__(
        self,
        *,
        max_queue_size: int = DEFAULT_MAX_QUEUE_SIZE,
        max_message_bytes: int = DEFAULT_MAX_MESSAGE_BYTES,
    ) -> None:
        if max_queue_size <= 0:
            raise ValueError("max_queue_size must be positive")
        if max_message_bytes <= 0:
            raise ValueError("max_message_bytes must be positive")
        self.max_queue_size = int(max_queue_size)
        self.max_message_bytes = int(max_message_bytes)
        self.inbound: asyncio.Queue[InboundMessage] = asyncio.Queue(maxsize=self.max_queue_size)
        self.outbound: asyncio.Queue[OutboundMessage] = asyncio.Queue(maxsize=self.max_queue_size)

    def _check_message(self, msg: InboundMessage | OutboundMessage) -> None:
        size = _payload_bytes(msg)
        if size > self.max_message_bytes:
            raise MessageBusError(
                "bus_message_too_large",
                f"message is {size} bytes; the bus accepts at most {self.max_message_bytes} bytes",
            )

    @staticmethod
    def _put_nowait(
        lane: asyncio.Queue, msg: InboundMessage | OutboundMessage, name: str, limit: int
    ) -> None:
        try:
            lane.put_nowait(msg)
        except asyncio.QueueFull:
            raise MessageBusError(
                "bus_queue_full",
                f"{name} queue is full ({limit} messages); the consumer is not "
                "keeping up, retry after it drains",
            ) from None

    async def publish_inbound(self, msg: InboundMessage) -> None:
        """Publish a message from a channel to the agent.

        Raises :class:`MessageBusError` instead of blocking when the lane is
        full or the message is too large.
        """
        self._check_message(msg)
        self._put_nowait(self.inbound, msg, "inbound", self.max_queue_size)

    async def consume_inbound(self) -> InboundMessage:
        """Consume the next inbound message (blocks until available)."""
        return await self.inbound.get()

    async def publish_outbound(self, msg: OutboundMessage) -> None:
        """Publish a response from the agent to channels.

        Stamps the enqueue time so the outbound lane can report how long a
        message waited behind other work (the delivery lag a reader sees).
        Raises :class:`MessageBusError` instead of blocking when the lane is
        full or the message is too large.
        """
        self._check_message(msg)
        metadata = msg.metadata
        if isinstance(metadata, dict):
            metadata.setdefault("_enqueued_at", time.monotonic())
        self._put_nowait(self.outbound, msg, "outbound", self.max_queue_size)

    async def consume_outbound(self) -> OutboundMessage:
        """Consume the next outbound message (blocks until available)."""
        return await self.outbound.get()

    def try_consume_outbound(self) -> OutboundMessage | None:
        """Return the next queued outbound message without waiting, else ``None``.

        Lets the single partner router look one message ahead (e.g. to merge
        consecutive stream deltas) without blocking or racing another consumer.
        """
        try:
            return self.outbound.get_nowait()
        except asyncio.QueueEmpty:
            return None

    @property
    def inbound_size(self) -> int:
        """Number of pending inbound messages."""
        return self.inbound.qsize()

    @property
    def outbound_size(self) -> int:
        """Number of pending outbound messages."""
        return self.outbound.qsize()
