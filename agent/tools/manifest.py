#!/usr/bin/env python3
"""Generate agent/MANIFEST.md from the tracked files. Standard library only.

    python agent/tools/manifest.py            # print the manifest
    python agent/tools/manifest.py --write    # rewrite agent/MANIFEST.md

The manifest is generated, not written by hand. agent/tests/test_manifest.py regenerates it and
fails when the committed copy differs, when a backend agent-related path is not listed, or when
a listed path is no longer tracked. Run --write after adding or moving agent files.
"""

from __future__ import annotations

import ast
import fnmatch
import re
import subprocess
import warnings
import sys
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
APP = "monolith/application/"
PA = APP + "mytutoros/platform/agent/"
MANIFEST_PATH = "agent/MANIFEST.md"

# Words that make a path agent-related (the owner's audit list). Matched case-insensitively.
AGENT_WORDS = re.compile(r"agent|proposal|course_build|narration|learner_profile|run_limits", re.I)
# The web UI and figures stay in the web app. They are out of the exam scope on purpose.
OUT_OF_SCOPE = (APP + "web/", APP + "assets/")

# Agent-related files whose names do not say so: shared runtime, docs, evals and deploy files.
EXTRA_GLOBS = [
    "agent/*",
    "docs/exam/*",
    "docs/contracts/02-agent-api.md",
    "docs/contracts/04-agent-settings-byok.md",
    "docs/contracts/05-chat-create-course.md",
    "docs/contracts/06-course-build.md",
    "docs/operations/AGENT_ENABLEMENT.md",
    "docs/blueprint/05_PERSONAL_LEARNING_AGENT.md",
    "docs/blueprint/20_AGENT_ENGINES.md",
    APP + "mytutoros/runtime/agentic/*",
    APP + "mytutoros/core/tool_protocol.py",
    APP + "evals/*",
    "monolith/deploy/compose.agent.local.yaml",
]
# Never listed: the manifest describes itself through the generator.
SKIP = {MANIFEST_PATH}

# Ordered: the first group whose pattern matches a path owns it.
GROUPS: list[tuple[str, list[str]]] = [
    ("This folder: entry point for the exam", [r"^agent/"]),
    ("Engine and loop", [PA + r"(__init__|loop|gateway|tasks|langgraph_runner|deepagents_runner|adapters|models|navigation|conversations|cli_backend|quiz_turns|activity_rows|history)\.py$"]),
    ("Retrieval: keyword search over course text (no embeddings)", [PA + r"tools/builder\.py$"]),
    ("Tools", [PA + r"tools/", PA + r"tool_names\.py$", PA + r"(a2ui|surfaces)\.py$", PA + r"a2ui-standard-catalog\.json$"]),
    ("Modes, prompts and context", [PA + r"(modes|content_style|prompt_cache|workspace_skills|user_skills)\.py$"]),
    ("Memory and learner profile", [PA + r"(learner_profile|memory_recorder|consolidation_job)\.py$"]),
    ("Multi-agent and course build", [PA + r"(course_build|creation|proposals|path_proposals|preview)\.py$", PA + r"tools/(course_build_tools|creation_tools|path_tools)\.py$", PA + r"(agent_files|subagents_service)\.py$", PA + r"agents/.*AGENT\.md$"]),
    ("Safety, limits and BYOK", [PA + r"(call_guard|keyvault|network_guard|policy|run_limits|run_models|turn_credentials|model_settings|provider|provider_catalog|provider_profiles|sampling|settings_service|usage_service|agent_params|backend_prefs|spend_limits)\.py$"]),
    ("Tracing and evals", [PA + r"(tracing|evals)/", APP + r"evals/"]),
    ("API and SSE", [PA + r"(router|settings_router|agent_settings_router|events|activity|narration|backends_router|providers_router|skills_router)\.py$"]),
    ("Composition root and deploy", [APP + r"mytutoros/app/platform_agent\.py$", r"^monolith/deploy/compose\.agent\.local\.yaml$"]),
    ("Migrations (one Alembic chain: listed, cannot move)", [APP + r"platform_migrations/versions/.*(agent|proposal)"]),
    ("Tests", [APP + r"tests/"]),
    ("Shared runtime (used by the agent and by legacy code)", [APP + r"mytutoros/runtime/agentic/", APP + r"mytutoros/core/tool_protocol\.py$"]),
    ("Legacy capability agents and subagent backends (not the platform agent)", [
        APP + r"mytutoros/agents/", APP + r"mytutoros/book/", APP + r"mytutoros/co_writer/",
        APP + r"mytutoros/services/subagent/", APP + r"mytutoros/capabilities/subagent/",
        APP + r"mytutoros/api/routers/(agent_config|subagents)\.py$",
        APP + r"mytutoros/multi_user/learner_profile\.py$", APP + r"mytutoros/notes/proposals\.py$",
    ]),
    ("Docs", [r"^docs/", APP + r"docs/", APP + r"docs-for-user/", APP + r"AGENTS\.md$"]),
]

