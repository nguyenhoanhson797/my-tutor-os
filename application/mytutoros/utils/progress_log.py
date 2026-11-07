"""Task log helper — extracted seam from the knowledge router.

``knowledge._task_log`` / ``_server_task_trace`` delegate here so the
upload/progress plumbing can be imported without pulling the whole router.
"""

from __future__ import annotations

import logging

from mytutoros.api.utils.task_log_stream import get_task_stream_manager
from mytutoros.logging import PROCESS_LOG_PRIVATE_ATTR

logger = logging.getLogger(__name__)


def task_log(task_id: str, message: str, level: str = "info") -> None:
    manager = get_task_stream_manager()
    manager.ensure_task(task_id)
    manager.emit_log(task_id, message)
    log_method = getattr(logger, level, None)
    if callable(log_method):
        log_method(f"[{task_id}] {message}", extra={PROCESS_LOG_PRIVATE_ATTR: True})
    else:
        logger.info(f"[{task_id}] {message}", extra={PROCESS_LOG_PRIVATE_ATTR: True})


def server_task_trace(task_id: str, trace: str) -> None:
    """Keep a traceback in server logs while excluding it from browser streams."""
    logger.error(
        "[%s] Stack trace:\n%s",
        task_id,
        trace,
        extra={PROCESS_LOG_PRIVATE_ATTR: True},
    )


__all__ = ["task_log", "server_task_trace"]
