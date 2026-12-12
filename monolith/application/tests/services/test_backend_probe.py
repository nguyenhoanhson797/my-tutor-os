"""Detection for the own-account backends (0.0.8 slice 1).

Every command is scripted. No real ``claude`` / ``codex`` / ``agy`` / ``opencode``
process is spawned, no prompt is sent and no auth file is opened: the tests feed
the tools' own output shapes through the injected runner.

The cases map one-to-one onto the contract: not installed, signed out, the two
backends whose models need ACP, Codex's six-model catalog, opencode's slug
parse, and the rule that detection writes nothing to disk and echoes no
credential.
"""

from __future__ import annotations

import asyncio
import builtins
import json
from pathlib import Path
import subprocess
import sys

import pytest

from mytutoros.services.subagent import backend_probe as probe
from mytutoros.services.subagent.backend_probe import CommandOutput, probe_backend

SPECS = {spec.id: spec for spec in probe.BACKEND_SPECS}


def _ok(output: str = "") -> CommandOutput:
    return CommandOutput(ran=True, returncode=0, output=output)


def _scripted(scripts: dict[tuple[str, ...], CommandOutput]):
    """A runner that answers from ``scripts`` and records every argv it saw."""
    calls: list[list[str]] = []

    async def run(command, timeout):
        calls.append(list(command))
        return scripts.get(tuple(command), CommandOutput(ran=False))

    return run, calls


async def _health(backend_id: str, scripts: dict[tuple[str, ...], CommandOutput]):
    run, calls = _scripted(scripts)
    return await probe_backend(SPECS[backend_id], run), calls


# ---- not installed / signed out ----------------------------------------------


@pytest.mark.asyncio
async def test_a_missing_binary_is_not_installed_and_probed_no_further() -> None:
    health, calls = await _health("claude", {})
    assert health.to_dict() == {
        "id": "claude",
        "label": "Claude Code",
        "installed": False,
        "version": "",
        "signed_in": None,
        "mode": "cli",
        "policy": "conditions",
        "mode_policies": {"cli": "conditions"},
        "available": False,
        "models_source": "none",
        "models": [],
        "reason": "not_installed",
    }
    # Only the version probe ran: no status command, no model command.
    assert calls == [["claude", "--version"]]


@pytest.mark.asyncio
async def test_a_signed_out_claude_is_installed_but_unavailable() -> None:
    health, _ = await _health(
        "claude",
        {
            ("claude", "--version"): _ok("2.1.332 (Claude Code)"),
            ("claude", "auth", "status"): _ok(
                json.dumps({"loggedIn": False, "authMethod": "none"})
            ),
        },
    )
    assert health.installed is True
    assert health.version == "2.1.332"
    assert health.signed_in is False
    assert health.available is False
    assert health.reason == "signed_out"


# ---- models ------------------------------------------------------------------


@pytest.mark.asyncio
async def test_claude_models_require_acp_and_never_scrape_its_tui() -> None:
    health, calls = await _health(
        "claude",
        {
            ("claude", "--version"): _ok("2.1.332 (Claude Code)"),
            ("claude", "auth", "status"): _ok(json.dumps({"loggedIn": True})),
        },
    )
    assert health.signed_in is True
    assert health.available is True
    assert health.models == []
    assert health.models_source == "none"
    assert health.reason == "models_require_acp"
    # Exactly two probes: nothing tried to read /model or a config file.
    assert calls == [["claude", "--version"], ["claude", "auth", "status"]]


@pytest.mark.asyncio
async def test_antigravity_carries_a_verdict_per_mode_not_one_wholesale_block() -> None:
    health, calls = await _health("antigravity", {("agy", "--version"): _ok("agy 1.4.2")})
    assert health.installed is True
    assert health.version == "1.4.2"
    # The driver runs `agy -p`: headless CLI mode, not ACP.
    assert health.mode == "cli"
    # agy has no non-interactive account status; null, never a token-file guess.
    assert health.signed_in is None
    # The CLI path the driver runs is allowed with conditions; ACP alone is
    # blocked, on the record and next to it on the wire.
    assert health.policy == "conditions"
    assert health.mode_policies == {"cli": "conditions", "acp": "blocked"}
    # Unknown sign-in is not a refusal at detection level: a turn could run.
    assert health.available is True
    assert health.models_source == "none"
    assert health.reason == "models_require_acp"
    assert calls == [["agy", "--version"]]


