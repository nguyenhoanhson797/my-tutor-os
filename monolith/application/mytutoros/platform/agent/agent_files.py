"""Built-in AGENT.md files: one validated definition per sub-agent.

A sub-agent is a Markdown file with a small YAML frontmatter block and a body that is its system
prompt and workflow. The frontmatter is the part the server enforces (name, description, tools,
skills, modes, budget); the body is text the model reads. Unknown fields, unknown tools and a
name that disagrees with its directory are refused, so a typo cannot silently change what runs.

The files are compiled into the deepagents ``SubAgent`` dict in ``build_subagents``; the wrapped
tools are bound there because they need the run's host, names and authorization. Nothing here
imports the runner, so the validator can be tested on its own.
"""

from dataclasses import dataclass
from dataclasses import field as dataclass_field
from functools import lru_cache
from pathlib import Path
import re
from typing import Iterable, Mapping

import yaml

from mytutoros.platform.errors import PlatformError

from . import agent_params, modes

BUILTIN_AGENTS_ROOT = Path(__file__).resolve().parent / "agents"
FRONTMATTER_FIELDS = frozenset(
    {"name", "description", "model", "params", "tools", "skills", "modes", "budget"}
)
BUDGET_FIELDS = frozenset({"steps", "tokens"})
MAX_DESCRIPTION_CHARS = 200
MAX_PROMPT_CHARS = 8_000
MAX_TOOLS = 8
MAX_SKILLS = 8
MAX_MODEL_CHARS = 200
MAX_PARAMS_KEYS = 8
MAX_BUDGET_STEPS = 1_000
MAX_BUDGET_TOKENS = 1_000_000

NAME_PATTERN = "^[a-z][a-z0-9-]{1,39}$"
_NAME = re.compile(NAME_PATTERN)
_FRONTMATTER = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.DOTALL)


class AgentFileError(ValueError):
    """An AGENT.md file is missing, malformed or asks for something we do not grant."""


@dataclass(frozen=True)
class AgentDefinition:
    """One parsed AGENT.md. ``tools`` are requested, not granted; the caller intersects."""

    name: str
    description: str
    system_prompt: str
    tools: frozenset[str]
    skills: tuple[str, ...]
    modes: tuple[str, ...]
    budget: Mapping[str, int]
    source: Path
    #: ``inherit`` (the default) or a wire model name served by the sub-agent's binding.
    model: str = "inherit"
    #: Validated memo §4.2 sampling parameters declared by the document (never a secret).
    params: Mapping[str, object] = dataclass_field(default_factory=dict)


def _label(path: Path) -> str:
    return f"{path.parent.name}/{path.name}"


def _fail(label: str, message: str) -> AgentFileError:
    return AgentFileError(f"{label}: {message}")


def _mapping(label: str, value, field: str) -> dict:
    if not isinstance(value, dict):
        raise _fail(label, f"{field} must be a mapping")
    for key in value:
        if not isinstance(key, str):
            raise _fail(label, f"{field} has a non-string key")
    return value


def _string(label: str, value, field: str, *, limit: int) -> str:
    if not isinstance(value, str) or not value.strip():
        raise _fail(label, f"{field} must be a non-empty string")
    cleaned = value.strip()
    if len(cleaned) > limit:
        raise _fail(label, f"{field} is longer than {limit} characters")
    return cleaned


def _string_list(label: str, value, field: str, *, limit: int) -> tuple[str, ...]:
    if value is None:
        return ()
    if not isinstance(value, list):
        raise _fail(label, f"{field} must be a list")
    if len(value) > limit:
        raise _fail(label, f"{field} has more than {limit} entries")
    out = []
    for item in value:
        if not isinstance(item, str) or not item.strip():
            raise _fail(label, f"{field} entries must be non-empty strings")
        cleaned = item.strip()
        if cleaned in out:
            raise _fail(label, f"{field} repeats '{cleaned}'")
        out.append(cleaned)
    return tuple(out)


def _budget(label: str, value) -> dict[str, int]:
    if value is None:
        return {"steps": 0, "tokens": 0}
    raw = _mapping(label, value, "budget")
    unknown = set(raw) - BUDGET_FIELDS
    if unknown:
        raise _fail(label, f"unknown budget field(s): {', '.join(sorted(unknown))}")
    out = {}
    for field, ceiling in (("steps", MAX_BUDGET_STEPS), ("tokens", MAX_BUDGET_TOKENS)):
        item = raw.get(field, 0)
        if isinstance(item, bool) or not isinstance(item, int):
            raise _fail(label, f"budget.{field} must be an integer")
        if item < 0 or item > ceiling:
            raise _fail(label, f"budget.{field} must be between 0 and {ceiling}")
        out[field] = item
    return out


def _model(label: str, value) -> str:
    if value is None:
        return "inherit"
    if not isinstance(value, str):
        raise _fail(label, "model must be a string")
    cleaned = value.strip()
    if not cleaned:
        raise _fail(label, "model must be a non-empty string")
    if len(cleaned) > MAX_MODEL_CHARS:
        raise _fail(label, f"model is longer than {MAX_MODEL_CHARS} characters")
    return "inherit" if cleaned == "inherit" else cleaned


def _params(label: str, value) -> dict:
    if value is None:
        return {}
    raw = _mapping(label, value, "params")
    if len(raw) > MAX_PARAMS_KEYS:
        raise _fail(label, f"params has more than {MAX_PARAMS_KEYS} keys")
    try:
        cleaned = agent_params.validate_sampling(raw)
    except PlatformError as exc:
        details = exc.details or {}
        field_name = str(details.get("field") or "params")
        reason = str(getattr(exc, "reason_code", "") or "invalid")
        raise _fail(label, f"params.{field_name}: {reason}") from None
    return dict(cleaned)


