"""Canonical path-containment helper.

Consolidates the three ``_safe_join`` variants (knowledge raw-dir join,
Obsidian vault join, attachment store join). ``safe_join`` is pure: it
resolves ``rel`` under ``root`` and returns ``None`` when the result escapes
``root`` — callers translate ``None`` into their own error (HTTPException
403, VaultError, or ValueError) to preserve prior behaviour.
"""

from __future__ import annotations

from pathlib import Path


def safe_join(root: Path, rel: str) -> Path | None:
    """Resolve *rel* under *root*; return ``None`` on escape.

    A leading ``/`` in *rel* is treated as vault/KB-root-relative (matching
    the Obsidian variant). Symlink escapes are caught because the candidate
    is fully resolved before the containment check.
    """
    root_resolved = Path(root).resolve()
    candidate = (root_resolved / str(rel).lstrip("/")).resolve()
    if candidate == root_resolved:
        return candidate
    if candidate.is_relative_to(root_resolved):
        return candidate
    return None


__all__ = ["safe_join"]