@pytest.mark.asyncio
async def test_a_blocked_operative_mode_stays_unavailable_even_when_signed_in(monkeypatch) -> None:
    # The invariant is the policy's, not the probe's: point the operative CLI
    # verdict at blocked, give agy a status command reporting a healthy
    # signed-in account, and it still must not be offered.
    from dataclasses import replace

    spec = replace(
        SPECS["antigravity"],
        status_args=("auth", "status"),
        mode_policies={"cli": probe.POLICY_BLOCKED, "acp": probe.POLICY_BLOCKED},
    )
    monkeypatch.setitem(probe._SIGNED_IN_READERS, "antigravity", lambda _out: True)
    run, _ = _scripted(
        {
            ("agy", "--version"): _ok("agy 1.4.2"),
            ("agy", "auth", "status"): _ok("logged in"),
        }
    )
    health = await probe_backend(spec, run)
    assert health.installed is True
    assert health.signed_in is True
    assert health.policy == "blocked"
    assert health.available is False


@pytest.mark.asyncio
async def test_every_backend_reports_its_terms_review_policy() -> None:
    run, _ = _scripted({})
    health = await probe.probe_backends(runner=run)
    assert {item.id: item.policy for item in health} == {
        "claude": "conditions",
        "codex": "pending",
        "antigravity": "conditions",
        "opencode": "conditions",
    }
    # And the per-mode split the wire contract carries beside the operative one:
    assert {item.id: item.mode_policies for item in health} == {
        "claude": {"cli": "conditions"},
        "codex": {"cli": "pending"},
        "antigravity": {"cli": "conditions", "acp": "blocked"},
        "opencode": {"cli": "conditions"},
    }


@pytest.mark.asyncio
async def test_codex_lists_its_six_native_models() -> None:
    catalog = {
        "models": [
            {"slug": f"gpt-5.{index}", "display_name": f"GPT-5.{index}"} for index in range(6)
        ]
    }
    health, calls = await _health(
        "codex",
        {
            ("codex", "--version"): _ok("codex-cli 0.132.0"),
            ("codex", "login", "status"): _ok("Logged in using ChatGPT"),
            ("codex", "debug", "models"): _ok(json.dumps(catalog)),
        },
    )
    assert health.version == "0.132.0"
    assert health.signed_in is True
    assert health.available is True
    assert health.models_source == "cli"
    assert health.reason is None
    assert len(health.models) == 6
    assert health.models[0] == {"id": "gpt-5.0", "label": "GPT-5.0"}
    # The refresh answered, so the bundled fallback was not needed.
    assert calls == [
        ["codex", "--version"],
        ["codex", "login", "status"],
        ["codex", "debug", "models"],
    ]


@pytest.mark.asyncio
async def test_codex_falls_back_to_the_catalog_shipped_in_the_binary() -> None:
    # The plain command refreshes over the network and can answer with nothing;
    # the bundled catalog is still the tool's own list.
    bundled = {"models": [{"slug": "gpt-5.5", "display_name": "GPT-5.5"}]}
    health, calls = await _health(
        "codex",
        {
            ("codex", "--version"): _ok("codex-cli 0.132.0"),
            ("codex", "login", "status"): _ok("Logged in using ChatGPT"),
            ("codex", "debug", "models"): _ok(""),
            ("codex", "debug", "models", "--bundled"): _ok(json.dumps(bundled)),
        },
    )
    assert health.models == [{"id": "gpt-5.5", "label": "GPT-5.5"}]
    assert health.models_source == "cli"
    assert calls[-1] == ["codex", "debug", "models", "--bundled"]


