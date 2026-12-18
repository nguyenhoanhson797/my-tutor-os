"""Backend option discovery — the synced model + reasoning-effort lists.

The /settings "Partners & Agents" page lets the user pick the model and
reasoning effort MyTutorOS drives each backend with. Those lists change over
time (vendors add/retire models), so this is read live, not hard-coded, and the
page's "sync" button just re-reads it:

* **Codex** publishes an authoritative, server-synced cache at
  ``$CODEX_HOME/models_cache.json`` (slugs + per-model reasoning levels) and the
  user's current default in ``config.toml`` — we read both. A machine that has
  never opened the Codex TUI has no cache; an explicit sync captures the same
  catalog from ``codex debug models`` (see ``codex_models``).
* **Claude Code** has no model-list CLI; its ``--model`` takes stable aliases
  (opus / sonnet / haiku) plus any full name, and ``--effort`` a fixed set — so
  we offer those as suggestions and the UI also allows a free-text model.
* **Antigravity CLI** prints the account's live catalog: ``agy models`` (or the
  same rows as JSON via ``--output-format json``), so the picker is its list.
* **Kimi CLI** has no model-list surface — free text only.
* **Grok CLI** keeps its account-specific CLI defaults, with free-text model
  and effort overrides (the human-readable ``grok models`` catalog is not parsed).
* **opencode / MiMo Code** enumerate ``provider/model`` slugs via their own
  ``<cli> models`` command (models.dev catalog); syncing re-runs it with
  ``--refresh``. Reasoning effort is their ``--variant`` scale.
* **Hermes Agent / OpenClaw / DeepSeek Harness** accept free-text model ids.
  Their official reasoning surfaces are exposed as curated suggestions while
  still allowing the underlying config to carry newer values.

Each backend kind maps to one options provider in ``_PROVIDERS`` — adding a
backend means adding a provider here, nothing else changes.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
import json
import logging
import os
from pathlib import Path
import re
from typing import Any

from mytutoros.services.subagent.process import (
    no_window_kwargs,
    not_found_detail,
    probe_version,
    resolve_cli_command,
    subprocess_env_with,
)
from mytutoros.services.subagent.registry import get_backend

logger = logging.getLogger(__name__)

# Claude Code: curated fallback used until a live ``/model`` sync populates the
# cache (see ``claude_models``). The aliases + ``[1m]`` variants mirror the
# ``/model`` picker (``fable`` is listed unavailable there, but the CLI accepts
# it, so it stays a suggestion); the UI also accepts a free-text model name.
_CLAUDE_MODELS = (
    ("opus", "Opus 4.8 · 1M context"),
    ("sonnet", "Sonnet 4.6"),
    ("sonnet[1m]", "Sonnet 4.6 · 1M context"),
    ("haiku", "Haiku 4.5"),
    ("fable", "Fable 5.1"),
    ("fable[1m]", "Fable 5.1 · 1M context"),
)
_CLAUDE_EFFORTS = ("low", "medium", "high", "xhigh", "max")

# Antigravity CLI: ``--effort`` accepts exactly these three.
_ANTIGRAVITY_EFFORTS = ("low", "medium", "high")

# Antigravity CLI: the model list is the CLI's own. ``agy models`` prints one
# ``<id>\t<label>`` row per model; ``agy --output-format json models`` returns
# the same rows as ``command.data.models[]`` (``id``/``label``). The flag is
# only accepted *before* the subcommand — trailing it is rejected — and older
# builds have no flag at all, so the JSON form is tried first and the plain
# table is the fallback.
_ANTIGRAVITY_MODELS_TIMEOUT = 30.0
# A one-column row is either an id (``gemini-3.7-flash-high``) or, on builds
# that print no id column, the display name ``--model`` accepts verbatim
# (``Gemini 3.5 Flash (Low)``). Anything else on screen is decoration.
_ANTIGRAVITY_ID = re.compile(r"^[a-z0-9][a-z0-9._-]*$")
_ANTIGRAVITY_NAMED = re.compile(r"^[A-Z][\w.+-]*(?: [\w.+-]+)* \([A-Za-z]+\)$")

# Codex: what the picker says when neither cache exists yet. A sync reads
# ``codex debug models`` and writes the product cache, so this is a state the
# user can leave, not a dead end.
_CODEX_MODELS_NOT_SYNCED = (
    "Codex has no model list on this machine yet — sync to read it from `codex debug models`."
)

# opencode family: ``--variant`` — provider-relative reasoning effort.
_OPENCODE_EFFORTS = ("minimal", "high", "max")

_HERMES_EFFORTS = (
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
)
_OPENCLAW_EFFORTS = ("off", "minimal", "low", "medium", "high", "xhigh")
_DEEPSEEK_HARNESS_EFFORTS = (
    "none",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
)


@dataclass(slots=True)
class ModelOption:
    slug: str
    display_name: str
    default_effort: str = ""
    efforts: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "slug": self.slug,
            "display_name": self.display_name,
            "default_effort": self.default_effort,
            "efforts": list(self.efforts),
        }


@dataclass(slots=True)
class BackendOptions:
    kind: str
    display_name: str
    available: bool
    version: str = ""
    default_model: str = ""
    models: list[ModelOption] = field(default_factory=list)
    # Effort scale when it isn't model-specific (Claude Code). For Codex the
    # per-model ``efforts`` are authoritative; this is a fallback/union.
    efforts: list[str] = field(default_factory=list)
    # Whether the UI should allow a free-text model (true when we can't fully
    # enumerate, e.g. Claude Code aliases + full names).
    allow_custom_model: bool = False
    # Freshness of a synced source, if any (Codex cache fetch time).
    synced_at: str = ""
    detail: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "display_name": self.display_name,
            "available": self.available,
            "version": self.version,
            "default_model": self.default_model,
            "models": [m.to_dict() for m in self.models],
            "efforts": list(self.efforts),
            "allow_custom_model": self.allow_custom_model,
            "synced_at": self.synced_at,
            "detail": self.detail,
        }


def _codex_home() -> Path:
    raw = os.environ.get("CODEX_HOME", "").strip()
    return Path(raw).expanduser() if raw else Path.home() / ".codex"


def _codex_default_model() -> str:
    """Read ``model = "..."`` from the user's Codex config.toml (best-effort)."""
    config = _codex_home() / "config.toml"
    try:
        text = config.read_text(encoding="utf-8")
    except Exception:
        return ""
    # The default model is the top-level ``model = "..."`` (ignore nested
    # ``[profiles.*] model`` by matching only a line-start assignment).
    match = re.search(r'(?m)^\s*model\s*=\s*"([^"]+)"', text)
    return match.group(1) if match else ""


