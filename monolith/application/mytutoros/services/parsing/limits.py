"""Hard safety ceilings for document parsing (audit F1).

These are deployment-level safety limits, not user-facing settings: they bound
the resources one parse can consume regardless of which engine is selected.
Each limit has an environment override, read live so operators (and tests) can
change it without restarting or editing runtime settings.

Defaults are deliberately conservative:

* ``PLATFORM_PARSE_DEADLINE_SECONDS`` — 300 s per document.
* ``PLATFORM_PARSE_MAX_INPUT_BYTES`` — 64 MiB (well below the 200 MB upload cap
  in :class:`mytutoros.utils.document_validator.DocumentValidator`).
* ``PLATFORM_PARSE_MAX_PAGES`` — 500 pages for PDF inputs.
"""

from __future__ import annotations

import math
import os
from pathlib import Path

PARSE_DEADLINE_SECONDS_ENV = "PLATFORM_PARSE_DEADLINE_SECONDS"
PARSE_MAX_INPUT_BYTES_ENV = "PLATFORM_PARSE_MAX_INPUT_BYTES"
PARSE_MAX_PAGES_ENV = "PLATFORM_PARSE_MAX_PAGES"

DEFAULT_PARSE_DEADLINE_SECONDS = 300.0
DEFAULT_PARSE_MAX_INPUT_BYTES = 64 * 1024 * 1024
DEFAULT_PARSE_MAX_PAGES = 500


def _positive_float_env(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    if not math.isfinite(value) or value <= 0:
        return default
    return value


def _positive_int_env(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        return default
    return value if value > 0 else default


def parse_deadline_seconds() -> float:
    """Wall-clock budget for one document's engine call."""
    return _positive_float_env(PARSE_DEADLINE_SECONDS_ENV, DEFAULT_PARSE_DEADLINE_SECONDS)


def parse_max_input_bytes() -> int:
    """Largest input file (in bytes) the parse service will hand to an engine."""
    return _positive_int_env(PARSE_MAX_INPUT_BYTES_ENV, DEFAULT_PARSE_MAX_INPUT_BYTES)


def parse_max_pages() -> int:
    """Largest PDF page count the parse service will hand to an engine."""
    return _positive_int_env(PARSE_MAX_PAGES_ENV, DEFAULT_PARSE_MAX_PAGES)


def pdf_page_count(source_path: Path) -> int | None:
    """Count PDF pages with the already-locked PyMuPDF dependency.

    Returns ``None`` when the file cannot be opened as a PDF (corrupt,
    encrypted, not a PDF) or PyMuPDF is unavailable; callers then leave the
    refusal to the selected engine instead of masking its error.
    """
    try:
        import pymupdf
    except Exception:  # pragma: no cover - pymupdf is in the locked profile
        return None
    try:
        doc = pymupdf.open(str(source_path))
    except Exception:
        return None
    try:
        return int(doc.page_count)
    except Exception:
        return None
    finally:
        try:
            doc.close()
        except Exception:  # pragma: no cover - best-effort close
            pass


__all__ = [
    "DEFAULT_PARSE_DEADLINE_SECONDS",
    "DEFAULT_PARSE_MAX_INPUT_BYTES",
    "DEFAULT_PARSE_MAX_PAGES",
    "PARSE_DEADLINE_SECONDS_ENV",
    "PARSE_MAX_INPUT_BYTES_ENV",
    "PARSE_MAX_PAGES_ENV",
    "parse_deadline_seconds",
    "parse_max_input_bytes",
    "parse_max_pages",
    "pdf_page_count",
]
