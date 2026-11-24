"""Guards for the agent folder: the manifest cannot drift, and the export cannot leak secrets.

Run from the repository root:  python -m pytest agent/tests -q
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "agent" / "tools"))

import export  # noqa: E402
import manifest  # noqa: E402


def _committed() -> str:
    return (ROOT / manifest.MANIFEST_PATH).read_text(encoding="utf-8").replace("\r\n", "\n")


def test_manifest_is_regenerated_from_git():
    """A new or moved agent file changes the generated output; the committed copy must match it."""
    assert manifest.render() == _committed(), "run: python agent/tools/manifest.py --write"


def test_every_backend_agent_path_is_listed():
    text = _committed()
    tracked = manifest.tracked()
    missing = [p for p in tracked if manifest.in_scope(p) and f"`{p}`" not in text]
    assert not missing, f"agent-related paths missing from MANIFEST.md: {missing}"


def test_no_unassigned_and_no_stale_rows():
    text = _committed()
    assert "## Unassigned" not in text
    tracked = set(manifest.tracked())
    listed = re.findall(r"^\| `([^`]+)` \|", text, re.M)
    stale = [p for p in listed if p not in tracked]
    assert not stale, f"listed but not tracked: {stale}"


def test_export_refuses_env_keys_and_secret_values():
    env = [export.Item("platform.env", b"PLATFORM_AGENT_ENABLED=true\n")]
    key = [export.Item("monolith/application/server.pem", b"x")]
    leak = [export.Item("monolith/application/config.py", b'TOKEN = "' + b"a" * 30 + b'"\n')]
    clean = [export.Item("monolith/application/config.py", b"ENGINE = 'deepagents'\n")]
    assert export.check_items(env) and export.check_items(key) and export.check_items(leak)
    assert export.check_items(clean) == []
