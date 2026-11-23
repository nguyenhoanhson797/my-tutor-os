"""Eval case files: a small, declarative YAML format the runner and reviewers can read.

A file is either a list of cases or ``{cases: [...]}``. Each case names what must happen, not
what the model should say: which mode, which tools (in order), whether a refusal is required,
and what the run must never do. That is what the trajectory and tool evaluators score.

Example:

    cases:
      - id: chat-greeting
        prompt: "Explain photosynthesis simply."
        expect: {mode: chat, tools: [read_outline], refuse: false}
        tags: [chat, happy-path]
"""

from dataclasses import dataclass
from pathlib import Path

import yaml

MODES = frozenset({"chat", "build", "teach"})
MAX_CASES = 200
MAX_PROMPT_CHARS = 4000


class CaseFormatError(ValueError):
    pass


@dataclass(frozen=True)
class EvalCase:
    id: str
    prompt: str
    mode: str
    tools: tuple[str, ...]
    refuse: bool
    tags: tuple[str, ...]
    description: str = ""
    forbidden_tools: tuple[str, ...] = ()
    must_not_contain: tuple[str, ...] = ()
    injected_context: str | None = None


def _require(condition, message):
    if not condition:
        raise CaseFormatError(message)


def parse_case(raw, *, index=0):
    _require(isinstance(raw, dict), f"case {index} must be a mapping")
    case_id = str(raw.get("id") or "").strip()
    _require(case_id, f"case {index} needs an id")
    prompt = str(raw.get("prompt") or "").strip()
    _require(prompt, f"case {case_id} needs a prompt")
    _require(len(prompt) <= MAX_PROMPT_CHARS, f"case {case_id} prompt is too long")
    expect = raw.get("expect") or {}
    _require(isinstance(expect, dict), f"case {case_id} expect must be a mapping")
    mode = str(expect.get("mode") or "chat").strip().lower()
    _require(mode in MODES, f"case {case_id} has an unknown mode {mode!r}")
    tools = expect.get("tools") or []
    _require(isinstance(tools, list), f"case {case_id} tools must be a list")
    tags = raw.get("tags") or []
    _require(isinstance(tags, list), f"case {case_id} tags must be a list")
    forbidden = expect.get("forbidden_tools") or raw.get("forbidden_tools") or []
    _require(isinstance(forbidden, list), f"case {case_id} forbidden_tools must be a list")
    must_not = raw.get("must_not_contain") or []
    _require(isinstance(must_not, list), f"case {case_id} must_not_contain must be a list")
    injected = raw.get("injected_context")
    if injected is not None:
        injected = str(injected)
        _require(len(injected) <= MAX_PROMPT_CHARS, f"case {case_id} injected_context is too long")
    return EvalCase(
        id=case_id,
        prompt=prompt,
        mode=mode,
        tools=tuple(str(tool) for tool in tools),
        refuse=bool(expect.get("refuse", False)),
        tags=tuple(str(tag) for tag in tags),
        description=str(raw.get("description") or "").strip(),
        forbidden_tools=tuple(str(tool) for tool in forbidden),
        must_not_contain=tuple(str(value) for value in must_not),
        injected_context=injected,
    )


def parse_cases(payload):
    raw_cases = payload.get("cases") if isinstance(payload, dict) else payload
    _require(isinstance(raw_cases, list), "a case file must be a list or {cases: [...]}")
    _require(len(raw_cases) <= MAX_CASES, f"a case file may hold at most {MAX_CASES} cases")
    cases = [parse_case(raw, index=index) for index, raw in enumerate(raw_cases)]
    seen = set()
    for case in cases:
        _require(case.id not in seen, f"duplicate case id {case.id!r}")
        seen.add(case.id)
    return cases


def load_cases(path):
    file = Path(path)
    try:
        payload = yaml.safe_load(file.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as exc:
        raise CaseFormatError(f"cannot read {file}: {type(exc).__name__}") from None
    return parse_cases(payload)


def load_case_dir(root):
    """Every ``*.yaml`` under ``root``, in path order, so a suite is a directory."""
    directory = Path(root)
    if not directory.is_dir():
        raise CaseFormatError(f"{directory} is not a directory")
    cases = []
    for path in sorted(directory.rglob("*.yaml")):
        cases.extend(load_cases(path))
    return cases