async def _claude_options() -> BackendOptions:
    from mytutoros.services.subagent.claude_models import (
        CLAUDE_MODELS_FALLBACK_DETAIL,
        load_cached_claude_models,
    )

    backend = get_backend("claude_code")
    ok, text = await probe_version([backend.cli_command, "--version"]) if backend else (False, "")
    # Prefer a live-synced catalog (scraped from ``/model``); fall back to the
    # curated aliases until the user syncs — and say so, since the fallback is
    # suggestions, not a captured catalog.
    cached, synced_at = load_cached_claude_models()
    pairs = [(m["slug"], m["display_name"]) for m in cached] or list(_CLAUDE_MODELS)
    if not ok:
        detail = text or "claude CLI not found on PATH"
    elif not cached:
        detail = CLAUDE_MODELS_FALLBACK_DETAIL
    else:
        detail = ""
    return BackendOptions(
        kind="claude_code",
        display_name="Claude Code",
        available=ok,
        version=text if ok else "",
        default_model="",
        models=[
            ModelOption(slug=slug, display_name=name, efforts=list(_CLAUDE_EFFORTS))
            for slug, name in pairs
        ],
        efforts=list(_CLAUDE_EFFORTS),
        allow_custom_model=True,
        synced_at=synced_at,
        detail=detail,
    )


