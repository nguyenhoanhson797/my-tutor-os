"""Central helper for spawning fire-and-forget asyncio tasks with logging."""

from __future__ import annotations

import asyncio
import logging
from typing import Awaitable, TypeVar

logger = logging.getLogger(__name__)

T = TypeVar("T")


def spawn_task(coro: Awaitable[T], *, name: str | None = None) -> asyncio.Task[T]:
    """Create a task with a done-callback that logs exceptions.

    Drop-in replacement for ``asyncio.create_task`` where the task is not
    awaited inline. The callback logs via ``logger.exception`` on failure
    so un-awaited tasks do not silently swallow errors. Returns the task
    unchanged for callers that need to cancel or await it.
    """

    def _log_failure(task: asyncio.Task[T]) -> None:
        if task.cancelled():
            return
        exc = task.exception()
        if exc is not None:
            logger.exception(
                "Background task %s failed",
                task.get_name() or name or "<unnamed>",
                exc_info=exc,
            )

    task: asyncio.Task[T] = asyncio.create_task(coro, name=name)
    task.add_done_callback(_log_failure)
    return task
