"""Open the portfolio-lead seat session and capture its one-time token.

Run this from an interactive console, or from `human-approve.cmd`:

    python docs/portfolio/open_seat.py

The child `rail seat open` runs inside a pseudo-terminal, so the store sees the
human channel the grant already authorized. The token is written to
`D:\\temp\\opencode\\portfolio-seat.json` and is never printed.
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TOKEN_PATH = Path(r"D:\temp\opencode\portfolio-seat.json")
TTL_HOURS = "24"
SEAT = "portfolio-lead"

_ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
_TOKEN = re.compile(r'"token"\s*:\s*"([A-Za-z0-9_-]{16,128})"')
_EXPIRES = re.compile(r'"expires"\s*:\s*"([^"]+)"')


def _run_in_pty(argv: list[str], cwd: Path) -> tuple[int, str]:
    """Run one command in a pseudo-terminal and return its exit code and output."""
    try:
        import winpty
    except ModuleNotFoundError:
        raise SystemExit(
            "pywinpty is not installed. Run: pip install --user pywinpty"
        ) from None

    proc = winpty.PtyProcess.spawn(argv, cwd=str(cwd))
    chunks: list[str] = []
    deadline = time.time() + 60
    while time.time() < deadline:
        try:
            data = proc.read(4096)
        except EOFError:
            break
        if data:
            chunks.append(data)
        elif not proc.isalive():
            break
        else:
            time.sleep(0.05)
    code = proc.wait()
    return int(code or 0), "".join(chunks)


def _extract(output: str) -> tuple[str, str | None]:
    """The token and expiry from one `rail seat open --print-env` result."""
    clean = _ANSI.sub("", output)
    match = _TOKEN.search(clean)
    if match is None:
        redacted = re.sub(r"[A-Za-z0-9_-]{16,}", "<redacted>", clean)
        raise SystemExit(
            "The rail output did not contain a seat token. Output follows:\n"
            + redacted.strip()[:2000]
        )
    expires = _EXPIRES.search(clean)
    return match.group(1), None if expires is None else expires.group(1)


def main() -> None:
    code, output = _run_in_pty(
        ["rail", "seat", "open", SEAT, "--print-env", "--ttl-hours", TTL_HOURS],
        ROOT,
    )
    if code != 0:
        clean = _ANSI.sub("", output)
        raise SystemExit(
            f"rail seat open failed with exit {code}:\n{clean.strip()[:2000]}"
        )

    token, expires = _extract(output)
    TOKEN_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {"value": {"seat": SEAT, "expires": expires, "token": token}}
    TOKEN_PATH.write_text(
        json.dumps(payload, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"Seat session opened for {SEAT}.")
    print(f"Token written to {TOKEN_PATH} (not printed).")
    if expires:
        print(f"Session expires: {expires}")


if __name__ == "__main__":
    main()