@pytest.mark.asyncio
async def test_codex_treats_a_valid_empty_catalog_as_unanswered() -> None:
    # The refresh can succeed with {"models":[]}; that is not "no models", it is
    # "nothing fetched". The bundled catalog answers instead of an empty picker.
    bundled = {
        "models": [
            {"slug": "gpt-5.5", "display_name": "GPT-5.5", "visibility": "list"},
            {"slug": "gpt-5.4", "display_name": "GPT-5.4", "visibility": "list"},
        ]
    }
    health, calls = await _health(
        "codex",
        {
            ("codex", "--version"): _ok("codex-cli 0.132.0"),
            ("codex", "login", "status"): _ok("Logged in using ChatGPT"),
            ("codex", "debug", "models"): _ok('{"models":[]}'),
            ("codex", "debug", "models", "--bundled"): _ok(json.dumps(bundled)),
        },
    )
    assert [model["id"] for model in health.models] == ["gpt-5.5", "gpt-5.4"]
    assert health.models_source == "cli"
    assert calls[-1] == ["codex", "debug", "models", "--bundled"]


@pytest.mark.asyncio
async def test_codex_hidden_models_are_not_offered() -> None:
    catalog = {
        "models": [
            {"slug": "gpt-5.5", "display_name": "GPT-5.5", "visibility": "list"},
            {
                "slug": "codex-auto-review",
                "display_name": "Codex Auto Review",
                "visibility": "hide",
            },
            # No visibility field predates the field; it stays a picker choice.
            {"slug": "legacy-model", "display_name": "Legacy"},
        ]
    }
    health, _ = await _health(
        "codex",
        {
            ("codex", "--version"): _ok("codex-cli 0.132.0"),
            ("codex", "login", "status"): _ok("Logged in using ChatGPT"),
            ("codex", "debug", "models"): _ok(json.dumps(catalog)),
        },
    )
    assert [model["id"] for model in health.models] == ["gpt-5.5", "legacy-model"]
    assert health.models_source == "cli"


@pytest.mark.asyncio
async def test_opencode_parses_provider_slugs_and_ignores_decoration() -> None:
    health, _ = await _health(
        "opencode",
        {
            ("opencode", "--version"): _ok("opencode v2.4.2"),
            ("opencode", "auth", "list"): _ok(
                "OpenCode Go    OpenCode Go    stored\nOpenAI         OPENAI_API_KEY environment\n"
            ),
            ("opencode", "models"): _ok(
                "aibox/ds/deepseek-flash\nmodels.dev refreshed\n  ltn/claude-opus-5-5  \n"
            ),
        },
    )
    assert health.version == "2.4.2"
    assert health.signed_in is True
    assert health.models_source == "cli"
    assert health.models == [
        {"id": "aibox/ds/deepseek-flash", "label": "aibox/ds/deepseek-flash"},
        {"id": "ltn/claude-opus-5-5", "label": "ltn/claude-opus-5-5"},
    ]


@pytest.mark.asyncio
async def test_a_failing_model_command_is_an_error_not_a_signed_out_verdict() -> None:
    health, _ = await _health(
        "codex",
        {
            ("codex", "--version"): _ok("codex-cli 0.132.0"),
            ("codex", "login", "status"): _ok("Logged in using ChatGPT"),
            ("codex", "debug", "models"): CommandOutput(ran=True, returncode=2, output="boom"),
            ("codex", "debug", "models", "--bundled"): CommandOutput(
                ran=True, returncode=2, output="boom"
            ),
        },
    )
    assert health.available is True  # a turn can still run
    assert health.signed_in is True
    assert health.models == []
    assert health.models_source == "none"
    assert health.reason == "error"


# ---- safety ------------------------------------------------------------------


