"""Runner output capture must be bounded while the command runs (audit F-7068ade4ee).

The runner used to capture full stdout/stderr in memory and only truncate
after the command finished, so one unbounded-output command could OOM the
shared runner process. These tests pin the streaming contract:

* output is retained as a bounded head+tail sample while draining;
* past a hard ceiling the command is killed instead of running to timeout;
* truncation rendering (marker, head/tail survival) is unchanged;
* timeouts still surface the partial output captured so far.
"""

from __future__ import annotations

import sys
import time

from mytutoros.services.sandbox.runner import server


def _argv_payload(script: str, **limits: object) -> dict:
    return {
        "command": "python",
        "argv": [sys.executable, "-c", script],
        "limits": limits,
    }


def test_runner_kills_unbounded_output_at_hard_ceiling() -> None:
    script = "while True:\n    print('x' * 8192, flush=True)\n"
    started = time.monotonic()
    result = server.execute(_argv_payload(script, timeout_s=6, max_output_chars=1000))
    elapsed = time.monotonic() - started

    # Killed at the ceiling long before the 6s timeout (the old buffering
    # implementation ran to the timeout with timed_out=True).
    assert elapsed < 4
    assert result["timed_out"] is False
    assert result["exit_code"] != 0
    assert result["error"] == ""
    assert "truncated" in result["stdout"]
    assert len(result["stdout"]) < 1200


def test_runner_bounded_capture_keeps_head_and_tail_on_both_streams() -> None:
    script = (
        "import sys\n"
        "for i in range(1000):\n"
        "    print(f'out-{i:04d}')\n"
        "    print(f'err-{i:04d}', file=sys.stderr)\n"
    )
    result = server.execute(_argv_payload(script, timeout_s=10, max_output_chars=100))

    assert result["exit_code"] == 0
    assert result["error"] == ""
    for stream, first, last in (
        ("stdout", "out-0000", "out-0999"),
        ("stderr", "err-0000", "err-0999"),
    ):
        text = result[stream]
        assert text.index(first) < text.index("truncated") < text.index(last)
        assert len(text) < 220


def test_runner_timeout_returns_partial_bounded_output() -> None:
    script = "import time\nprint('start-marker', flush=True)\ntime.sleep(10)\n"
    result = server.execute(_argv_payload(script, timeout_s=2, max_output_chars=1000))

    assert result["timed_out"] is True
    assert result["exit_code"] == 124
    assert "start-marker" in result["stdout"]
    assert len(result["stdout"]) < 1200
