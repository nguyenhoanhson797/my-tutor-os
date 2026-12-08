"""Agent instruction files name only npm scripts that exist."""

import json
from pathlib import Path
import re

APP = Path(__file__).resolve().parents[2]
WEB = APP / "web"


def test_web_design_system_npm_run_names_exist_in_package_json():
    text = (WEB / "DESIGN_SYSTEM.md").read_text(encoding="utf-8")
    scripts = json.loads((WEB / "package.json").read_text(encoding="utf-8"))["scripts"]
    named = set(re.findall(r"npm run ([\w:.-]+)", text))
    assert sorted(named - set(scripts)) == []
