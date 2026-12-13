"""Sandbox runner sidecar HTTP server (standard-library only).

This process runs *inside* the dedicated ``sandbox-runner`` container and is the
only place where untrusted shell commands are actually executed. The main app
never runs them itself; it submits work here over HTTP
(:class:`mytutoros.services.sandbox.backends.RunnerSidecarBackend`).

Design constraints:
  * No third-party deps (no FastAPI/Flask): the runner image must stay tiny and
    free of heavy frameworks. We use :mod:`http.server` directly.
  * Defence in depth: the container already drops privileges (non-root
    ``runner`` user, ``cap_drop: ALL``, ``no-new-privileges``, read-only rootfs
    — see ``Dockerfile.runner`` / ``docker-compose.yml``). On top of that we
    apply per-command resource limits via :func:`resource.setrlimit`.

Wire contract (must match ``RunnerSidecarBackend``):

  ``GET  /health`` -> 200, any body, means alive (unauthenticated: it
                      executes nothing, and container healthchecks use it).
  ``POST /exec``   -> requires ``Authorization: Bearer <token>`` matching
                      ``MYTUTOROS_SANDBOX_RUNNER_TOKEN`` (401 otherwise,
                      before ``execute()`` runs); request/response JSON
                      described by the dataclasses in
                      :mod:`mytutoros.services.sandbox.spec`. Request::

      {
        "command": "str",                 # shell string; used when argv is absent
        "argv": ["str", ...],             # optional; when present, run WITHOUT a shell
        "workdir": "str | null",          # path inside the container
        "env": {"K": "V"},
        "mounts": [{"host_path": "...",     # informational only (see below)
                    "sandbox_path": "...",
                    "read_only": true}],
        "limits": {"timeout_s": 30, "memory_mb": 512,
                   "cpu_seconds": 30, "max_output_chars": 10000}
      }

  Response::

      {"stdout": "...", "stderr": "...", "exit_code": 0,
       "timed_out": false, "error": ""}

  ``error`` is non-empty *only* when the runner itself failed (bad JSON,
  spawn error, ...), never merely because the command exited non-zero.

Argv note:
  The app sends ``command`` and ``argv`` together and they describe the same
  execution (``command == shlex.join(argv)``). ``argv`` wins here, so a caller
  that assembles arguments from model output runs with no shell in the path and
  shell metacharacters cannot matter. A runner image predating this field simply
  ignores it and runs the shell string, which is why both are sent — during a
  rolling deploy either image may be the one serving the request.

Mounts note:
  This server does **not** perform any mounting. Compose maps the selected
  content workspace to ``/workspace`` in both services, read-only here except
  for the nested ``/workspace/outputs`` bind. We only validate the request's
  ``mounts`` shape; ``workdir`` must also remain below the configured writable
  root (``MYTUTOROS_RUNNER_ALLOWED_WORKDIRS``).
"""

from __future__ import annotations

import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import subprocess
import sys
import threading
import traceback
from typing import Any

try:
    import resource
except ImportError:  # pragma: no cover - non-POSIX platforms (e.g. Windows)
    resource = None  # type: ignore[assignment]

# Port to listen on inside the container; overridable for local testing.
DEFAULT_PORT = 8900

# Authentication (audit F-82a4c2f89c/F-5ed0da5d55): /exec runs shell
# commands, so it requires the per-deployment shared secret from
# RUNNER_TOKEN_ENV, presented as ``Authorization: Bearer <token>``. These
# literals mirror spec.RUNNER_TOKEN_ENV / spec.RUNNER_AUTH_HEADER — this
# file ships standalone in the runner image and cannot import the package;
# the test suite pins the equality. The server refuses to start without a
# token, and is_authorized fails closed when none is configured.
RUNNER_TOKEN_ENV = "MYTUTOROS_SANDBOX_RUNNER_TOKEN"
RUNNER_AUTH_HEADER = "Authorization"

