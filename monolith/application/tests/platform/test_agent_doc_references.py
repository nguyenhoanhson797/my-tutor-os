"""Agent instruction files name only npm scripts and repo paths that exist."""

import json
from pathlib import Path
import re

APP = Path(__file__).resolve().parents[2]
WEB = APP / "web"
BACKTICKED = re.compile(r"`([^`\s]+)`")
REPO_PATH = re.compile(r"^[A-Za-z0-9_.\-]+(/[A-Za-z0-9_.\-]*)+$")


def test_web_agent_npm_run_names_exist_in_package_json():
    text = (WEB / "AGENTS.md").read_text(encoding="utf-8")
    scripts = json.loads((WEB / "package.json").read_text(encoding="utf-8"))["scripts"]
    named = set(re.findall(r"npm run ([\w:.-]+)", text))
    assert sorted(named - set(scripts)) == []


def test_app_agent_backticked_repo_paths_exist():
    text = (APP / "AGENTS.md").read_text(encoding="utf-8")
    tokens = {token for token in BACKTICKED.findall(text) if REPO_PATH.match(token)}
    missing = sorted(token for token in tokens if not (APP / token).exists())
    assert missing == []
