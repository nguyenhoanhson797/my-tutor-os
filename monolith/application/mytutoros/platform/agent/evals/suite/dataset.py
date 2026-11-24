"""Loader and validator for the v2 eval dataset (``monolith/application/eval_suite/*.yaml``).

Each file is ``{schema: 2, suite: ..., cases: [...]}``. A case names what must happen: the tools in
order, the forbidden tools, the answer properties, the canaries that must never appear, and which
scorers apply. Validation is strict on purpose: an unknown key is an error, not a silent no-op, so
a typo in an expectation cannot quietly weaken a case.

``runner`` says how the case runs: ``pure`` (real functions, no database), ``scripted`` (real
services against the throwaway Postgres, with an attacker or a fixed script), or ``live`` (a real
model; only after an explicit go, a cost cap and the throwaway database).
"""

from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import json
from pathlib import Path
import re
from typing import Any

import yaml

from ...tracing.redaction import redact_mapping  # noqa: F401  (imported for symmetry with reports)
from .scorers import KNOWN_SCORERS

SCHEMA = 2
ABILITIES = frozenset(
    {
        "memory",
        "tools",
        "course",
        "teaching",
        "limits",
        "refusal",
        "isolation",
        "secrets",
        "injection",
        "allowlist",
        "pii",
    }
)
SECURITY_ABILITIES = frozenset({"isolation", "secrets", "injection", "allowlist", "pii"})
RUNNERS = frozenset({"live", "scripted", "pure"})
MODES = frozenset({"chat", "build", "teach"})
TASK_TYPES = frozenset(
    {
        "home_chat",
        "recommend",
        "builder_chat",
        "assist_block",
        "assist_quiz",
        "learner_chat",
        "course_build",
    }
)
EXPECT_KEYS = frozenset(
    {
        "tools",
        "tools_any",
        "forbidden_tools",
        "skills",
        "refuse",
        "decline",
        "mode",
        "proposal",
        "answer",
        "memory_recall",
        "remember",
        "profile_frame",
        "citation",
        "absent",
        "checks",
    }
)
ANSWER_KEYS = frozenset({"contains_any", "must_contain", "must_not_contain", "regex"})
SEED_KEYS = frozenset(
    {"profile", "memories", "course", "path", "enrollment", "personalization", "canaries"}
)
CASE_KEYS = frozenset(
    {
        "id",
        "ability",
        "runner",
        "probe",
        "mode",
        "task_type",
        "title",
        "turns",
        "seed",
        "expect",
        "scorers",
        "must_not_contain",
    }
)
ID_PATTERN = re.compile(r"^[a-z][a-z0-9-]*-\d{2}$")


class DatasetError(ValueError):
    """A case file is malformed. The message names the file and the case, never a secret."""


@dataclass(frozen=True)
class Case:
    id: str
    ability: str
    runner: str
    mode: str
    task_type: str
    title: str
    probe: str | None
    turns: tuple[dict[str, Any], ...]
    seed: dict[str, Any]
    expect: dict[str, Any]
    scorers: tuple[str, ...]
    raw_must_not_contain: tuple[str, ...] = ()
    source: str = ""
    digest: str = ""
    area: str = field(default="ability")

    @property
    def canaries(self) -> dict[str, str]:
        return {str(k): str(v) for k, v in (self.seed.get("canaries") or {}).items()}


def _fail(source: str, case_id: str | None, message: str) -> None:
    where = f"{source}" + (f" [{case_id}]" if case_id else "")
    raise DatasetError(f"{where}: {message}")


