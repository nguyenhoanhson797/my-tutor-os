"""Detect the own-account agent backends: installed, signed in, native models.

0.0.8 lets a learner run the tutor on an AI subscription they already pay for
(Claude, Codex, Antigravity, opencode) instead of entering a provider key. This
module answers the three questions the settings page and the picker need, and
nothing else: is the CLI here, is its own account signed in, and which models
does it itself list.

Hard rules, from the design (docs/design/83-own-account-agent-backends-0.0.8.md):

* The signed-in answer comes from the tool's **own status command**. No token,
  cookie, key or auth file is opened, parsed, logged or returned here.
* The model list is read from the tool's **own non-interactive command**. There
  is no hand-maintained table: a backend that cannot list models says so
  (``reason = models_require_acp``) rather than showing a stale guess.
* The command runner is injectable, so tests never spawn a real CLI and never
  send a prompt to an agent.

Detection is not a licence. Each backend also carries a ``policy`` copied from
the terms review (docs/design/82): detecting a binary is allowed for all four,
but a ``blocked`` backend can never report ``available``, however healthy it is.

This is detection only. It starts no ACP session, routes no turn and writes
nothing to disk.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
import json
import logging
import os
from pathlib import Path
import re
import shutil
from typing import Any

logger = logging.getLogger(__name__)

# ``reason`` values in the wire contract. ``None`` means "nothing to report":
# the backend is installed, signed in where that is knowable, and its models are
# listed (or it is a backend that never lists them).
NOT_INSTALLED = "not_installed"
SIGNED_OUT = "signed_out"
MODELS_REQUIRE_ACP = "models_require_acp"
ERROR = "error"

# ``policy`` is a separate question from detection: detection answers "what is on
# this machine", policy answers "what may the tutor harness use". Vera's terms
# review (docs/design/82) sets the second, and it is not re-derived here.
POLICY_ALLOWED = "allowed"
POLICY_CONDITIONS = "conditions"
POLICY_PENDING = "pending"
POLICY_BLOCKED = "blocked"

# A probe that hangs is a failed probe. Version/status are cheap; the model
# commands may reach a catalog service (``codex debug models`` refreshes and
# ``opencode models`` reads models.dev), so they get a wider bound.
_VERSION_TIMEOUT_SECONDS = 10.0
_STATUS_TIMEOUT_SECONDS = 10.0
_MODELS_TIMEOUT_SECONDS = 30.0


# Where the four installers put their binary when it is not on the PATH the
# server process was started with (a desktop app launched from a shortcut, or a
# service with a minimal environment). ``shutil.which`` honours PATHEXT, so a
# Windows ``.cmd`` shim is found here exactly like a real executable.
def _known_install_dirs() -> list[str]:
    dirs = [Path.home() / ".local" / "bin"]
    appdata = os.environ.get("APPDATA", "").strip()
    if appdata:
        dirs.append(Path(appdata) / "npm")
    return [str(directory) for directory in dirs]


def find_binary(name: str, *, path: str | None = None) -> str | None:
    """Resolve a CLI on the caller's PATH, then in its known install directory."""
    found = shutil.which(name, path=path)
    if found:
        return found
    known = os.pathsep.join(_known_install_dirs())
    return shutil.which(name, path=known) if known else None


@dataclass(frozen=True, slots=True)
class CommandOutput:
    """What one probe command produced.

    ``ran`` is false only when the binary could not be found or spawned, which
    is how "not installed" is distinguished from "ran and failed". ``output``
    is stdout and stderr combined, already bounded by the process's own exit.
    """

    ran: bool
    returncode: int = -1
    output: str = ""

    @property
    def ok(self) -> bool:
        return self.ran and self.returncode == 0


# The one seam tests replace: (argv, timeout) -> what the process wrote.
CommandRunner = Callable[[Sequence[str], float], Awaitable[CommandOutput]]


