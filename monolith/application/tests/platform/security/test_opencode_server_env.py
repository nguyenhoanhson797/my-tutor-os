"""The managed ``<cli> serve`` child must not inherit the API process's secrets (#525, item 495).

Item 490 fixed ``opencode_server._spawn`` to build the long-lived server's environment from
the ``subprocess_env()`` allowlist instead of ``**os.environ``. The arm proving it landed in
``tests/services/test_subagent_backends.py``, a directory no PR job collects, so nothing ran
it on CI (item 495: a security arm nothing runs can rot silently).

This is that arm at a venue the ten platform shards do run. It exercises the real ``_spawn``
path and reads the child's own view of its environment — a kwargs-dict assertion would not
see the defect, because the defect is what the parent hands down.
"""

from __future__ import annotations

import asyncio
import json
import sys

import pytest


@pytest.mark.asyncio
async def test_opencode_server_spawn_does_not_see_server_secrets(tmp_path, monkeypatch) -> None:
    """Item 490 (audit finding X-f56a67b328): the long-lived serve child is scrubbed too.

    The server is started once and then answers every consult for its (CLI, cwd) key, so an
    environment inherited with ``**os.environ`` kept the signing key, database URL and provider
    keys alive for its whole lifetime. The real ``_spawn`` runs here; only its argv is swapped
    for a probe that reports the environment it was actually given, so the assertion is about
    the child's own view and not about a recorded kwargs dict.
    """
    from mytutoros.services.subagent import opencode_server

    monkeypatch.setenv("PLATFORM_SIGNING_KEY", "super-secret-signing-key")
    monkeypatch.setenv("DATABASE_URL", "postgres://db-secret")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-secret")

    report = tmp_path / "child-env.json"
    probe = (
        "import json, os, pathlib, sys;"
        "pathlib.Path(sys.argv[1]).write_text(json.dumps({"
        "'signing': os.environ.get('PLATFORM_SIGNING_KEY'),"
        "'database': os.environ.get('DATABASE_URL'),"
        "'provider': os.environ.get('ANTHROPIC_API_KEY'),"
        "'password': os.environ.get('OPENCODE_SERVER_PASSWORD'),"
        "'username': os.environ.get('OPENCODE_SERVER_USERNAME'),"
        "'path': bool(os.environ.get('PATH')),"
        "}), encoding='utf-8')"
    )
    real_exec = asyncio.create_subprocess_exec

    async def fake_exec(*_args, **kwargs):
        # The real spawn passes the CLI's serve argv; the probe ignores it and reports the env
        # _spawn actually built, while keeping stdin/stdout/stderr/cwd/creationflags untouched.
        return await real_exec(sys.executable, "-c", probe, str(report), **kwargs)

    async def ready(_handle) -> None:
        return None

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)
    monkeypatch.setattr(opencode_server, "_wait_ready", ready)

    handle = await opencode_server._spawn(
        sys.executable, cwd=str(tmp_path), env_prefix="OPENCODE", username="opencode"
    )
    try:
        await asyncio.wait_for(handle.process.wait(), timeout=60)
    finally:
        opencode_server._terminate_sync(handle)

    seen = json.loads(report.read_text(encoding="utf-8"))
    assert seen["signing"] is None
    assert seen["database"] is None
    assert seen["provider"] is None
    assert "super-secret-signing-key" not in report.read_text(encoding="utf-8")
    # The CLI's own server family and the operational vars it needs to run are still there.
    assert seen["password"]
    assert seen["username"] == "opencode"
    assert seen["path"]