OVERRIDES = {
    PA + "adapters.py": "Adapters that give the agent scoped storage, course content and learning progress.",
    PA + "models.py": "SQLAlchemy models: tasks, conversations, draft proposals, model settings and prices, policy settings.",
    PA + "policy.py": "AgentPolicy (who may run the agent), task input shapes, and validation of model output.",
    PA + "router.py": "HTTP and SSE routes: status, start and read tasks, stream events, cancel, accept a proposal, build a course.",
    PA + "tasks.py": "Task runner: leases, write gates and locks, usage merge, and the dispatch of one task to an engine.",
    APP + "mytutoros/platform/app.py": "Platform app factory: mounts the agent routes with the other domain routers.",
    APP + "mytutoros/platform/operations/service.py": "Operations service: erases agent rows (tasks, model and policy settings, audit) when a member is deleted.",
}

SUFFIX_TEXT = {
    ".yaml": "Prompt or case file (YAML)",
    ".yml": "Config file (YAML)",
    ".json": "Data file (JSON)",
    ".sql": "SQL script",
    ".sh": "Shell script",
    ".ps1": "PowerShell script",
    ".png": "Image",
    ".jpeg": "Image",
    ".jpg": "Image",
    ".svg": "Image",
    ".html": "HTML page",
    ".txt": "Text file",
}


def tracked() -> list[str]:
    out = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return [line for line in out.splitlines() if line]


def in_scope(path: str) -> bool:
    """A backend agent-related path: under the application, not UI, names the agent."""
    return path.startswith(APP) and not path.startswith(OUT_OF_SCOPE) and bool(AGENT_WORDS.search(path))


def included(files: list[str]) -> list[str]:
    extra = {f for f in files if any(fnmatch.fnmatch(f, g) for g in EXTRA_GLOBS)}
    scoped = {f for f in files if in_scope(f)}
    return sorted((extra | scoped) - SKIP)


def _words(stem: str) -> str:
    return stem.replace("_", " ").replace("-", " ").strip()


def describe(path: str) -> str:
    if path in OVERRIDES:
        return OVERRIDES[path]
    name = PurePosixPath(path).name
    suffix = PurePosixPath(path).suffix
    text = ""
    if suffix == ".py":
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")  # scanned sources may carry old escape sequences
                doc = ast.get_docstring(ast.parse((ROOT / path).read_text(encoding="utf-8")))
        except (SyntaxError, UnicodeDecodeError, OSError, ValueError):
            doc = None
        if doc:
            text = doc.strip().splitlines()[0]
        elif name.startswith("test_"):
            text = "Test: " + _words(name[len("test_"):-len(".py")])
        elif name == "__init__.py":
            text = "Package marker for " + PurePosixPath(path).parent.name
        else:
            text = "Module: " + _words(name[: -len(".py")])
    elif suffix == ".md":
        for line in (ROOT / path).read_text(encoding="utf-8", errors="replace").splitlines():
            if line.strip():
                text = line.strip().lstrip("#").strip()
                break
    else:
        text = SUFFIX_TEXT.get(suffix, "File")
    text = text or "File"
    return text[:160].replace("|", "/")


