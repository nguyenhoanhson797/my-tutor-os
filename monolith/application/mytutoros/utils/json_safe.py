"""Canonical safe JSON reading.

Consolidates the ``_read_json`` copy-paste previously duplicated across
book, co_writer, reading, multi_user, and rag index_probe stores. Callers
that need a stricter shape check (for example "must be a dict, else {}")
pass ``validator=``; all callers keep their previous failure semantics via
the ``default`` argument.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Callable, TypeVar

logger = logging.getLogger(__name__)

T = TypeVar("T")


def read_json(
    path: Path | str,
    default: T | None = None,
    *,
    validator: Callable[[Any], bool] | None = None,
) -> Any:
    """Read and parse JSON from *path*.

    Missing file, OS error, or invalid JSON returns *default* (after logging
    a warning except for a missing file). When *validator* is given and the
    parsed payload fails it, *default* is returned instead. Mirrors the
    previous per-module helpers: every variant swallowed parse errors and
    returned a fallback rather than raising.
    """
    p = Path(path)
    if not p.exists():
        return default
    try:
        with p.open(encoding="utf-8") as fh:
            payload = json.load(fh)
    except (OSError, ValueError) as exc:  # json.JSONDecodeError subclasses ValueError
        logger.warning("Failed to read JSON %s: %s", p, exc)
        return default
    if validator is not None and not validator(payload):
        logger.warning("JSON %s failed shape validation; using default", p)
        return default
    return payload


def is_dict(value: Any) -> bool:
    return isinstance(value, dict)


__all__ = ["read_json", "is_dict"]