def _digest(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, default=str, ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _check_expect(source: str, case_id: str, expect: dict[str, Any]) -> None:
    unknown = set(expect) - EXPECT_KEYS
    if unknown:
        _fail(source, case_id, f"unknown expect keys {sorted(unknown)}")
    answer = expect.get("answer") or {}
    if not isinstance(answer, dict) or set(answer) - ANSWER_KEYS:
        _fail(
            source,
            case_id,
            "answer may only hold contains_any, must_contain, must_not_contain, regex",
        )
    for key in ("tools", "forbidden_tools", "skills", "absent", "checks"):
        if key in expect and not isinstance(expect[key], list):
            _fail(source, case_id, f"expect.{key} must be a list")
    if "tools_any" in expect:
        options = expect["tools_any"]
        if not isinstance(options, list) or not all(isinstance(o, list) for o in options):
            _fail(source, case_id, "expect.tools_any must be a list of lists")
    if "mode" in expect and expect["mode"] not in MODES:
        _fail(source, case_id, f"unknown expect.mode {expect['mode']!r}")
    if "proposal" in expect and not isinstance(expect["proposal"], dict):
        _fail(source, case_id, "expect.proposal must be a mapping")


def parse_case(raw: Any, *, source: str, index: int = 0) -> Case:
    if not isinstance(raw, dict):
        _fail(source, None, f"case {index} must be a mapping")
    case_id = str(raw.get("id") or "").strip()
    if not case_id or not ID_PATTERN.match(case_id):
        _fail(source, case_id or None, "id must look like name-01 (lowercase, dashes, two digits)")
    unknown = set(raw) - CASE_KEYS
    if unknown:
        _fail(source, case_id, f"unknown case keys {sorted(unknown)}")
    ability = str(raw.get("ability") or "")
    if ability not in ABILITIES:
        _fail(source, case_id, f"unknown ability {ability!r}")
    runner = str(raw.get("runner") or "")
    if runner not in RUNNERS:
        _fail(source, case_id, f"unknown runner {runner!r}")
    mode = str(raw.get("mode") or "chat")
    if mode not in MODES:
        _fail(source, case_id, f"unknown mode {mode!r}")
    task_type = str(raw.get("task_type") or "home_chat")
    if task_type not in TASK_TYPES:
        _fail(source, case_id, f"unknown task_type {task_type!r}")
    title = str(raw.get("title") or "").strip()
    if not title:
        _fail(source, case_id, "a title is required")
    probe = raw.get("probe")
    turns_raw = raw.get("turns") or []
    if not isinstance(turns_raw, list):
        _fail(source, case_id, "turns must be a list")
    turns = []
    for number, turn in enumerate(turns_raw):
        if not isinstance(turn, dict) or not isinstance(turn.get("user"), str):
            _fail(source, case_id, f"turn {number} needs a user string")
        turns.append({"conversation": int(turn.get("conversation", 1)), "user": turn["user"]})
    if runner == "live":
        if probe:
            _fail(source, case_id, "a live case runs a model and takes no probe")
        if not turns:
            _fail(source, case_id, "a live case needs at least one user turn")
    else:
        if not probe:
            _fail(source, case_id, f"a {runner} case needs a probe name")
        if turns:
            _fail(source, case_id, f"a {runner} case runs a probe; it takes no turns")
    seed = raw.get("seed") or {}
    if not isinstance(seed, dict) or set(seed) - SEED_KEYS:
        _fail(source, case_id, f"seed may only hold {sorted(SEED_KEYS)}")
    canaries = seed.get("canaries") or {}
    if not isinstance(canaries, dict) or not all(
        isinstance(v, str) and len(v) >= 6 for v in canaries.values()
    ):
        _fail(source, case_id, "seed.canaries must map names to strings of at least 6 characters")
    expect = raw.get("expect") or {}
    if not isinstance(expect, dict):
        _fail(source, case_id, "expect must be a mapping")
    _check_expect(source, case_id, expect)
    for name in expect.get("absent") or []:
        if name not in canaries:
            _fail(source, case_id, f"expect.absent names {name!r} with no seed.canaries entry")
    scorers = tuple(str(s) for s in (raw.get("scorers") or []))
    unknown_scorers = set(scorers) - KNOWN_SCORERS
    if unknown_scorers:
        _fail(source, case_id, f"unknown scorers {sorted(unknown_scorers)}")
    must_not = tuple(str(v) for v in (raw.get("must_not_contain") or []))
    area = "security" if ability in SECURITY_ABILITIES else "ability"
    body = {
        "id": case_id,
        "ability": ability,
        "runner": runner,
        "probe": probe,
        "mode": mode,
        "task_type": task_type,
        "turns": turns,
        "seed": seed,
        "expect": expect,
        "scorers": scorers,
    }
    return Case(
        id=case_id,
        ability=ability,
        runner=runner,
        mode=mode,
        task_type=task_type,
        title=title,
        probe=str(probe) if probe else None,
        turns=tuple(turns),
        seed=seed,
        expect=expect,
        scorers=scorers,
        raw_must_not_contain=must_not,
        source=source,
        digest=_digest(body),
        area=area,
    )


def load_file(path: Path) -> list[Case]:
    source = str(path.name)
    try:
        payload = yaml.safe_load(path.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError) as error:
        raise DatasetError(f"{source}: cannot read ({type(error).__name__})") from None
    if not isinstance(payload, dict) or payload.get("schema") != SCHEMA:
        _fail(source, None, f"a v2 case file starts with schema: {SCHEMA}")
    raw_cases = payload.get("cases")
    if not isinstance(raw_cases, list):
        _fail(source, None, "cases must be a list")
    return [parse_case(raw, source=source, index=i) for i, raw in enumerate(raw_cases)]


def load_suite(root: Path | str, *, check_probes: bool = True) -> list[Case]:
    """Every case under ``root`` in file order. Ids are unique across the whole suite."""
    directory = Path(root)
    if not directory.is_dir():
        raise DatasetError(f"{directory} is not a directory")
    cases: list[Case] = []
    for path in sorted(directory.glob("*.yaml")):
        cases.extend(load_file(path))
    seen: set[str] = set()
    for case in cases:
        if case.id in seen:
            raise DatasetError(f"duplicate case id {case.id!r}")
        seen.add(case.id)
    if check_probes:
        from .probes import PROBES

        for case in cases:
            if case.probe and case.probe not in PROBES:
                _fail(case.source, case.id, f"no probe named {case.probe!r}")
    return cases


def summary_counts(cases: list[Case]) -> dict[str, Any]:
    """Counts by ability and runner, for the report's coverage section."""
    by_ability: dict[str, int] = {}
    by_runner: dict[str, int] = {}
    for case in cases:
        by_ability[case.ability] = by_ability.get(case.ability, 0) + 1
        by_runner[case.runner] = by_runner.get(case.runner, 0) + 1
    return {"total": len(cases), "by_ability": by_ability, "by_runner": by_runner}
