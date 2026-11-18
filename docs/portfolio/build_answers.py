"""Build the CTO draft picture for the MyTutorOS portfolio store.

Reads the old basic store's charter so the portfolio keeps the same gates,
decision rights, budgets and human-only floor, then writes the draft answers
file consumed by `rail init --draft-file`.
"""

from __future__ import annotations

import json
from pathlib import Path

import yaml

from context_rail.core.util import slugify

ROOT = Path(__file__).resolve().parents[2]
OLD_CHARTER = ROOT / "context-rail" / "charter.md"
OUT = Path(__file__).with_name("answers.json")

GOAL_TITLE = "Ship the MyTutorOS three-repo portfolio"
VISION_TITLE = "Three deployables, one learning product"
SCOPE = [
    (
        "BE API",
        "must",
        "Build the product domain API in mytutoros-api: identity, tenancy, courses, "
        "learning, sharing, planner, catalog, assets, moderation, limits, jobs and the "
        "MCP surface the Agent calls. The BE owns product data; no other service writes it.",
    ),
    (
        "Agent runtime",
        "must",
        "Build mytutoros-agent on LangChain and LangGraph as a separate deployable: threads, "
        "runs, SSE, Postgres checkpointer, jobs, metering and the capability host. It reaches "
        "product data only through BE HTTP and MCP, never through the BE database.",
    ),
    (
        "FE web",
        "must",
        "Extract application/web into mytutoros-web, strip the DeepTutor screens the product "
        "does not serve, and move the client to bearer JWT, RFC 9457 errors and SSE. The "
        "learner and creator journeys must work against the two services alone.",
    ),
    (
        "Contracts and cutover",
        "must",
        "Freeze the BE, Agent and FE contracts, pass a three-service E2E and restore drill, "
        "then route traffic through the hub compose and archive the monolith. The monolith "
        "keeps running until this gate passes.",
    ),
]
WONT = [
    (
        "Public marketplace payouts at cutover",
        "Commerce is a later product decision; Project 1 proves the three-repo learning loop.",
    ),
    (
        "A fourth service or a shared product database",
        "The portfolio has three components. The Agent keeps its own store and never writes BE tables.",
    ),
    (
        "Lifting the DeepTutor agent runtime as-is",
        "The current Agent imports the DeepTutor runtime and file state; it is rebuilt on the course stack.",
    ),
    (
        "Cutover before three-service E2E",
        "The monolith remains the rollback path until the new services prove the learner and creator flows.",
    ),
]
GOAL_BODY = (
    "The master portfolio coordinates three child repositories: mytutoros-api (BE), "
    "mytutoros-agent (Agent) and mytutoros-web (FE). The goal is a clean three-deployable "
    "split at parity with today's product, followed by cutover and retirement of the "
    "monolith. Cross-repo truth lives in child stores and declared store Checks, not in prose."
)
VISION_BODY = (
    "A learner opens a published lesson and completes it without an LLM turn. The Agent "
    "adds durable context, proposals and optional assistance through its own service. Each "
    "of the three repositories builds, tests and deploys alone; the hub only coordinates."
)


def old_charter() -> dict:
    text = OLD_CHARTER.read_text(encoding="utf-8")
    front = text.split("---", 2)[1]
    data = yaml.safe_load(front)
    for key in ("primitive", "preset", "title", "tags", "created", "updated"):
        data.pop(key, None)
    return data


def main() -> None:
    goal_slug = slugify(GOAL_TITLE)
    vision_slug = slugify(VISION_TITLE)
    scope_slugs = [slugify(title) for title, _, _ in SCOPE]
    protected = [
        "rail.yaml",
        "charter.md",
        f"project/{goal_slug}.md",
        f"project/{vision_slug}.md",
        "project/wont.md",
        *(f"project/{slug}.md" for slug in scope_slugs),
    ]

    charter = old_charter()
    charter["schema"] = 1
    charter["project"] = {
        "goal": goal_slug,
        "vision": vision_slug,
        "scope": scope_slugs,
        "wont": ["wont"],
    }
    charter["protected_files"] = protected
    charter.setdefault("default_branch", "main")
    charter.setdefault("remote", "origin")
    charter.setdefault("allow_push", False)
    charter.setdefault("reviewer_different_model", True)
    charter.setdefault("mode", "full")

    payload = {
        "schema": 1,
        "pack": "portfolio",
        "goal": {"title": GOAL_TITLE, "body": GOAL_BODY},
        "vision": {"title": VISION_TITLE, "body": VISION_BODY},
        "scope": [
            {"title": title, "body": body, "priority": priority}
            for title, priority, body in SCOPE
        ],
        "wont": [{"title": title, "reason": reason} for title, reason in WONT],
        "charter": charter,
    }
    OUT.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    print(OUT)
    print("goal:", goal_slug)
    print("vision:", vision_slug)
    print("scope:", ", ".join(scope_slugs))


if __name__ == "__main__":
    main()