@pytest.mark.asyncio
async def test_no_status_output_is_echoed_and_no_field_is_invented() -> None:
    secret = "sk-live-4d9a1c7e55f2b8a6"
    health, _ = await _health(
        "claude",
        {
            ("claude", "--version"): _ok("2.1.332 (Claude Code)"),
            ("claude", "auth", "status"): _ok(
                json.dumps({"loggedIn": True, "access_token": secret})
            ),
        },
    )
    payload = json.dumps(health.to_dict())
    assert secret not in payload
    assert set(health.to_dict()) == {
        "id",
        "label",
        "installed",
        "version",
        "signed_in",
        "mode",
        "policy",
        "mode_policies",
        "available",
        "models_source",
        "models",
        "reason",
    }


@pytest.mark.asyncio
async def test_detection_writes_nothing_to_disk(monkeypatch, tmp_path) -> None:
    """Detection is a read: it must never create a session, cache or log file."""
    real_open = builtins.open

    def guarded_open(file, mode="r", *args, **kwargs):
        if any(flag in mode for flag in ("w", "a", "x", "+")):
            raise AssertionError(f"detection tried to write {file!r}")
        return real_open(file, mode, *args, **kwargs)

    def forbidden(*args, **kwargs):
        raise AssertionError("detection tried to write to disk")

    monkeypatch.setattr(builtins, "open", guarded_open)
    monkeypatch.setattr(Path, "write_text", forbidden)
    monkeypatch.setattr(Path, "write_bytes", forbidden)
    monkeypatch.setattr(Path, "mkdir", forbidden)

    scripts = {
        ("claude", "--version"): _ok("2.1.332 (Claude Code)"),
        ("claude", "auth", "status"): _ok(json.dumps({"loggedIn": True})),
        ("codex", "--version"): _ok("codex-cli 0.132.0"),
        ("codex", "login", "status"): _ok("Logged in using ChatGPT"),
        ("codex", "debug", "models"): _ok('{"models":[]}'),
        ("agy", "--version"): _ok("agy 1.4.2"),
        ("opencode", "--version"): _ok("opencode v2.4.2"),
        ("opencode", "auth", "list"): _ok("OpenCode Go  OpenCode Go  stored"),
        ("opencode", "models"): _ok("aibox/ds/deepseek-flash"),
    }
    run, _ = _scripted(scripts)
    health = await probe.probe_backends(runner=run)
    assert [item.id for item in health] == [
        "claude",
        "codex",
        "antigravity",
        "opencode",
    ]
    assert all(item.installed for item in health)


# ---- binary discovery --------------------------------------------------------


def test_find_binary_falls_back_to_a_known_install_directory(monkeypatch) -> None:
    shim = r"C:\Users\learner\AppData\Roaming\npm\codex.CMD"
    seen: list[str | None] = []

    def fake_which(name, path=None):
        seen.append(path)
        return shim if path else None

    monkeypatch.setattr(probe.shutil, "which", fake_which)
    assert probe.find_binary("codex") == shim
    # The caller's PATH was tried first, then the known install directories.
    assert seen[0] is None
    assert seen[1]


@pytest.mark.parametrize(
    ("banner", "version"),
    [
        ("2.1.332 (Claude Code)", "2.1.332"),
        ("codex-cli 0.132.0", "0.132.0"),
        ("opencode v2.4.2", "2.4.2"),
        ("agy 1.4.2-beta.1", "1.4.2-beta.1"),
        ("", ""),
    ],
)
def test_version_banners_reduce_to_the_number(banner: str, version: str) -> None:
    assert probe.parse_version(banner) == version


# ---- the tutor's save-side verdict (0.0.8 slice 2a) ------------------------------------------


def _selectable(health):
    return probe.selectable_for_tutor(health)


@pytest.mark.asyncio
async def test_a_signed_in_claude_is_selectable() -> None:
    health, _ = await _health(
        "claude",
        {
            ("claude", "--version"): _ok("2.1.332 (Claude Code)"),
            ("claude", "auth", "status"): _ok('{"loggedIn": true}'),
        },
    )
    assert _selectable(health) == (True, None)


