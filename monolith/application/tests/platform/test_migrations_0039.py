"""The two item-5 migrations stay one linear chain behind a single head."""

from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory


def _scripts():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )


def test_0039_and_0040_extend_the_chain_and_leave_one_head():
    scripts = _scripts()
    assert scripts.get_revision("0039_signup_allowlist").down_revision == "0038_agent_backend_prefs"
    assert scripts.get_revision("0040_funnel_events").down_revision == "0039_signup_allowlist"
    head = scripts.get_current_head()
    assert scripts.get_heads() == [head]
    reachable = [script.revision for script in scripts.walk_revisions("base", head)]
    assert "0039_signup_allowlist" in reachable
    assert "0040_funnel_events" in reachable