def group_of(path: str) -> str | None:
    for title, patterns in GROUPS:
        if any(re.search(p, path) for p in patterns):
            return title
    return None


def touch_points(files: list[str], listed: set[str]) -> list[str]:
    """Non-agent backend modules that import the platform agent: the seams into it."""
    pattern = re.compile(r"mytutoros\.platform\.agent\b")
    found = []
    for path in files:
        if not path.endswith(".py") or path in listed or path.startswith(PA):
            continue
        if path.startswith(APP + "tests/") or path.startswith(APP + "platform_migrations/"):
            continue
        if not path.startswith(APP):
            continue
        try:
            text = (ROOT / path).read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        if pattern.search(text):
            found.append(path)
    return sorted(found)


def render(files: list[str] | None = None) -> str:
    files = tracked() if files is None else files
    listed = included(files)
    by_group: dict[str, list[str]] = {title: [] for title, _ in GROUPS}
    unassigned: list[str] = []
    for path in listed:
        title = group_of(path)
        (by_group[title] if title else unassigned).append(path)
    seams = touch_points(files, set(listed))

    out: list[str] = [
        "# Agent manifest",
        "",
        "<!-- Generated by agent/tools/manifest.py from git ls-files. Do not edit by hand: run "
        "`python agent/tools/manifest.py --write`. agent/tests/test_manifest.py fails on drift. -->",
        "",
        f"{len(listed)} agent-related files, backend only. The web UI (chat, builder, settings screens) is "
        "out of scope and lives in `monolith/application/web`. Start with [agent/README.md](README.md).",
        "",
        "Scope rule: a tracked path under `monolith/application` whose name contains one of "
        "`agent`, `proposal`, `course_build`, `narration`, `learner_profile`, `run_limits` "
        "(case-insensitive), excluding `web/` and `assets/`; plus the extra agent files named in "
        "`agent/tools/manifest.py` (shared runtime, docs, evals, deploy).",
        "",
        "## Contents",
        "",
    ]
    numbered = [(i + 1, title) for i, (title, _) in enumerate(GROUPS)]
    for number, title in numbered:
        out.append(f"{number}. {title} ({len(by_group[title])})")
    out += ["", f"Touch points: {len(seams)} non-agent backend modules import the platform agent (section {len(GROUPS) + 1}).", ""]

    for number, title in numbered:
        out += [f"## {number}. {title}", "", "| Path | What it is |", "|---|---|"]
        for path in by_group[title]:
            out.append(f"| `{path}` | {describe(path)} |")
        out.append("")

    out += [f"## {len(GROUPS) + 1}. Touch points: non-agent modules that import the platform agent", "",
            "These are not agent code, but they call into it. Listed so the seams are visible.", "",
            "| Path | What it is |", "|---|---|"]
    out += [f"| `{path}` | {describe(path)} |" for path in seams]
    out.append("")

    out += ["## Not in this manifest, on purpose", "",
            "- `monolith/application/web/**` and `monolith/application/assets/**`: the web UI and figures (see the web app).",
            "- `docs/operations/settings/agent-settings/`: settings screenshots of the web UI.",
            "- `.agents/`, `AGENTS.md` at the repo root, `context-rail/`, `archive/`, `docs/portfolio/`, "
            "`docs/superpowers/`: coding-agent tooling and project history, not the product agent.",
            "- `desktop/` and archived `_archive/deploy/` (former legacy root `deploy/`): installer and dead self-host files for the old three-service split.",
            "- `mytutoros-agent/` (legacy child repo, not tracked here): included by `agent/tools/export.py` as `legacy/`.",
            ""]
    if unassigned:
        out += ["## Unassigned (a bug: add a group rule)", ""] + [f"- `{p}`" for p in unassigned] + [""]
    return "\n".join(out)


def main(argv: list[str]) -> int:
    text = render()
    if "--write" in argv:
        with open(ROOT / MANIFEST_PATH, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
        print(f"wrote {MANIFEST_PATH}")
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