@pytest.mark.asyncio
async def test_an_unknown_sign_in_is_not_a_confirmation() -> None:
    health, _ = await _health(
        "claude",
        {
            ("claude", "--version"): _ok("2.1.332 (Claude Code)"),
            ("claude", "auth", "status"): _ok("not json at all"),
        },
    )
    assert health.available is True
    assert _selectable(health) == (False, "sign_in_unknown")


@pytest.mark.asyncio
async def test_codex_stays_unselectable_while_its_policy_is_pending() -> None:
    health, _ = await _health(
        "codex",
        {
            ("codex", "--version"): _ok("codex-cli 0.132.0"),
            ("codex", "login", "status"): _ok("Logged in using ChatGPT"),
        },
    )
    assert health.available is True
    assert _selectable(health) == (False, "policy_pending")


# ---- the antigravity verdict is per mode (D4) ---------------------------------


@pytest.mark.asyncio
async def test_an_installed_signed_in_antigravity_cli_is_selectable(monkeypatch) -> None:
    """The CLI path is selectable once the tool's own status says signed in."""
    from dataclasses import replace

    spec = replace(SPECS["antigravity"], status_args=("auth", "status"))
    monkeypatch.setitem(probe._SIGNED_IN_READERS, "antigravity", lambda _out: True)
    run, calls = _scripted(
        {
            ("agy", "--version"): _ok("agy 1.4.2"),
            ("agy", "auth", "status"): _ok("logged in"),
        }
    )
    health = await probe_backend(spec, run)
    assert health.signed_in is True
    assert _selectable(health) == (True, None)
    # Only the tool's own commands ran: no token, cookie or auth file is read.
    assert calls == [["agy", "--version"], ["agy", "auth", "status"]]


@pytest.mark.asyncio
async def test_an_installed_antigravity_cli_with_unknowable_sign_in_is_selectable() -> None:
    """The shipped case: agy has no status command (#1069), so signed_in is null.

    Unknown is not read as signed out and is not refused for a tool that cannot
    answer; the tutor turn still fails closed on the CLI's own credential check.
    """
    health, _ = await _health("antigravity", {("agy", "--version"): _ok("agy 1.4.2")})
    assert health.signed_in is None
    assert health.available is True
    assert _selectable(health) == (True, None)


def test_the_acp_verdict_stays_blocked_and_refuses_selection() -> None:
    # The citation of record lives on the spec's ACP entry: interactive ACP
    # only, no harness worker (google-antigravity/antigravity-cli#1493).
    assert SPECS["antigravity"].mode_policies["acp"] == "blocked"
    health = probe.BackendHealth(
        id="antigravity",
        label="Antigravity CLI",
        installed=True,
        version="1.4.2",
        mode="acp",
        policy="blocked",
        mode_policies={"cli": "conditions", "acp": "blocked"},
        available=False,
        reason=probe.MODELS_REQUIRE_ACP,
    )
    assert _selectable(health) == (False, "policy_blocked")


@pytest.mark.asyncio
async def test_a_not_installed_antigravity_cli_is_not_selectable() -> None:
    health, _ = await _health("antigravity", {})
    assert health.installed is False
    assert _selectable(health) == (False, "not_available")


@pytest.mark.asyncio
async def test_a_signed_out_antigravity_cli_is_not_selectable(monkeypatch) -> None:
    from dataclasses import replace

    spec = replace(SPECS["antigravity"], status_args=("auth", "status"))
    monkeypatch.setitem(probe._SIGNED_IN_READERS, "antigravity", lambda _out: False)
    run, _ = _scripted(
        {
            ("agy", "--version"): _ok("agy 1.4.2"),
            ("agy", "auth", "status"): _ok("not logged in"),
        }
    )
    health = await probe_backend(spec, run)
    assert health.signed_in is False
    assert health.available is False
    assert _selectable(health) == (False, "not_available")