async def _codex_options() -> BackendOptions:
    from mytutoros.services.subagent.codex_models import load_codex_models

    backend = get_backend("codex")
    ok, version = (
        await probe_version([backend.cli_command, "--version"]) if backend else (False, "")
    )
    # Codex's own cache when its app-server wrote one, else our snapshot from
    # ``codex debug models`` — see ``codex_models`` for the precedence.
    rows, synced_at = load_codex_models()
    models = [
        ModelOption(
            slug=row["slug"],
            display_name=row["display_name"],
            default_effort=row["default_effort"],
            efforts=list(row["efforts"]),
        )
        for row in rows
    ]
    if not ok:
        detail = version or "codex CLI not found on PATH"
    elif not models:
        detail = _CODEX_MODELS_NOT_SYNCED
    else:
        detail = ""
    return BackendOptions(
        kind="codex",
        display_name="Codex",
        available=ok,
        version=version if ok else "",
        default_model=_codex_default_model(),
        models=models,
        efforts=["none", "minimal", "low", "medium", "high", "xhigh"],
        allow_custom_model=True,
        synced_at=synced_at,
        detail=detail,
    )


async def _probe(kind: str) -> tuple[bool, str]:
    backend = get_backend(kind)
    if backend is None:
        return False, ""
    return await probe_version([backend.cli_command, "--version"])


def _first_line(text: str) -> str:
    return next((line.strip() for line in text.splitlines() if line.strip()), "")


def _antigravity_models_from_json(text: str) -> list[ModelOption] | None:
    """Models from the ``--output-format json`` envelope, or ``None`` if it isn't one."""
    try:
        payload = json.loads(text)
    except (json.JSONDecodeError, ValueError):
        return None
    if not isinstance(payload, dict):
        return None
    command = payload.get("command")
    data = command.get("data") if isinstance(command, dict) else None
    rows = data.get("models") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return None
    models: list[ModelOption] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        slug = str(row.get("id") or "").strip()
        if not slug:
            continue
        models.append(
            ModelOption(
                slug=slug,
                display_name=str(row.get("label") or slug),
                efforts=list(_ANTIGRAVITY_EFFORTS),
            )
        )
    return models


def _parse_antigravity_models(text: str) -> list[ModelOption] | None:
    """Parse ``agy models`` output — the JSON envelope, else the plain table.

    Returns ``None`` when the text carries no model list at all, so the caller
    can report the CLI's own words rather than claim the account has none.
    """
    from_json = _antigravity_models_from_json(text)
    if from_json is not None:
        return from_json
    models: list[ModelOption] = []
    seen: set[str] = set()
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        slug, _, label = line.partition("\t")
        slug, label = slug.strip(), label.strip()
        if not slug or slug in seen:
            continue
        if label:
            if not _ANTIGRAVITY_ID.match(slug):
                continue
        elif not (_ANTIGRAVITY_ID.match(slug) or _ANTIGRAVITY_NAMED.match(slug)):
            continue
        seen.add(slug)
        models.append(
            ModelOption(
                slug=slug,
                display_name=label or slug,
                efforts=list(_ANTIGRAVITY_EFFORTS),
            )
        )
    return models or None


async def _run_antigravity_models(cli: str, *, json_output: bool = True) -> tuple[str, str, int]:
    """Run ``agy models`` (or its JSON form); return ``(stdout, stderr, code)``."""
    args = [cli, "--output-format", "json", "models"] if json_output else [cli, "models"]
    cmd = resolve_cli_command(args)
    try:
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            # Item 494 (audit F2 successor S1): allowlisted child env; no CLI-specific vars needed
            # for `agy models` (the installer dirs are resolved by the parent's PATH lookup).
            env=subprocess_env_with(()),
            **no_window_kwargs(),
        )
    except FileNotFoundError:
        return "", f"{cli} CLI not found on PATH", 127
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("failed to run %s models", cli, exc_info=True)
        return "", str(exc), 1
    try:
        out, err = await asyncio.wait_for(
            process.communicate(), timeout=_ANTIGRAVITY_MODELS_TIMEOUT
        )
    except (TimeoutError, asyncio.TimeoutError):
        process.kill()
        await process.wait()
        return "", f"{cli} models timed out", 1
    return (
        (out or b"").decode("utf-8", "replace"),
        (err or b"").decode("utf-8", "replace"),
        process.returncode if process.returncode is not None else 1,
    )