def _parse(
    text: str,
    *,
    label: str,
    expected_name: str | None,
    safe_tools: Iterable[str],
    known_modes: Iterable[str],
    source_for_name,
) -> AgentDefinition:
    """The one parse both entry points share (item 77): a file and a stored document are
    validated by exactly the same rules. ``expected_name`` is the directory check for files
    (and a folder slug check for text); ``None`` skips it because a stored document has no
    directory, and its name uniqueness is the row's own constraint.
    """
    match = _FRONTMATTER.match(text)
    if match is None:
        raise _fail(label, "missing YAML frontmatter delimited by --- lines")

    try:
        raw = yaml.safe_load(match.group(1))
    except yaml.YAMLError as error:
        raise _fail(label, f"frontmatter is not valid YAML: {error}") from None
    front = _mapping(label, raw, "frontmatter")

    unknown = set(front) - FRONTMATTER_FIELDS
    if unknown:
        raise _fail(label, f"unknown field(s): {', '.join(sorted(unknown))}")

    name = _string(label, front.get("name"), "name", limit=40)
    if not _NAME.match(name):
        raise _fail(label, f"name must match {NAME_PATTERN}")
    if expected_name is not None and name != expected_name:
        raise _fail(label, f"name '{name}' does not match its directory '{expected_name}'")

    description = _string(
        label, front.get("description"), "description", limit=MAX_DESCRIPTION_CHARS
    )

    safe = frozenset(safe_tools)
    if "tools" not in front:
        raise _fail(label, "tools is required")
    requested = _string_list(label, front["tools"], "tools", limit=MAX_TOOLS)
    unknown_tools = [tool for tool in requested if tool not in safe]
    if unknown_tools:
        raise _fail(label, f"unknown tool(s): {', '.join(unknown_tools)}")

    skills = _string_list(label, front.get("skills"), "skills", limit=MAX_SKILLS)
    for skill in skills:
        if not _NAME.match(skill):
            raise _fail(label, f"skill '{skill}' must match {NAME_PATTERN}")

    known = frozenset(known_modes)
    chosen = _string_list(label, front.get("modes"), "modes", limit=len(known))
    if not chosen:
        chosen = tuple(modes.MODES)
    unknown_modes = [mode for mode in chosen if mode not in known]
    if unknown_modes:
        raise _fail(label, f"unknown mode(s): {', '.join(unknown_modes)}")

    budget = _budget(label, front.get("budget"))
    model = _model(label, front.get("model"))
    params = _params(label, front.get("params"))

    body = text[match.end() :]
    if body.startswith("\n"):
        body = body[1:]
    if body.endswith("\r\n"):
        body = body[:-2]
    elif body.endswith("\n"):
        body = body[:-1]
    if not body.strip():
        raise _fail(label, "body (the prompt) is empty")
    if len(body) > MAX_PROMPT_CHARS:
        raise _fail(label, f"body is longer than {MAX_PROMPT_CHARS} characters")

    return AgentDefinition(
        name=name,
        description=description,
        system_prompt=body,
        tools=frozenset(requested),
        skills=skills,
        modes=chosen,
        budget=budget,
        source=source_for_name(name),
        model=model,
        params=params,
    )


def parse_agent_file(
    path: Path,
    *,
    safe_tools: Iterable[str],
    known_modes: Iterable[str] = modes.MODES,
) -> AgentDefinition:
    """Parse and validate one AGENT.md. Raises :class:`AgentFileError` with the file named.

    ``safe_tools`` is the catalog a file may request from. A requested tool outside it is
    refused here, before any run can see it. Authorization for a task type is applied later.
    """
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as error:
        raise AgentFileError(f"{_label(path)}: cannot be read: {error.strerror}") from None
    return _parse(
        text,
        label=_label(path),
        expected_name=path.parent.name,
        safe_tools=safe_tools,
        known_modes=known_modes,
        source_for_name=lambda _name: path,
    )


def parse_agent_text(
    text: str,
    *,
    safe_tools: Iterable[str],
    known_modes: Iterable[str] = modes.MODES,
    expected_name: str | None = None,
) -> AgentDefinition:
    """Parse and validate AGENT.md held as text (a stored user sub-agent document).

    Same validator as :func:`parse_agent_file`, minus the directory: the document's ``name``
    is checked against ``expected_name`` only when the caller supplies one (a folder mirror
    slug, say). The definition's ``source`` is the would-be file path ``<name>/AGENT.md``.
    """
    if not isinstance(text, str):
        raise AgentFileError("AGENT.md: document must be text")
    return _parse(
        text,
        label="AGENT.md",
        expected_name=expected_name,
        safe_tools=safe_tools,
        known_modes=known_modes,
        source_for_name=lambda name: Path(name) / "AGENT.md",
    )


@lru_cache(maxsize=4)
def builtin_agents(safe_tools: frozenset[str]) -> tuple[AgentDefinition, ...]:
    """Every ``agents/*/AGENT.md`` shipped with the platform, sorted by name.

    Cached per catalog. A broken built-in file fails the first run that needs a sub-agent, with
    the file named, rather than silently falling back to a hard-coded agent.
    """
    paths = sorted(BUILTIN_AGENTS_ROOT.glob("*/AGENT.md"))
    if not paths:
        raise AgentFileError(f"{BUILTIN_AGENTS_ROOT}: no */AGENT.md files found")
    return tuple(
        parse_agent_file(path, safe_tools=safe_tools)
        for path in sorted(paths, key=lambda item: item.parent.name)
    )


__all__ = [
    "AgentDefinition",
    "AgentFileError",
    "BUILTIN_AGENTS_ROOT",
    "builtin_agents",
    "parse_agent_file",
    "parse_agent_text",
]