@pytest.mark.asyncio
async def test_opencode_waits_for_its_per_provider_guard() -> None:
    health, _ = await _health(
        "opencode",
        {
            ("opencode", "--version"): _ok("opencode 2.4.2"),
            ("opencode", "auth", "list"): _ok("anthropic  claude-pro  api  stored"),
        },
    )
    assert health.available is True
    assert _selectable(health) == (False, "provider_guard")


@pytest.mark.asyncio
async def test_a_missing_or_signed_out_tool_is_not_selectable() -> None:
    missing, _ = await _health("claude", {})
    assert _selectable(missing) == (False, "not_available")
    signed_out, _ = await _health(
        "claude",
        {
            ("claude", "--version"): _ok("2.1.332 (Claude Code)"),
            ("claude", "auth", "status"): _ok('{"loggedIn": false}'),
        },
    )
    assert _selectable(signed_out) == (False, "not_available")


# ---- hidden spawn + probe cache (item 253) -----------------------------------
#
# Opening AI & Models spawned every CLI probe through a console host, so each
# load flashed a window per command. Two fixes: probe spawns pass
# CREATE_NO_WINDOW on Windows, and the live probe result is cached briefly so
# repeated loads (and the per-turn pre-check) do not respawn the whole set.


@pytest.fixture(autouse=True)
def _fresh_probe_cache():
    probe.invalidate_probe_cache()
    yield
    probe.invalidate_probe_cache()


class _FakeProcess:
    def __init__(self, out: bytes = b"tool 1.2.3\n") -> None:
        self._out = out
        self.returncode = 0

    async def communicate(self):
        return self._out, None

    async def wait(self):
        return self.returncode

    def kill(self) -> None:
        pass

    def terminate(self) -> None:
        pass


def _windowless(monkeypatch) -> None:
    """Pretend to be on Windows for the spawn-kwargs helpers."""
    monkeypatch.setattr(subprocess, "CREATE_NO_WINDOW", 0x08000000, raising=False)
    monkeypatch.setattr("os.name", "nt")


def test_no_window_kwargs_track_the_platform(monkeypatch) -> None:
    from mytutoros.services.subagent.process import no_window_kwargs

    _windowless(monkeypatch)
    assert no_window_kwargs() == {"creationflags": 0x08000000}
    monkeypatch.setattr("os.name", "posix")
    assert no_window_kwargs() == {}


@pytest.mark.asyncio
async def test_run_command_spawns_windowless_on_windows(monkeypatch) -> None:
    _windowless(monkeypatch)
    captured: dict = {}

    async def fake_exec(*args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return _FakeProcess()

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)
    monkeypatch.setattr(probe, "find_binary", lambda name, path=None: f"/fake/{name}")
    out = await probe.run_command(["claude", "--version"], 5.0)
    assert out.ok
    assert out.output == "tool 1.2.3"
    assert captured["kwargs"].get("creationflags") == 0x08000000


@pytest.mark.asyncio
async def test_probe_version_spawns_windowless_on_windows(monkeypatch) -> None:
    from mytutoros.services.subagent.process import probe_version

    _windowless(monkeypatch)
    captured: dict = {}

    async def fake_exec(*args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return _FakeProcess(b"1.2.3\n")

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)
    ok, text = await probe_version([sys.executable, "--version"])
    assert ok
    assert text == "1.2.3"
    assert captured["kwargs"].get("creationflags") == 0x08000000


@pytest.mark.asyncio
async def test_repeated_live_probes_within_the_ttl_reuse_the_cache(monkeypatch) -> None:
    calls: list[list[str]] = []

    async def fake_run(command, timeout):
        calls.append(list(command))
        return CommandOutput(ran=False)

    monkeypatch.setattr(probe, "run_command", fake_run)
    first = await probe.probe_backends()
    second = await probe.probe_backends()
    assert [item.id for item in first] == [item.id for item in second]
    # One version probe per backend in total, not one per load.
    assert len(calls) == 4

    # ``refresh`` always re-probes (the save-time path uses invalidation instead).
    await probe.probe_backends(refresh=True)
    assert len(calls) == 8