# Hard cap on the request body we are willing to read, to avoid a hostile or
# buggy caller exhausting memory before we even parse the command.
_MAX_REQUEST_BYTES = 4 * 1024 * 1024

# Fallback ceilings used when the caller omits a limit (mirrors
# ResourceLimits defaults in spec.py).
_DEFAULT_TIMEOUT_S = 30
_DEFAULT_MEMORY_MB = 512
_DEFAULT_CPU_SECONDS = 30
_DEFAULT_MAX_OUTPUT_CHARS = 10_000

# Hard per-stream ceiling on captured output (audit F-7068ade4ee): past this
# many bytes (or 8x the caller's retained cap, whichever is larger) the
# command is killed instead of being drained until the timeout, so one
# runaway command cannot spin the shared runner. Retention itself is always
# bounded by the caller's max_output_chars head+tail sample either way.
_HARD_OUTPUT_CEILING_MIN = 1_000_000
_HARD_OUTPUT_CEILING_MULTIPLIER = 8

# Generous file-descriptor ceiling: high enough for normal tooling (git, build
# steps), low enough to bound a runaway fd leak.
_RLIMIT_NOFILE = 4096

# POSIX-only: setrlimit / preexec_fn are not available on Windows. The runner
# always ships in a Linux container, but guard so the module stays importable
# (e.g. for syntax checks / unit tests) on any platform.
_POSIX = os.name == "posix"


def configured_runner_token(environ: Any = None) -> str:
    """The configured shared secret, stripped; ``""`` when unset."""
    source = os.environ if environ is None else environ
    return str(source.get(RUNNER_TOKEN_ENV) or "").strip()


def _bearer_token(headers: Any) -> str:
    """Extract the Bearer credential from *headers* (mapping or HTTPMessage)."""
    value = None
    get = getattr(headers, "get", None)
    if callable(get):
        value = get(RUNNER_AUTH_HEADER)
    if value is None and hasattr(headers, "items"):
        for key, item in headers.items():
            if str(key).lower() == RUNNER_AUTH_HEADER.lower():
                value = item
                break
    if not isinstance(value, str):
        return ""
    scheme, _, credential = value.partition(" ")
    if scheme.lower() != "bearer":
        return ""
    return credential.strip()


def is_authorized(headers: Any, environ: Any = None) -> bool:
    """True only when *headers* present the configured token.

    Constant-time comparison, and fail closed: with no token configured
    nobody is authorized (an absent credential must never "match" an
    absent secret).
    """
    expected = configured_runner_token(environ)
    if not expected:
        return False
    provided = _bearer_token(headers)
    if not provided:
        return False
    return hmac.compare_digest(
        provided.encode("utf-8", "surrogatepass"),
        expected.encode("utf-8", "surrogatepass"),
    )


