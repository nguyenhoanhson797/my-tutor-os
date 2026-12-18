"""Subagent CLI children must not inherit the API process's secrets (audit F2, item 494).

The consult/stream children were allowlisted in #447, and the long-lived ``<cli> serve``
process in #525. This file covers the remaining #447 siblings at a venue a PR job actually
runs (``tests/platform``): the bounded probe and model-listing spawns that still launched
with no ``env=`` at all.

Every arm here runs the real spawn path and reads the child's own view of its environment;
none inspects a kwargs dict, because the defect being guarded is precisely what the parent
hands down rather than what it records.
"""

from __future__ import annotations

import asyncio
import json
import sys

import pytest

SENTINEL_SIGNING_KEY = "sentinel-signing-key-do-not-use"
SENTINEL_DATABASE_URL = "postgres://sentinel-db-do-not-use"
SENTINEL_PROVIDER_KEY = "sk-sentinel-provider-do-not-use"

_REPORT_SCRIPT = (
    "import json, os, pathlib, sys;"
    "pathlib.Path(sys.argv[1]).write_text(json.dumps({"
    "'signing': os.environ.get('PLATFORM_SIGNING_KEY'),"
    "'database': os.environ.get('DATABASE_URL'),"
    "'provider': os.environ.get('ANTHROPIC_API_KEY'),"
    "'codex_home': os.environ.get('CODEX_HOME'),"
    "'path': bool(os.environ.get('PATH')),"
    "}), encoding='utf-8')"
)


@pytest.fixture
def sentinel_secrets(monkeypatch):
    """Plant server secrets in the parent the way a deployment has them."""
    monkeypatch.setenv("PLATFORM_SIGNING_KEY", SENTINEL_SIGNING_KEY)
    monkeypatch.setenv("DATABASE_URL", SENTINEL_DATABASE_URL)
    monkeypatch.setenv("ANTHROPIC_API_KEY", SENTINEL_PROVIDER_KEY)


def _read_report(path):
    return json.loads(path.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# Item 494: the bounded probes and model listings
# ---------------------------------------------------------------------------


def test_probe_command_child_does_not_see_server_secrets(tmp_path, sentinel_secrets, monkeypatch):
    """``backend_probe.run_command`` is a real spawn; its child must be scrubbed."""
    from mytutoros.services.subagent import backend_probe

    report = tmp_path / "probe-env.json"
    monkeypatch.setattr(
        asyncio,
        "create_subprocess_exec",
        _probe_spawn(sys.executable, report),
    )
    monkeypatch.setattr(backend_probe, "find_binary", lambda name, path=None: sys.executable)

    asyncio.run(backend_probe.run_command(["codex", "--version"], 30.0))

    seen = _read_report(report)
    assert seen["signing"] is None
    assert seen["database"] is None
    assert seen["provider"] is None
    assert SENTINEL_SIGNING_KEY not in report.read_text(encoding="utf-8")
    # A probe still finds its binary and can run.
    assert seen["path"]


def test_opencode_model_listing_child_does_not_see_server_secrets(
    tmp_path, sentinel_secrets, monkeypatch
):
    """``models._list_cli_models`` spawns the opencode/MiMo model list."""
    from mytutoros.services.subagent import models

    report = tmp_path / "opencode-models-env.json"
    monkeypatch.setattr(asyncio, "create_subprocess_exec", _probe_spawn(sys.executable, report))

    asyncio.run(models._list_cli_models("opencode"))

    seen = _read_report(report)
    assert seen["signing"] is None
    assert seen["database"] is None
    assert seen["provider"] is None
    assert SENTINEL_SIGNING_KEY not in report.read_text(encoding="utf-8")
    assert seen["path"]


def test_antigravity_model_listing_child_does_not_see_server_secrets(
    tmp_path, sentinel_secrets, monkeypatch
):
    """``models._run_antigravity_models`` spawns ``agy models``."""
    from mytutoros.services.subagent import models

    report = tmp_path / "agy-env.json"
    monkeypatch.setattr(asyncio, "create_subprocess_exec", _probe_spawn(sys.executable, report))

    asyncio.run(models._run_antigravity_models("agy"))

    seen = _read_report(report)
    assert seen["signing"] is None
    assert seen["database"] is None
    assert seen["provider"] is None
    assert seen["path"]


def test_codex_model_listing_child_keeps_codex_home_and_drops_secrets(
    tmp_path, sentinel_secrets, monkeypatch
):
    """``codex_models._run_debug_models``: secrets out, but ``CODEX_HOME`` still reaches Codex.

    ``CODEX_HOME`` names the CLI's own config directory and is resolved by the parent; carrying
    it is what lets the child read the same catalog. It is named at this spawn site only, so
    other backends never receive it.
    """
    from mytutoros.services.subagent import codex_models

    codex_home = tmp_path / "codex-home"
    monkeypatch.setenv("CODEX_HOME", str(codex_home))
    report = tmp_path / "codex-env.json"
    monkeypatch.setattr(asyncio, "create_subprocess_exec", _probe_spawn(sys.executable, report))

    asyncio.run(codex_models._run_debug_models("codex"))

    seen = _read_report(report)
    assert seen["signing"] is None
    assert seen["database"] is None
    assert seen["provider"] is None
    assert seen["codex_home"] == str(codex_home)
    assert seen["path"]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _probe_spawn(executable: str, report):
    """A ``create_subprocess_exec`` replacement that reports the env the caller built.

    The caller's own argv is discarded and a probe is run instead; every other keyword
    (``env``, ``cwd``, ``stdin``/``stdout``/``stderr``, ``creationflags``) is passed
    through untouched, so the env under test is exactly the one the production path built.
    """
    real_exec = asyncio.create_subprocess_exec

    async def spawn(*_args, **kwargs):
        return await real_exec(executable, "-c", _REPORT_SCRIPT, str(report), **kwargs)

    return spawn
