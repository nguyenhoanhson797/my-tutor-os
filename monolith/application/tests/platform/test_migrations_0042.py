"""Migration 0042 extends the chain behind 0041 and leaves one head."""

from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory


def _scripts():
    return ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    )


def test_0042_extends_the_chain_behind_0041_and_leaves_one_head():
    scripts = _scripts()
    assert scripts.get_revision("0042_consent_and_rights").down_revision == "0041_provider_profiles"
    heads = scripts.get_heads()
    assert heads == ["0049_provider_profile_api_format"], "0049 extends this chain"
    assert scripts.get_revision("0043_rights_request_lifecycle").down_revision == (
        "0042_consent_and_rights"
    )
    reachable = [script.revision for script in scripts.walk_revisions("base", heads[0])]
    assert "0041_provider_profiles" in reachable
