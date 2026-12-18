"""Sync Codex's model catalog from the CLI itself.

Codex keeps an account-scoped catalog at ``$CODEX_HOME/models_cache.json``, but
a machine that never opened its TUI has none — the picker was empty with no way
in the product to fill it. ``codex debug models`` prints the same catalog as
JSON on every platform, so an explicit sync captures it into
``data/user/settings/codex_models_cache.json`` (the mirror of Claude's cache)
and the options endpoint reads whichever source has models.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
from typing import Any

from mytutoros.services.path_service import get_path_service
from mytutoros.services.subagent.process import (
    no_window_kwargs,
    resolve_cli_command,
    subprocess_env_with,
)

logger = logging.getLogger(__name__)

_CACHE_FILE = "codex_models_cache.json"
_CAPTURE_TIMEOUT = 45.0


def _cache_path():
    return get_path_service().get_settings_file(_CACHE_FILE)


def codex_home() -> Path:
    raw = os.environ.get("CODEX_HOME", "").strip()
    return Path(raw).expanduser() if raw else Path.home() / ".codex"


def parse_catalog(payload: Any) -> list[dict[str, Any]]:
    """Read a Codex catalog into the model dicts the picker uses.

    Accepts Codex's own shape and the same fields already normalized in our
    snapshot. Rows the CLI hides (``visibility`` other than ``list``) are its
    internal entries, such as the auto-review model, and are dropped.
    """
    if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
        return []
    models: list[dict[str, Any]] = []
    for row in payload["models"]:
        if not isinstance(row, dict) or not row.get("slug"):
            continue
        visibility = row.get("visibility")
        if isinstance(visibility, str) and visibility and visibility != "list":
            continue
        efforts = row.get("efforts")
        if not isinstance(efforts, list):
            efforts = [
                str(level.get("effort"))
                for level in row.get("supported_reasoning_levels", [])
                if isinstance(level, dict) and level.get("effort")
            ]
        models.append(
            {
                "slug": str(row["slug"]),
                "display_name": str(row.get("display_name") or row["slug"]),
                "default_effort": str(
                    row.get("default_effort") or row.get("default_reasoning_level") or ""
                ),
                "efforts": [str(level) for level in efforts],
            }
        )
    return models


def _read(path: Path) -> tuple[list[dict[str, Any]], str]:
    if not path.exists():
        return [], ""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        logger.warning("failed to read %s; ignoring", path, exc_info=True)
        return [], ""
    return parse_catalog(data), str(data.get("fetched_at") or "")


def load_codex_models() -> tuple[list[dict[str, Any]], str]:
    """Codex's own cache when its app-server wrote one, else our snapshot."""
    rows, synced_at = _read(codex_home() / "models_cache.json")
    return (rows, synced_at) if rows else _read(_cache_path())


def _write_cache(models: list[dict[str, Any]], fetched_at: str) -> None:
    path = _cache_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"fetched_at": fetched_at, "models": models}
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


async def _run_debug_models(cli: str) -> tuple[str, str, int]:
    """Run ``<cli> debug models``; return ``(stdout, stderr, code)``."""
    cmd = resolve_cli_command([cli, "debug", "models"])
    try:
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            # Item 494 (audit F2 successor S1): allowlisted child env, not the whole API process.
            # CODEX_HOME is named here because it is this CLI's own config dir, resolved by the
            # parent (codex_home()); no other backend gets it.
            env=subprocess_env_with(("CODEX_HOME",)),
            **no_window_kwargs(),
        )
    except FileNotFoundError:
        return "", f"{cli} CLI not found on PATH", 127
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("failed to run %s debug models", cli, exc_info=True)
        return "", str(exc), 1
    try:
        out, err = await asyncio.wait_for(process.communicate(), timeout=_CAPTURE_TIMEOUT)
    except (TimeoutError, asyncio.TimeoutError):
        process.kill()
        await process.wait()
        return "", f"{cli} debug models timed out", 1
    return (
        (out or b"").decode("utf-8", "replace"),
        (err or b"").decode("utf-8", "replace"),
        process.returncode if process.returncode is not None else 1,
    )


async def sync_codex_models() -> tuple[list[dict[str, Any]], str, str]:
    """Capture the CLI's catalog, cache it, return ``(models, fetched_at, reason)``.

    ``reason`` is empty on success, else the CLI's own first line, so a sync
    that captured nothing can say why instead of repeating the same list.
    """
    from mytutoros.services.subagent.registry import get_backend

    backend = get_backend("codex")
    cli = backend.cli_command if backend else "codex"
    stdout, stderr, code = await _run_debug_models(cli)
    try:
        payload = json.loads(stdout)
    except (json.JSONDecodeError, ValueError):
        payload = None
    models = parse_catalog(payload)
    if not models:
        reason = next((line.strip() for line in stderr.splitlines() if line.strip()), "")
        reason = reason or f"{cli} debug models returned no model list (exit {code})"
        logger.warning("codex model sync failed: %s", reason)
        return [], "", reason
    fetched_at = datetime.now(timezone.utc).isoformat()
    # Only what a picker needs: the CLI payload also carries per-model prompt
    # text and tool config, which never belongs in a settings cache.
    _write_cache(models, fetched_at)
    return models, fetched_at, ""


__all__ = ["codex_home", "load_codex_models", "parse_catalog", "sync_codex_models"]