@pytest.mark.asyncio
async def test_the_probe_cache_expires_after_its_ttl(monkeypatch) -> None:
    calls: list[list[str]] = []

    async def fake_run(command, timeout):
        calls.append(list(command))
        return CommandOutput(ran=False)

    monkeypatch.setattr(probe, "run_command", fake_run)
    await probe.probe_backends()
    assert len(calls) == 4
    monkeypatch.setattr(probe, "_PROBE_CACHE_TTL_SECONDS", -1.0)
    await probe.probe_backends()
    assert len(calls) == 8


@pytest.mark.asyncio
async def test_an_injected_runner_bypasses_the_cache() -> None:
    run, calls = _scripted({})
    await probe.probe_backends(runner=run)
    await probe.probe_backends(runner=run)
    assert len(calls) == 8


@pytest.mark.asyncio
async def test_a_probe_that_failed_unexpectedly_is_not_cached(monkeypatch) -> None:
    calls: list[list[str]] = []

    async def flaky(command, timeout):
        calls.append(list(command))
        if command[0] == "claude":
            raise RuntimeError("boom")
        return CommandOutput(ran=False)

    monkeypatch.setattr(probe, "run_command", flaky)
    first = await probe.probe_backends()
    assert first[0].reason == "error"
    await probe.probe_backends()
    # Re-probed rather than served the failure from cache for the whole TTL.
    assert len(calls) == 8


@pytest.mark.asyncio
async def test_cached_results_are_copies_the_caller_cannot_poison(monkeypatch) -> None:
    async def fake_run(command, timeout):
        return CommandOutput(ran=False)

    monkeypatch.setattr(probe, "run_command", fake_run)
    first = await probe.probe_backends()
    first[0].models.append({"id": "x", "label": "x"})
    first[0].mode_policies["cli"] = "blocked"
    second = await probe.probe_backends()
    assert second[0].models == []
    assert second[0].mode_policies == {"cli": "conditions"}


def test_a_settings_save_probe_bypasses_the_cache(monkeypatch) -> None:
    from mytutoros.platform.agent import settings_service

    calls: list[list[str]] = []

    async def fake_run(command, timeout):
        calls.append(list(command))
        return CommandOutput(ran=False)

    monkeypatch.setattr(probe, "run_command", fake_run)
    asyncio.run(probe.probe_backends())
    assert len(calls) == 4
    # The save-time probe is documented as live; it must not serve (or leave) a
    # stale cached answer, even when tests replace the probe itself.
    monkeypatch.setattr(settings_service, "probe_backends", lambda: [])
    assert settings_service._run_backend_probe() == []
    asyncio.run(probe.probe_backends())
    assert len(calls) == 8


# ---- windowless turn/serve spawns + models seam kwargs (item 253 follow-up) --
#
# #381 covered the load-path probes. QA's condition: the two remaining spawn
# sites (a streamed turn via ``stream_process_lines`` and the long-running
# ``opencode serve``) go windowless too, cancellation of a windowless turn
# still tears the child down, and the models/codex seams carry the same
# spawn-kwargs pin as ``run_command``/``probe_version``.


class _FakeStreamReader:
    def __init__(self, *, block: bool = False) -> None:
        self._block = block

    async def read(self, _n: int) -> bytes:
        if self._block:
            await asyncio.sleep(60)
        return b""


class _FakeStreamProcess(_FakeProcess):
    def __init__(self, out: bytes = b"", *, block: bool = False) -> None:
        super().__init__(out)
        if block:
            self.returncode = None
        self.stdout = _FakeStreamReader(block=block)
        self.stderr = _FakeStreamReader(block=block)
        self.terminated = False

    def terminate(self) -> None:
        self.terminated = True
        self.returncode = -15