class _BoundedCapture:
    """Drain one output pipe on a reader thread, retaining bounded head+tail.

    Memory stays O(max_chars) no matter how much the command writes: the
    middle of the stream is counted and discarded as it arrives (mirrors
    ``backends._capture_limited``). Past the hard ceiling the command is
    killed once, so an unbounded emitter cannot keep the shared runner busy
    until the wall-clock timeout either (audit F-7068ade4ee).
    """

    def __init__(
        self,
        stream: Any,
        max_chars: int,
        hard_ceiling: int,
        proc: subprocess.Popen,
    ) -> None:
        self._stream = stream
        self._max_chars = max_chars
        self._hard_ceiling = hard_ceiling
        self._proc = proc
        self._lock = threading.Lock()
        self._head = bytearray()
        self._tail = bytearray()
        self._total = 0
        self._ceiling_hit = False

    def run(self) -> None:
        if self._stream is None:
            return
        while True:
            try:
                chunk = self._stream.read1(64 * 1024)
            except (OSError, ValueError):
                return
            if not chunk:
                return
            overflow = b""
            with self._lock:
                self._total += len(chunk)
                head_capacity = self._max_chars - len(self._head)
                if head_capacity > 0:
                    accepted = chunk[:head_capacity]
                    self._head.extend(accepted)
                    overflow = chunk[len(accepted) :]
                else:
                    overflow = chunk
                if overflow:
                    self._tail.extend(overflow)
                    if len(self._tail) > self._max_chars:
                        del self._tail[: len(self._tail) - self._max_chars]
                past_ceiling = self._total > self._hard_ceiling
            if past_ceiling and not self._ceiling_hit:
                self._ceiling_hit = True
                try:
                    self._proc.kill()
                except OSError:
                    pass

    def render(self) -> str:
        """Assemble the retained sample with the usual head+tail elision."""
        with self._lock:
            head = bytes(self._head)
            tail = bytes(self._tail)
            total = self._total
        if total <= self._max_chars:
            return head.decode("utf-8", errors="replace")
        half = self._max_chars // 2
        prefix = head[:half] if half else b""
        suffix = tail[-half:] if half else b""
        dropped = total - self._max_chars
        marker = f"\n\n... ({dropped:,} chars truncated) ...\n\n"
        return (
            prefix.decode("utf-8", errors="replace")
            + marker
            + suffix.decode("utf-8", errors="replace")
        )


def _build_preexec_fn(memory_mb: int, cpu_seconds: int):
    """Return a ``preexec_fn`` that applies rlimits in the forked child (POSIX).

    The closure runs after ``fork`` and before ``exec`` in the child process,
    so the limits apply to the command and everything it spawns. Returns
    ``None`` on non-POSIX platforms (no rlimit support there).

    Notes on portability:
      * ``RLIMIT_AS`` (address space) is the most portable memory cap but it
        bounds *virtual* memory, not RSS. Some runtimes (notably the JVM, and
        occasionally glibc/threaded allocators) reserve large virtual ranges
        and may fail under a tight ``RLIMIT_AS`` even with low real usage. The
        compose ``mem_limit`` (cgroup-enforced RSS) is the authoritative
        backstop; this rlimit is a cheap secondary guard.
      * ``RLIMIT_CPU`` counts CPU seconds, not wall-clock; wall-clock is
        enforced separately via ``subprocess`` ``timeout``.
    """
    if not _POSIX:
        return None

    def _apply() -> None:
        # Address space (bytes). Cap virtual memory as a secondary guard.
        if memory_mb > 0 and resource is not None:
            mem_bytes = memory_mb * 1024 * 1024
            try:
                resource.setrlimit(resource.RLIMIT_AS, (mem_bytes, mem_bytes))  # type: ignore[attr-defined]
            except (ValueError, OSError):
                pass
        # CPU time (seconds). SIGXCPU/SIGKILL the child if it burns this much CPU.
        if cpu_seconds > 0 and resource is not None:
            try:
                resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))  # type: ignore[attr-defined]
            except (ValueError, OSError):
                pass
        # Open file descriptors.
        if resource is not None:
            try:
                resource.setrlimit(resource.RLIMIT_NOFILE, (_RLIMIT_NOFILE, _RLIMIT_NOFILE))  # type: ignore[attr-defined]
            except (ValueError, OSError):
                pass

    return _apply


# Workdirs must stay inside the workspace's writable outputs tree (defence in
# depth: the app only sends turn-output paths; anything else means a bug or a
# forged request). Colon-separated, overridable per deployment.
_ALLOWED_WORKDIR_ROOTS = [
    root
    for root in os.environ.get(
        "MYTUTOROS_RUNNER_ALLOWED_WORKDIRS",
        "/workspace/outputs",
    ).split(":")
    if root
]