async def _antigravity_models(cli: str) -> tuple[list[ModelOption], str]:
    """Live model list from the CLI, plus the reason when there isn't one."""
    detail = ""
    for json_output in (True, False):
        stdout, stderr, code = await _run_antigravity_models(cli, json_output=json_output)
        if code == 127:  # not installed; the caller already reports that
            return [], _first_line(stderr)
        models = _parse_antigravity_models(stdout)
        if models:
            return models, ""
        if models == []:
            return [], "agy listed no models for this account"
        # No list in this form: a build without the JSON flag is retried as the
        # plain table, and only then does its own message become the reason.
        detail = _first_line(stderr) or _first_line(stdout) or f"agy models exited {code}"
    return [], detail


async def _antigravity_options() -> BackendOptions:
    from mytutoros.services.subagent.antigravity import (
        _NOT_FOUND_DETAIL as _ANTIGRAVITY_NOT_FOUND,
    )

    backend = get_backend("antigravity")
    cli = backend.cli_command if backend else "agy"
    ok, version = await _probe("antigravity")
    models: list[ModelOption] = []
    detail = not_found_detail(version, _ANTIGRAVITY_NOT_FOUND) if not ok else ""
    if ok:
        # The slugs move with the Gemini releases behind them, so they are read
        # from the CLI every time; a probe that fails says why in ``detail``
        # and leaves free-text entry available.
        models, detail = await _antigravity_models(cli)
    return BackendOptions(
        kind="antigravity",
        display_name="Antigravity CLI",
        available=ok,
        version=version if ok else "",
        models=models,
        efforts=list(_ANTIGRAVITY_EFFORTS),
        allow_custom_model=True,
        detail=detail,
    )


async def _kimi_options() -> BackendOptions:
    ok, version = await _probe("kimi")
    return BackendOptions(
        kind="kimi",
        display_name="Kimi CLI",
        available=ok,
        version=version if ok else "",
        models=[],  # no model-list surface; free text only
        efforts=[],
        allow_custom_model=True,
        detail="" if ok else (version or "kimi CLI not found on PATH"),
    )


async def _grok_options() -> BackendOptions:
    backend = get_backend("grok")
    detected = await backend.detect() if backend else None
    return BackendOptions(
        kind="grok",
        display_name="Grok CLI",
        available=detected.available if detected else False,
        version=detected.version if detected else "",
        # `grok models` is human-readable and account-specific. Keep the CLI
        # default or accept a model/effort the operator has verified there.
        models=[],
        efforts=[],
        allow_custom_model=True,
        detail=detected.detail if detected else "Grok CLI backend unavailable",
    )


async def _list_cli_models(cli_command: str, *, refresh: bool = False) -> list[ModelOption]:
    """Parse ``<cli> models`` output — one ``provider/model`` slug per line."""
    cmd = [cli_command, "models"]
    if refresh:
        cmd.append("--refresh")
    cmd = resolve_cli_command(cmd)
    try:
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            # Item 494 (audit F2 successor S1): allowlisted child env for the opencode/MiMo model
            # list. Its own config dir comes from the CLI defaults under the inherited HOME/USERPROFILE,
            # so no prefix var is needed here.
            env=subprocess_env_with(()),
            **no_window_kwargs(),
        )
        out, _ = await asyncio.wait_for(process.communicate(), timeout=60.0 if refresh else 20.0)
    except FileNotFoundError:
        return []
    except (TimeoutError, asyncio.TimeoutError):
        return []
    except Exception:  # pragma: no cover - defensive
        logger.warning("failed to enumerate %s models", cli_command, exc_info=True)
        return []
    models: list[ModelOption] = []
    for raw in (out or b"").decode("utf-8", "replace").splitlines():
        slug = raw.strip()
        # Slugs are provider/model tokens; anything with spaces is decoration.
        if not slug or "/" not in slug or " " in slug:
            continue
        models.append(ModelOption(slug=slug, display_name=slug, efforts=list(_OPENCODE_EFFORTS)))
    return models


async def _opencode_family_options(
    kind: str, display_name: str, *, refresh: bool = False
) -> BackendOptions:
    backend = get_backend(kind)
    cli = backend.cli_command if backend else kind
    ok, version = await _probe(kind)
    models = await _list_cli_models(cli, refresh=refresh) if ok else []
    return BackendOptions(
        kind=kind,
        display_name=display_name,
        available=ok,
        version=version if ok else "",
        models=models,
        efforts=list(_OPENCODE_EFFORTS),
        allow_custom_model=True,
        detail="" if ok else (version or f"{cli} CLI not found on PATH"),
    )