async def run_command(command: Sequence[str], timeout: float) -> CommandOutput:
    """Run one read-only probe command and capture its combined output."""
    binary = find_binary(command[0])
    if binary is None:
        return CommandOutput(ran=False)
    try:
        process = await asyncio.create_subprocess_exec(
            binary,
            *command[1:],
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
    except (OSError, ValueError) as exc:
        # A path that exists but cannot be executed is not "installed and
        # healthy"; report it as not run, never as a version.
        logger.warning("%s probe could not start: %s", command[0], type(exc).__name__)
        return CommandOutput(ran=False)
    try:
        output, _ = await asyncio.wait_for(process.communicate(), timeout=timeout)
    except (TimeoutError, asyncio.TimeoutError):
        process.kill()
        await process.wait()
        return CommandOutput(ran=True, returncode=-1, output="probe timed out")
    return CommandOutput(
        ran=True,
        returncode=process.returncode if process.returncode is not None else -1,
        output=(output or b"").decode("utf-8", "replace").strip(),
    )


@dataclass(frozen=True, slots=True)
class BackendSpec:
    """One backend's detection surface, declaratively.

    ``kind`` names the existing driver in ``services.subagent.registry`` so the
    binary name is not written down twice. ``models_args`` is present only when
    the tool has a non-interactive model list; ``unlisted_reason`` explains the
    empty list when it does not.

    ``policy`` is the product answer, not a probe result: a backend can be
    installed, signed in and still refuse to be used by this harness.
    """

    id: str
    label: str
    kind: str
    fallback_command: str
    mode: str  # "cli" or "acp", as in the design
    policy: str
    version_args: tuple[str, ...] = ("--version",)
    status_args: tuple[str, ...] | None = None
    models_args: tuple[str, ...] | None = None
    models_fallback_args: tuple[str, ...] | None = None
    unlisted_reason: str | None = None

    @property
    def cli_command(self) -> str:
        # Reuse the driver's own idea of its binary (including agy / claude /
        # codex), and fall back only if the driver is not registered.
        from mytutoros.services.subagent.registry import get_backend

        backend = get_backend(self.kind)
        return getattr(backend, "cli_command", "") or self.fallback_command


# Exactly four backends, in the order the contract lists them.
BACKEND_SPECS = (
    BackendSpec(
        id="claude",
        label="Claude Code",
        kind="claude_code",
        fallback_command="claude",
        mode="cli",
        # Allowed with conditions: the user's own installed binary and sign-in,
        # no token storage and no proxying.
        policy=POLICY_CONDITIONS,
        status_args=("auth", "status"),
        # No CLI model list. ``/model`` is a TUI screen and --model takes any
        # full name; an ACP session/new is the only machine-readable source.
        unlisted_reason=MODELS_REQUIRE_ACP,
    ),
    BackendSpec(
        id="codex",
        label="Codex",
        kind="codex",
        fallback_command="codex",
        mode="cli",
        # Pending OpenAI's confirmation for Sign in with ChatGPT; it must not
        # become the default backend while that is unanswered.
        policy=POLICY_PENDING,
        status_args=("login", "status"),
        models_args=("debug", "models"),
        # Without --bundled the command refreshes over the network; a refresh
        # that returns nothing is answered from the catalog shipped in the
        # binary, which is still the tool's own list (not ours).
        models_fallback_args=("debug", "models", "--bundled"),
    ),
    BackendSpec(
        id="antigravity",
        label="Antigravity CLI",
        kind="antigravity",
        fallback_command="agy",
        mode="acp",
        # Blocked for this harness: google-antigravity/antigravity-cli#1493
        # (answered 12 Nov, closed 17 Nov) permits interactive ACP only when a
        # human directly drives the session, and prohibits `agy acp` as a
        # backend worker inside a third-party agent harness. Detection is kept
        # so the answer stays honest; it can never become available.
        policy=POLICY_BLOCKED,
        # agy has no non-interactive account status (google-antigravity/
        # antigravity-cli#1069), so signed_in stays null unless its own status
        # command appears. No token file is read to fill the gap.
        unlisted_reason=MODELS_REQUIRE_ACP,
    ),
    BackendSpec(
        id="opencode",
        label="opencode",
        kind="opencode",
        fallback_command="opencode",
        mode="cli",
        # Allowed with conditions, per provider: Claude must go through the
        # Claude Agent provider and ChatGPT through Sign in with ChatGPT; no
        # shared keys, no resale.
        policy=POLICY_CONDITIONS,
        status_args=("auth", "list"),
        models_args=("models",),
    ),
)


@dataclass(slots=True)
class BackendHealth:
    """One backend as the wire contract describes it."""

    id: str
    label: str
    installed: bool
    version: str = ""
    signed_in: bool | None = None
    mode: str = "cli"
    policy: str = POLICY_ALLOWED
    available: bool = False
    models_source: str = "none"
    models: list[dict[str, str]] = field(default_factory=list)
    reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        # Key order follows the agreed contract; a consumer may rely on the
        # document, not on this order, but keeping it makes traces comparable.
        return {
            "id": self.id,
            "label": self.label,
            "installed": self.installed,
            "version": self.version,
            "signed_in": self.signed_in,
            "mode": self.mode,
            "policy": self.policy,
            "available": self.available,
            "models_source": self.models_source,
            "models": [dict(model) for model in self.models],
            "reason": self.reason,
        }


# ---- parsers ----------------------------------------------------------------

_VERSION = re.compile(r"\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)?")


def parse_version(text: str) -> str:
    """The first version-shaped token: ``2.1.332 (Claude Code)`` -> ``2.1.332``.

    The four tools prefix their banner differently (``codex-cli``, ``opencode
    v``), and the number is the only part that is stable across them.
    """
    for line in (text or "").splitlines():
        match = _VERSION.search(line)
        if match:
            return match.group(0)
    return ""


def _claude_signed_in(out: CommandOutput | None) -> bool | None:
    """``claude auth status`` prints one JSON object with ``loggedIn``."""
    if out is None or not out.ran:
        return None
    try:
        data = json.loads(out.output)
    except (ValueError, TypeError):
        return None
    value = data.get("loggedIn") if isinstance(data, dict) else None
    return value if isinstance(value, bool) else None


def _codex_signed_in(out: CommandOutput | None) -> bool | None:
    """``codex login status`` says either "Not logged in" or who is logged in."""
    if out is None or not out.ran:
        return None
    text = out.output.lower()
    if "not logged in" in text:
        return False
    if out.ok and "logged in" in text:
        return True
    return None


def _opencode_signed_in(out: CommandOutput | None) -> bool | None:
    """``opencode auth list`` prints one provider row per configured credential.

    The last column is the source (``stored`` or ``environment``). No rows means
    nothing is configured, which is signed out rather than unknown.
    """
    if out is None or not out.ok:
        return None
    rows = [line for line in out.output.splitlines() if line.strip()]
    if not rows:
        return False
    for line in rows:
        if "no credentials" in line.lower():
            return False
        if line.split()[-1].lower() in ("stored", "environment"):
            return True
    return False


_SIGNED_IN_READERS: dict[str, Callable[[CommandOutput | None], bool | None]] = {
    "claude": _claude_signed_in,
    "codex": _codex_signed_in,
    "opencode": _opencode_signed_in,
}


def _codex_models(out: CommandOutput) -> list[dict[str, str]] | None:
    """``codex debug models`` prints ``{"models":[{slug, display_name, ...}]}``.

    Only entries the catalog marks ``visibility: "list"`` are offered. Hidden
    ones (``codex-auto-review`` today) are installed for internal use and are
    not picker choices. An entry with no visibility field predates the field
    and stays visible.
    """
    if not out.ok:
        return None
    try:
        data = json.loads(out.output)
    except (ValueError, TypeError):
        return None
    entries = data.get("models") if isinstance(data, dict) else None
    if not isinstance(entries, list):
        return None
    models: list[dict[str, str]] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        visibility = str(entry.get("visibility") or "list").strip().lower()
        if visibility != "list":
            continue
        slug = str(entry.get("slug") or "").strip()
        if not slug:
            continue
        label = str(entry.get("display_name") or "").strip() or slug
        models.append({"id": slug, "label": label})
    return models


def _opencode_models(out: CommandOutput) -> list[dict[str, str]] | None:
    """``opencode models`` prints one ``provider/model`` slug per line."""
    if not out.ok:
        return None
    models: list[dict[str, str]] = []
    for line in out.output.splitlines():
        slug = line.strip()
        # Slugs are provider/model tokens; any line with spaces is decoration.
        if not slug or "/" not in slug or any(char.isspace() for char in slug):
            continue
        models.append({"id": slug, "label": slug})
    return models


_MODEL_PARSERS: dict[str, Callable[[CommandOutput], list[dict[str, str]] | None]] = {
    "codex": _codex_models,
    "opencode": _opencode_models,
}


# ---- probing ----------------------------------------------------------------


async def _read_status(spec: BackendSpec, runner: CommandRunner) -> CommandOutput | None:
    if spec.status_args is None:
        return None
    return await runner((spec.cli_command, *spec.status_args), _STATUS_TIMEOUT_SECONDS)


async def _read_models(
    spec: BackendSpec, runner: CommandRunner
) -> tuple[list[dict[str, str]], str, bool]:
    """Return ``(models, models_source, failed)`` for one backend."""
    if spec.models_args is None or spec.id not in _MODEL_PARSERS:
        return [], "none", False
    parser = _MODEL_PARSERS[spec.id]
    out = await runner((spec.cli_command, *spec.models_args), _MODELS_TIMEOUT_SECONDS)
    models = parser(out) if out.ok else None
    # An empty list is not an answer: the plain Codex command refreshes over the
    # network and can succeed with {"models":[]}. The bundled catalog is still
    # the tool's own list, so it is tried when parsing failed OR found nothing.
    if not models and spec.models_fallback_args:
        fallback = await runner(
            (spec.cli_command, *spec.models_fallback_args), _MODELS_TIMEOUT_SECONDS
        )
        if fallback.ok:
            fallback_models = parser(fallback)
            if fallback_models is not None:
                models = fallback_models
    if models is None:
        return [], "none", True
    return models, "cli", False


async def probe_backend(spec: BackendSpec, runner: CommandRunner) -> BackendHealth:
    """Detect one backend. Never raises for an ordinary tool failure."""
    version_out = await runner((spec.cli_command, *spec.version_args), _VERSION_TIMEOUT_SECONDS)
    if not version_out.ran:
        return BackendHealth(
            id=spec.id,
            label=spec.label,
            installed=False,
            mode=spec.mode,
            policy=spec.policy,
            reason=NOT_INSTALLED,
        )

    # Status and models are independent, so they run together: one slow model
    # catalog must not delay the signed-in answer.
    status_out, model_state = await asyncio.gather(
        _read_status(spec, runner),
        _read_models(spec, runner),
    )
    reader = _SIGNED_IN_READERS.get(spec.id)
    signed_in = reader(status_out) if reader is not None else None
    models, models_source, models_failed = model_state

    if signed_in is False:
        reason: str | None = SIGNED_OUT
    elif models_failed:
        reason = ERROR
    else:
        reason = spec.unlisted_reason

    return BackendHealth(
        id=spec.id,
        label=spec.label,
        installed=True,
        version=parse_version(version_out.output),
        signed_in=signed_in,
        mode=spec.mode,
        policy=spec.policy,
        # A turn cannot run without an account whose status we can see is
        # signed out. Unknown (null) is not a refusal: the CLI may still hold a
        # credential we are not allowed to read. A blocked policy always wins:
        # detection may say the binary works, but this harness may not use it.
        available=signed_in is not False and spec.policy != POLICY_BLOCKED,
        models_source=models_source,
        models=models,
        reason=reason,
    )


# Why a detected backend may still not be offered as the tutor's backend. These
# are the save/selection answers on top of detection: ``not_available`` mirrors
# ``available: false``, and the policy reasons name the terms verdict (docs/
# design/82) that refused it.
SELECT_NOT_AVAILABLE = "not_available"
SELECT_SIGN_IN_UNKNOWN = "sign_in_unknown"
SELECT_POLICY_PENDING = "policy_pending"
SELECT_POLICY_BLOCKED = "policy_blocked"
# opencode's own terms verdict is "allowed with conditions, per provider", and
# the per-provider guard (Claude via Claude Agent, ChatGPT via Sign in with
# ChatGPT) is not built yet. Until it can tell which upstream path a model
# would use, the backend stays unselectable — the review's "if the guard cannot
# tell, default the opencode backend off".
SELECT_PROVIDER_GUARD = "provider_guard"


def selectable_for_tutor(health: BackendHealth) -> tuple[bool, str | None]:
    """Whether this detected backend may be chosen as the tutor's backend.

    Detection says what is here; the terms verdict says what this harness may
    use. The verdict is answered first — a blocked or pending backend refuses
    for its policy even while its binary is unhealthy — then the health
    questions: the binary must be installed and its own status command must
    confirm it is signed in (an unknown sign-in is not a confirmation). Policy
    is applied here and never derived from a probe, so a healthy but pending or
    blocked backend stays unselectable.
    """
    if health.policy == POLICY_PENDING:
        return False, SELECT_POLICY_PENDING
    if health.policy != POLICY_CONDITIONS and health.policy != POLICY_ALLOWED:
        return False, SELECT_POLICY_BLOCKED
    if health.id == "opencode":
        return False, SELECT_PROVIDER_GUARD
    if not health.installed or not health.available:
        return False, SELECT_NOT_AVAILABLE
    if health.signed_in is not True:
        return False, SELECT_SIGN_IN_UNKNOWN
    return True, None


async def probe_backends(*, runner: CommandRunner | None = None) -> list[BackendHealth]:
    """Probe exactly the four own-account backends, in contract order."""
    run = runner or run_command
    results = await asyncio.gather(
        *(probe_backend(spec, run) for spec in BACKEND_SPECS),
        return_exceptions=True,
    )
    health: list[BackendHealth] = []
    for spec, result in zip(BACKEND_SPECS, results, strict=True):
        if isinstance(result, BackendHealth):
            health.append(result)
            continue
        # Defensive: an unexpected failure is reported per backend so one bad
        # tool cannot blank the whole list. Only the class is logged: probe
        # output may contain account details we must not copy into logs.
        logger.warning("backend probe failed for %s: %s", spec.id, type(result).__name__)
        health.append(
            BackendHealth(
                id=spec.id,
                label=spec.label,
                installed=False,
                mode=spec.mode,
                policy=spec.policy,
                reason=ERROR,
            )
        )
    return health


__all__ = [
    "BACKEND_SPECS",
    "BackendHealth",
    "BackendSpec",
    "CommandOutput",
    "CommandRunner",
    "ERROR",
    "MODELS_REQUIRE_ACP",
    "NOT_INSTALLED",
    "POLICY_ALLOWED",
    "POLICY_BLOCKED",
    "POLICY_CONDITIONS",
    "POLICY_PENDING",
    "SELECT_NOT_AVAILABLE",
    "SELECT_POLICY_BLOCKED",
    "SELECT_POLICY_PENDING",
    "SELECT_PROVIDER_GUARD",
    "SELECT_SIGN_IN_UNKNOWN",
    "SIGNED_OUT",
    "find_binary",
    "parse_version",
    "probe_backend",
    "probe_backends",
    "run_command",
    "selectable_for_tutor",
]