def _workdir_violation(workdir: str) -> str:
    """Return a rejection reason, or '' when *workdir* is acceptable."""
    resolved = os.path.realpath(workdir)
    for root in _ALLOWED_WORKDIR_ROOTS:
        root_real = os.path.realpath(root)
        if resolved == root_real or resolved.startswith(root_real + os.sep):
            return ""
    return (
        f"workdir {workdir!r} is outside the shared workspace roots "
        f"({':'.join(_ALLOWED_WORKDIR_ROOTS)}); refusing to execute"
    )


def execute(payload: dict[str, Any]) -> dict[str, Any]:
    """Run one command described by *payload* and return the response dict.

    Never raises for command-level failures (those land in ``exit_code`` /
    ``stderr``); only the runner's own failures populate ``error``.
    """
    command = payload.get("command")
    if not isinstance(command, str) or not command:
        return _error_result("missing or empty 'command'")

    raw_argv = payload.get("argv") or []
    if not isinstance(raw_argv, list):
        return _error_result("'argv' must be a list of strings")
    if any(not isinstance(item, str) for item in raw_argv):
        return _error_result("'argv' must be a list of strings")
    argv: list[str] = list(raw_argv)

    workdir = payload.get("workdir") or None
    if workdir is not None and not isinstance(workdir, str):
        return _error_result("'workdir' must be a string or null")
    if workdir is not None:
        reason = _workdir_violation(workdir)
        if reason:
            return _error_result(reason)

    # Build the child environment. The caller's env fully replaces ours except
    # for PATH, which we always provide so basic tooling resolves even if the
    # caller sends an empty env.
    raw_env = payload.get("env") or {}
    if not isinstance(raw_env, dict):
        return _error_result("'env' must be an object")
    env: dict[str, str] = {"PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin")}
    for key, value in raw_env.items():
        env[str(key)] = str(value)

    # Mounts are informational here — the compose volume layout does the real
    # work (see module docstring). We only validate the shape so a malformed
    # request fails loudly rather than silently.
    mounts = payload.get("mounts") or []
    if not isinstance(mounts, list):
        return _error_result("'mounts' must be a list")

    limits = payload.get("limits") or {}
    if not isinstance(limits, dict):
        return _error_result("'limits' must be an object")
    timeout_s = _int(limits.get("timeout_s"), _DEFAULT_TIMEOUT_S)
    memory_mb = _int(limits.get("memory_mb"), _DEFAULT_MEMORY_MB)
    cpu_seconds = _int(limits.get("cpu_seconds"), _DEFAULT_CPU_SECONDS)
    max_output_chars = _int(limits.get("max_output_chars"), _DEFAULT_MAX_OUTPUT_CHARS)

    preexec_fn = _build_preexec_fn(memory_mb, cpu_seconds)

    hard_ceiling = max(
        _HARD_OUTPUT_CEILING_MIN,
        max_output_chars * _HARD_OUTPUT_CEILING_MULTIPLIER,
    )
    try:
        proc = subprocess.Popen(  # noqa: S602 - shell=True is the contract
            argv or command,
            # An argv request is exec'd directly; only the shell-string form gets
            # a shell. See the "Argv note" in the module docstring.
            shell=not argv,  # nosec B602 - the runner exists to execute shell commands in-sandbox
            cwd=workdir,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            preexec_fn=preexec_fn,  # POSIX-only; None elsewhere
        )
    except (OSError, ValueError) as exc:
        # Spawn failure (bad cwd, exec error, ...) - a runner-level problem.
        return _error_result(f"{type(exc).__name__}: {exc}")

    # Drain both pipes on reader threads with bounded retention (audit
    # F-7068ade4ee): capturing full output in memory first was an OOM vector
    # against the shared runner process.
    captures = [
        _BoundedCapture(proc.stdout, max_output_chars, hard_ceiling, proc),
        _BoundedCapture(proc.stderr, max_output_chars, hard_ceiling, proc),
    ]
    readers = [threading.Thread(target=capture.run, daemon=True) for capture in captures]
    for reader in readers:
        reader.start()

    timed_out = False
    try:
        returncode = proc.wait(timeout=timeout_s)
    except subprocess.TimeoutExpired:
        timed_out = True
        try:
            proc.kill()
        except OSError:
            pass
        returncode = proc.wait()
    # Readers hit EOF once the process (and its pipes) are done; a descendant
    # holding a pipe open must not hang the response, hence the join bound.
    for reader in readers:
        reader.join(timeout=5)

    return {
        "stdout": captures[0].render(),
        "stderr": captures[1].render(),
        "exit_code": 124 if timed_out else returncode,  # 124: conventional timeout status
        "timed_out": timed_out,
        "error": "",
    }