async def _opencode_options(*, refresh: bool = False) -> BackendOptions:
    return await _opencode_family_options("opencode", "opencode", refresh=refresh)


async def _mimo_options(*, refresh: bool = False) -> BackendOptions:
    return await _opencode_family_options("mimo", "MiMo Code", refresh=refresh)


async def _free_text_options(
    kind: str, display_name: str, efforts: tuple[str, ...]
) -> BackendOptions:
    backend = get_backend(kind)
    ok, version = await _probe(kind)
    sdk_available = False
    if kind == "deepseek_harness" and not ok:
        from mytutoros.services.subagent.deepseek_harness import _sdk_available

        sdk_available = _sdk_available()
    available = ok or sdk_available
    cli = backend.cli_command if backend else kind
    return BackendOptions(
        kind=kind,
        display_name=display_name,
        available=available,
        version=version if ok else ("Python SDK" if sdk_available else ""),
        models=[],
        efforts=list(efforts),
        allow_custom_model=True,
        detail="" if available else not_found_detail(version, f"{cli} CLI not found on PATH"),
    )


async def _hermes_options() -> BackendOptions:
    return await _free_text_options("hermes", "Hermes Agent", _HERMES_EFFORTS)


async def _hermes_remote_options() -> BackendOptions:
    backend = get_backend("hermes_remote")
    detected = await backend.detect() if backend else None
    return BackendOptions(
        kind="hermes_remote",
        display_name="Hermes Agent (remote)",
        available=detected.available if detected else False,
        version=detected.version if detected else "",
        models=[],
        efforts=list(_HERMES_EFFORTS),
        allow_custom_model=True,
        detail=detected.detail if detected else "incompatible",
    )


async def _openclaw_options() -> BackendOptions:
    return await _free_text_options("openclaw", "OpenClaw", _OPENCLAW_EFFORTS)


async def _deepseek_harness_options() -> BackendOptions:
    return await _free_text_options(
        "deepseek_harness", "DeepSeek Harness", _DEEPSEEK_HARNESS_EFFORTS
    )


# One provider per backend kind — the discovery order is the settings order.
_PROVIDERS: dict[str, Callable[..., Awaitable[BackendOptions]]] = {
    "claude_code": _claude_options,
    "codex": _codex_options,
    "grok": _grok_options,
    "antigravity": _antigravity_options,
    "kimi": _kimi_options,
    "opencode": _opencode_options,
    "mimo": _mimo_options,
    "hermes": _hermes_options,
    "hermes_remote": _hermes_remote_options,
    "openclaw": _openclaw_options,
    "deepseek_harness": _deepseek_harness_options,
}


async def list_backend_options() -> list[BackendOptions]:
    """Synced model/effort options for every backend (the /settings sync source)."""
    results = await asyncio.gather(*(provider() for provider in _PROVIDERS.values()))
    return list(results)


async def sync_backend_options(kind: str) -> BackendOptions:
    """Refresh and return one backend's options (the /settings "sync" action).

    Claude Code has no machine-readable catalog, so we actively scrape its
    ``/model`` TUI and cache the result. Codex's own cache is read when present,
    and a sync captures the catalog from ``codex debug models`` for a machine
    that has none. The opencode family re-runs ``models --refresh``; Antigravity
    is re-read from ``agy models`` on every options call, so its sync is the
    same live read. The rest have nothing external to refresh.
    """
    if kind == "claude_code":
        from mytutoros.services.subagent.claude_models import sync_claude_models

        await sync_claude_models()  # writes the cache that _claude_options reads
        return await _claude_options()
    if kind == "codex":
        from mytutoros.services.subagent.codex_models import sync_codex_models

        _, _, reason = await sync_codex_models()  # writes the cache _codex_options reads
        options = await _codex_options()
        if reason:
            # Keep the CLI's own words: a sync that captured nothing must not
            # look like the list it was trying to replace.
            options.detail = reason
        return options
    if kind in ("opencode", "mimo"):
        return await _PROVIDERS[kind](refresh=True)
    provider = _PROVIDERS.get(kind, _codex_options)
    return await provider()


__all__ = [
    "BackendOptions",
    "ModelOption",
    "list_backend_options",
    "sync_backend_options",
]