def _capture_exec(captured: dict, process):
    async def fake_exec(*args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return process

    return fake_exec


@pytest.mark.asyncio
async def test_streamed_turn_spawns_windowless_on_windows(monkeypatch) -> None:
    from mytutoros.services.subagent.process import stream_process_lines

    _windowless(monkeypatch)
    captured: dict = {}
    monkeypatch.setattr(
        asyncio, "create_subprocess_exec", _capture_exec(captured, _FakeStreamProcess())
    )
    items = [item async for item in stream_process_lines([sys.executable, "-c", "pass"])]
    assert items == [("exit", "0")]
    assert captured["kwargs"].get("creationflags") == 0x08000000


@pytest.mark.asyncio
async def test_cancelling_a_windowless_turn_still_terminates_the_child(monkeypatch) -> None:
    from contextlib import suppress

    from mytutoros.services.subagent.process import stream_process_lines

    _windowless(monkeypatch)
    captured: dict = {}
    process = _FakeStreamProcess(block=True)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", _capture_exec(captured, process))
    agen = stream_process_lines([sys.executable, "-c", "pass"])
    task = asyncio.create_task(agen.__anext__())
    await asyncio.sleep(0.05)
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
    with suppress(Exception):
        await agen.aclose()
    assert process.terminated
    assert captured["kwargs"].get("creationflags") == 0x08000000


@pytest.mark.asyncio
async def test_opencode_server_spawn_is_windowless_on_windows(monkeypatch) -> None:
    from mytutoros.services.subagent import opencode_server

    _windowless(monkeypatch)
    captured: dict = {}
    process = _FakeProcess()

    async def fake_ready(_handle) -> None:
        pass

    monkeypatch.setattr(opencode_server, "_wait_ready", fake_ready)
    monkeypatch.setattr(opencode_server, "resolve_cli_command", lambda cmd, path=None: list(cmd))
    monkeypatch.setattr(asyncio, "create_subprocess_exec", _capture_exec(captured, process))
    handle = await opencode_server._spawn(
        "opencode", cwd="", env_prefix="OPENCODE", username="opencode"
    )
    assert handle.process is process
    assert captured["kwargs"].get("creationflags") == 0x08000000


@pytest.mark.asyncio
async def test_codex_debug_models_spawn_is_windowless_on_windows(monkeypatch) -> None:
    from mytutoros.services.subagent import codex_models

    _windowless(monkeypatch)
    captured: dict = {}
    monkeypatch.setattr(codex_models, "resolve_cli_command", lambda cmd, path=None: list(cmd))
    monkeypatch.setattr(
        asyncio,
        "create_subprocess_exec",
        _capture_exec(captured, _FakeProcess(b'{"models": []}')),
    )
    _out, _err, code = await codex_models._run_debug_models("codex")
    assert code == 0
    assert captured["kwargs"].get("creationflags") == 0x08000000


@pytest.mark.asyncio
async def test_antigravity_models_spawn_is_windowless_on_windows(monkeypatch) -> None:
    from mytutoros.services.subagent import models as models_mod

    _windowless(monkeypatch)
    captured: dict = {}
    monkeypatch.setattr(models_mod, "resolve_cli_command", lambda cmd, path=None: list(cmd))
    monkeypatch.setattr(
        asyncio,
        "create_subprocess_exec",
        _capture_exec(captured, _FakeProcess(b"[]")),
    )
    _out, _err, code = await models_mod._run_antigravity_models("agy")
    assert code == 0
    assert captured["kwargs"].get("creationflags") == 0x08000000


@pytest.mark.asyncio
async def test_list_cli_models_spawn_is_windowless_on_windows(monkeypatch) -> None:
    from mytutoros.services.subagent import models as models_mod

    _windowless(monkeypatch)
    captured: dict = {}
    monkeypatch.setattr(models_mod, "resolve_cli_command", lambda cmd, path=None: list(cmd))
    monkeypatch.setattr(
        asyncio,
        "create_subprocess_exec",
        _capture_exec(captured, _FakeProcess(b"prov/model-x\n")),
    )
    result = await models_mod._list_cli_models("opencode")
    assert [option.slug for option in result] == ["prov/model-x"]
    assert captured["kwargs"].get("creationflags") == 0x08000000