def _int(value: Any, default: int) -> int:
    """Best-effort int coercion with a fallback (never raises)."""
    try:
        result = int(value)
    except (TypeError, ValueError):
        return default
    return result if result > 0 else default


def _error_result(message: str) -> dict[str, Any]:
    """Build a response where only the runner-level ``error`` field is set."""
    return {
        "stdout": "",
        "stderr": "",
        "exit_code": 0,
        "timed_out": False,
        "error": message,
    }


class _Handler(BaseHTTPRequestHandler):
    """Minimal request router for ``GET /health`` and ``POST /exec``."""

    # Quiet the default per-request stderr logging; keep it terse and on stdout
    # so container logs stay readable.
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        sys.stdout.write("runner: " + (format % args) + "\n")

    def _send_json(self, status: int, body: dict[str, Any]) -> None:
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802 - http.server naming
        if self.path.rstrip("/") == "/health" or self.path == "/":
            body = b"ok"
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self._send_json(404, _error_result("not found"))

    def do_POST(self) -> None:  # noqa: N802 - http.server naming
        if self.path.rstrip("/") != "/exec":
            self._send_json(404, _error_result("not found"))
            return
        # Authenticate before reading the body or calling execute(): an
        # unauthenticated caller must not get a shell command run, nor any
        # parsing work spent on its payload (audit F-82a4c2f89c).
        if not is_authorized(self.headers):
            self._send_json(
                401,
                _error_result(
                    "unauthorized: missing or invalid runner token "
                    f"(Authorization: Bearer <{RUNNER_TOKEN_ENV}>)"
                ),
            )
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, _error_result("invalid Content-Length"))
            return
        if length > _MAX_REQUEST_BYTES:
            self._send_json(413, _error_result("request body too large"))
            return
        try:
            raw = self.rfile.read(length) if length > 0 else b""
            payload = json.loads(raw.decode("utf-8")) if raw else {}
            if not isinstance(payload, dict):
                raise ValueError("request body must be a JSON object")
        except (ValueError, UnicodeDecodeError) as exc:
            self._send_json(400, _error_result(f"invalid JSON: {exc}"))
            return

        try:
            result = execute(payload)
        except Exception as exc:  # noqa: BLE001 - last-resort guard
            # Any unexpected runner crash becomes a clean error response rather
            # than a dropped connection, so the client degrades gracefully.
            traceback.print_exc()
            result = _error_result(f"runner crashed: {type(exc).__name__}: {exc}")
        self._send_json(200, result)


def main() -> None:
    """Start the threaded HTTP server, binding 0.0.0.0:$RUNNER_PORT."""
    if not configured_runner_token():
        raise SystemExit(
            f"Refusing to start the sandbox runner without {RUNNER_TOKEN_ENV}: "
            "/exec executes shell commands and must require the per-deployment "
            "shared secret (generate one, e.g. `openssl rand -hex 32`, and set "
            "the same value on the app and the runner)."
        )
    try:
        port = int(os.environ.get("RUNNER_PORT", "") or DEFAULT_PORT)
    except ValueError:
        port = DEFAULT_PORT
    server = ThreadingHTTPServer(("0.0.0.0", port), _Handler)
    sys.stdout.write(f"runner: listening on 0.0.0.0:{port}\n")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
