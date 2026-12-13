"""Authentication gate for the sandbox runner sidecar (audit F-82a4c2f89c,
F-5ed0da5d55).

The runner executes shell commands for whoever can reach its port. Before
this gate it required no credential at all, and the documented
``docker run -p 8900:8900`` published it on all interfaces — unauthenticated
code execution inside the sandbox container for any caller who could
connect. The fix is a per-deployment shared secret:

* the runner refuses to start without ``MYTUTOROS_SANDBOX_RUNNER_TOKEN``;
* ``POST /exec`` verifies ``Authorization: Bearer <token>`` (constant-time)
  before ``execute()`` is ever called — ``GET /health`` stays open because
  it executes nothing and container healthchecks depend on it;
* the app side (``RunnerSidecarBackend`` via ``SandboxSettings``) sends the
  same env-provided token, and a 401 surfaces as a clear token-mismatch
  error instead of a silent path.

``execute()`` itself stays a pure function (existing unit tests call it
directly); the gate lives at the HTTP boundary, which is the only place an
unauthenticated caller can arrive.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
import http.client
from http.server import ThreadingHTTPServer
import json
import sys
import threading
from typing import Any

import pytest

from mytutoros.services.sandbox import spec as sandbox_spec
from mytutoros.services.sandbox.backends import RunnerSidecarBackend
from mytutoros.services.sandbox.config import (
    RUNNER_TOKEN_ENV,
    SandboxSettings,
    build_backend,
)
from mytutoros.services.sandbox.runner import server as runner_server
from mytutoros.services.sandbox.spec import ExecRequest

TOKEN = "test-runner-token-do-not-use-in-prod"


# ---------------------------------------------------------------------------
# Wire constants must agree on both sides (server.py ships standalone in the
# runner image, so it cannot import them — equality is pinned here instead).
# ---------------------------------------------------------------------------


def test_token_env_and_header_constants_agree_everywhere() -> None:
    assert runner_server.RUNNER_TOKEN_ENV == RUNNER_TOKEN_ENV
    assert runner_server.RUNNER_TOKEN_ENV == sandbox_spec.RUNNER_TOKEN_ENV
    assert runner_server.RUNNER_AUTH_HEADER == sandbox_spec.RUNNER_AUTH_HEADER


# ---------------------------------------------------------------------------
# Token verification decision
# ---------------------------------------------------------------------------


def test_configured_token_strips_and_defaults_empty() -> None:
    assert runner_server.configured_runner_token({"MYTUTOROS_SANDBOX_RUNNER_TOKEN": " x "}) == "x"
    assert runner_server.configured_runner_token({}) == ""


@pytest.mark.parametrize(
    ("headers", "environ", "expected"),
    [
        ({"Authorization": f"Bearer {TOKEN}"}, {"MYTUTOROS_SANDBOX_RUNNER_TOKEN": TOKEN}, True),
        ({"Authorization": f"bearer {TOKEN}"}, {"MYTUTOROS_SANDBOX_RUNNER_TOKEN": TOKEN}, True),
        ({"Authorization": "Bearer wrong"}, {"MYTUTOROS_SANDBOX_RUNNER_TOKEN": TOKEN}, False),
        ({}, {"MYTUTOROS_SANDBOX_RUNNER_TOKEN": TOKEN}, False),
        ({"Authorization": TOKEN}, {"MYTUTOROS_SANDBOX_RUNNER_TOKEN": TOKEN}, False),
        # Fail closed: no configured token authorizes nobody, not even an
        # empty/absent credential that happens to "match".
        ({"Authorization": "Bearer "}, {}, False),
        ({}, {}, False),
        ({"Authorization": "Bearer x"}, {"MYTUTOROS_SANDBOX_RUNNER_TOKEN": "  "}, False),
    ],
)
def test_is_authorized(headers: dict[str, str], environ: dict[str, str], expected: bool) -> None:
    assert runner_server.is_authorized(headers, environ=environ) is expected


def test_main_refuses_to_start_without_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(RUNNER_TOKEN_ENV, raising=False)
    with pytest.raises(SystemExit):
        runner_server.main()


# ---------------------------------------------------------------------------
# HTTP boundary: unauthenticated requests never reach execute()
# ---------------------------------------------------------------------------


@pytest.fixture
def runner_url(monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    monkeypatch.setenv(RUNNER_TOKEN_ENV, TOKEN)
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), runner_server._Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{httpd.server_address[1]}"
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=5)


def _post_exec(url: str, headers: dict[str, str]) -> tuple[int, dict[str, Any]]:
    hostport = url.removeprefix("http://")
    host, port = hostport.rsplit(":", 1)
    conn = http.client.HTTPConnection(host, int(port), timeout=10)
    conn.request(
        "POST",
        "/exec",
        body=json.dumps({"command": "echo should-not-run"}),
        headers={"Content-Type": "application/json", **headers},
    )
    resp = conn.getresponse()
    body = json.loads(resp.read().decode("utf-8") or "{}")
    conn.close()
    return resp.status, body


def test_unauthenticated_exec_is_refused_before_execute(
    monkeypatch: pytest.MonkeyPatch, runner_url: str
) -> None:
    calls: list[dict[str, Any]] = []
    monkeypatch.setattr(
        runner_server, "execute", lambda payload: calls.append(payload) or {"stdout": "ran"}
    )

    status, body = _post_exec(runner_url, {})

    assert status == 401
    assert "unauthorized" in body["error"]
    assert calls == [], "execute() must not run for an unauthenticated caller"


def test_wrong_token_is_refused_before_execute(
    monkeypatch: pytest.MonkeyPatch, runner_url: str
) -> None:
    calls: list[dict[str, Any]] = []
    monkeypatch.setattr(
        runner_server, "execute", lambda payload: calls.append(payload) or {"stdout": "ran"}
    )

    status, _body = _post_exec(runner_url, {"Authorization": "Bearer nope"})

    assert status == 401
    assert calls == []


def test_authenticated_exec_reaches_execute(
    monkeypatch: pytest.MonkeyPatch, runner_url: str
) -> None:
    calls: list[dict[str, Any]] = []

    def fake_execute(payload: dict[str, Any]) -> dict[str, Any]:
        calls.append(payload)
        return {"stdout": "ran", "stderr": "", "exit_code": 0, "timed_out": False, "error": ""}

    monkeypatch.setattr(runner_server, "execute", fake_execute)

    status, body = _post_exec(runner_url, {"Authorization": f"Bearer {TOKEN}"})

    assert status == 200
    assert body["stdout"] == "ran"
    assert len(calls) == 1


# ---------------------------------------------------------------------------
# End to end through RunnerSidecarBackend against a real runner server
# ---------------------------------------------------------------------------


def _argv_request(marker: str) -> ExecRequest:
    return ExecRequest.of_argv([sys.executable, "-c", f"print({marker!r})"])


def test_backend_with_token_executes(runner_url: str) -> None:
    backend = RunnerSidecarBackend(runner_url, token=TOKEN)
    result = asyncio.run(backend.exec(_argv_request("runner-ok")))

    assert result.error == ""
    assert "runner-ok" in result.stdout


def test_backend_with_wrong_token_is_refused_and_runs_nothing(runner_url: str) -> None:
    backend = RunnerSidecarBackend(runner_url, token="wrong-token")
    result = asyncio.run(backend.exec(_argv_request("should-not-print")))

    assert "401" in result.error
    assert "should-not-print" not in result.stdout


def test_backend_without_token_is_refused_and_runs_nothing(runner_url: str) -> None:
    backend = RunnerSidecarBackend(runner_url)
    result = asyncio.run(backend.exec(_argv_request("should-not-print")))

    assert "401" in result.error
    assert "should-not-print" not in result.stdout


def test_settings_from_env_carries_token_into_backend(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(RUNNER_TOKEN_ENV, TOKEN)
    monkeypatch.setenv("MYTUTOROS_SANDBOX_RUNNER_URL", "http://sandbox-runner:8900")

    settings = SandboxSettings.from_env()
    backend = build_backend(settings)

    assert settings.runner_token == TOKEN
    assert isinstance(backend, RunnerSidecarBackend)
    assert backend._token == TOKEN
