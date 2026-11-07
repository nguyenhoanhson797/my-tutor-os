"""PocketBase sync helpers for knowledge bases.

Extracted from ``mytutoros.api.routers.knowledge`` (god-module split).
``knowledge.py`` re-exports :func:`_upload_file_to_pb` from here, so
``from mytutoros.api.routers.knowledge import _upload_file_to_pb`` keeps
working unchanged. The function body is byte-identical to the original.
"""

from __future__ import annotations

import logging
from pathlib import Path

logger = logging.getLogger(__name__)


def _upload_file_to_pb(kb_name: str, filename: str, file_path: Path) -> None:
    """Upload a single file to the PocketBase knowledge_bases record.

    Called via ``await asyncio.to_thread(...)`` from async upload handlers;
    the ``open()`` below runs on a worker thread, not the event loop.
    """
    try:
        from mytutoros.services.pocketbase_client import get_pb_client

        pb = get_pb_client()
        records = pb.collection("knowledge_bases").get_full_list(
            query_params={"filter": f'kb_name="{kb_name}"'}
        )
        if not records:
            logger.debug(f"PocketBase KB record not found for '{kb_name}', skipping file upload")
            return
        with open(file_path, "rb") as fh:
            pb.collection("knowledge_bases").update(
                records[0].id,
                body={"kb_name": kb_name},
                files={"raw_files": (filename, fh)},
            )
        logger.debug(f"Uploaded '{filename}' to PocketBase KB '{kb_name}'")
    except Exception as exc:
        logger.debug(f"_upload_file_to_pb failed: {exc}")


__all__ = ["_upload_file_to_pb"]
