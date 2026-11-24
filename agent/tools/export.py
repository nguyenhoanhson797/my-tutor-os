#!/usr/bin/env python3
"""Build the exam export: the agent's backend files, agent docs, evals and the legacy repo.

    python agent/tools/export.py [--out D:/temp/exam-export] [--deck PATH] [--legacy-repo PATH]
                                 [--eval-report PATH] [--replace] [--no-zip]

Copies exactly the manifest paths (tracked files, same directory structure), plus docs/exam, the
eval HTML report if one exists, the deck if given, and the legacy mytutoros-agent repo as legacy/
(its tracked files only, from `git archive HEAD`). Refuses (exit 2, writes nothing) when any file
is a .env, platform.env, *.pem or *.key, or contains a secret-looking value. Never writes inside
this repository. Writes EXPORT-MANIFEST.txt (path, bytes, sha256) at the export root.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import os
import re
import shutil
import subprocess
import sys
import tarfile
import zipfile
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

sys.path.insert(0, str(Path(__file__).resolve().parent))
import manifest  # noqa: E402

ROOT = manifest.ROOT
DEFAULT_OUT = Path("D:/temp/exam-export")
DEFAULT_LEGACY = Path(os.environ["MYTUTOROS_LEGACY_REPO"]) if os.environ.get("MYTUTOROS_LEGACY_REPO") else None
MARKER = "EXPORT-MANIFEST.txt"
EXCLUDED_PARTS = {".venv", "venv", "env", "node_modules", "__pycache__", ".pytest_cache", ".ruff_cache",
                  ".mypy_cache", ".next", "dist", ".git", ".superpowers"}
ENV_TEMPLATES = {".env.example", ".env.sample", ".env.template"}
KEY_SUFFIXES = {".pem", ".key", ".p12", ".pfx", ".keystore", ".jks"}
SECRET_PATTERNS = [
    re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----"),
    re.compile(r"\bsk-[A-Za-z0-9_\-]{20,}"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b"),
    re.compile(r"(?m)^\s*[A-Z][A-Z0-9_]*(?:API_?KEY|SECRET|TOKEN|PASSWORD)\s*=\s*[^\s#'\"]{20,}\s*$"),
    re.compile(r"(?i)\b(?:api[_-]?key|secret|token|password|passwd)\b[\"']?\s*[:=]\s*[\"'][A-Za-z0-9+/=_\-.]{20,}[\"']"),
]
MAX_TEXT_SCAN = 2_000_000
# Fake sentinels in test files, used to prove redaction works. Each is allowed only in the named
# file and only for this exact value (SHA-256 prefix of the match), so a new value or a real key
# still refuses. Reviewed by hand when this list changes.
FIXTURE_ALLOW = {
    ("monolith/application/tests/platform/agent/test_agent_settings.py", "13e171b3a178"),
    ("monolith/application/tests/platform/agent/test_events.py", "b6eb3898922e"),
    ("monolith/application/tests/platform/agent/test_events.py", "dc42761fe3e4"),
    ("monolith/application/tests/platform/agent/test_keyvault.py", "63d958b0c6b2"),
    ("monolith/application/tests/platform/agent/test_learner_profile.py", "94a1f51c02a8"),
    ("monolith/application/tests/platform/agent/test_narration.py", "9013ab3762b6"),
    ("monolith/application/tests/platform/agent/test_narration.py", "995ddf3b9864"),
    ("monolith/application/tests/platform/agent/test_provider.py", "de824ece50f5"),
    ("monolith/application/tests/platform/agent/test_settings_http.py", "13e171b3a178"),
    ("monolith/application/tests/platform/agent/test_settings_probe.py", "13e171b3a178"),
    ("monolith/application/tests/platform/agent/test_tracing_redaction.py", "f25bab821871"),
    ("monolith/application/tests/platform/agent/test_tracing_redaction.py", "d954f5512bbd"),
    ("monolith/application/tests/platform/agent/test_tracing_timing.py", "f25bab821871"),
    ("monolith/application/tests/platform/agent/test_tracing_timing.py", "400f01437d27"),
    ("monolith/application/tests/platform/agent/test_turn_credentials.py", "8598adc12a31"),
    ("monolith/application/tests/platform/agent/test_turn_credentials.py", "2ee9fa328f9a"),
    ("legacy/tests/test_input_guard.py", "8c9cf1fa247c"),
    ("legacy/tests/test_model_credential_run.py", "56a21c124be0"),
    ("legacy/tests/test_runs_sse.py", "8c9cf1fa247c"),
}


@dataclass
class Item:
    dest: str  # path inside the export, POSIX
    data: bytes


def name_problem(rel: str) -> str | None:
    name = PurePosixPath(rel).name
    if name == "platform.env" or name.endswith(".env"):
        return "env file"
    if name == ".env" or (name.startswith(".env.") and name not in ENV_TEMPLATES):
        return "env file"
    if PurePosixPath(name).suffix.lower() in KEY_SUFFIXES:
        return "key or certificate file"
    return None


def content_problems(rel: str, data: bytes) -> list[str]:
    if len(data) > MAX_TEXT_SCAN or b"\x00" in data[:4096]:
        return []
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return []
    found = []
    for pattern in SECRET_PATTERNS:
        for match in pattern.finditer(text):
            digest = hashlib.sha256(match.group(0).encode("utf-8")).hexdigest()[:12]
            if (rel, digest) not in FIXTURE_ALLOW:
                found.append(f"secret-looking value ({pattern.pattern[:30]}...)")
                break
    return found


def check_items(items: list[Item]) -> list[str]:
    """Every refusal reason, one line per file. Empty means the export may be written."""
    problems = []
    for item in items:
        reason = name_problem(item.dest)
        if reason:
            problems.append(f"REFUSED {item.dest}: {reason}")
        for found in content_problems(item.dest, item.data):
            problems.append(f"REFUSED {item.dest}: {found}")
    return problems


def excluded(rel: str) -> bool:
    return any(part in EXCLUDED_PARTS for part in PurePosixPath(rel).parts)


def repo_items() -> list[Item]:
    items = []
    for rel in manifest.included(manifest.tracked()):
        if excluded(rel):
            continue
        items.append(Item(rel, (ROOT / rel).read_bytes()))
    return items


def legacy_items(legacy: Path) -> list[Item]:
    """Tracked files of the legacy repo, read from git's HEAD tree (untracked files are never read)."""
    if not (legacy / ".git").exists():
        raise SystemExit(f"legacy repo not found or not a git repo: {legacy}")
    archive = subprocess.run(["git", "-C", str(legacy), "archive", "--format=tar", "HEAD"],
                             capture_output=True, check=True).stdout
    items = []
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        for member in tar.getmembers():
            if not member.isfile() or excluded(member.name):
                continue
            items.append(Item("legacy/" + member.name, tar.extractfile(member).read()))
    return items


def eval_report_items(explicit: Path | None) -> list[Item]:
    candidates = [explicit] if explicit else sorted(
        list((ROOT / "monolith/application/output").rglob("*.html")) + list((ROOT / "output").rglob("*.html")))
    items = []
    for path in candidates:
        if path and path.is_file():
            items.append(Item("eval/" + path.name, path.read_bytes()))
    return items


def deck_items(deck: Path | None) -> list[Item]:
    if not deck:
        return []
    if not deck.is_file():
        raise SystemExit(f"deck not found: {deck}")
    return [Item("deck/" + deck.name, deck.read_bytes())]


def write_export(out: Path, items: list[Item], make_zip: bool) -> tuple[int, int]:
    lines = []
    total = 0
    for item in sorted(items, key=lambda i: i.dest):
        target = out / item.dest
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(item.data)
        total += len(item.data)
        lines.append(f"{len(item.data):>10}  {hashlib.sha256(item.data).hexdigest()}  {item.dest}")
    (out / MARKER).write_text("\n".join(lines) + "\n", encoding="utf-8")
    if make_zip:
        zip_path = out.with_suffix(".zip")
        if zip_path.exists():
            zip_path.unlink()
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for path in sorted(out.rglob("*")):
                if path.is_file():
                    zf.write(path, path.relative_to(out.parent).as_posix())
    return len(items), total


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--deck", type=Path, default=None)
    parser.add_argument("--legacy-repo", type=Path, default=DEFAULT_LEGACY,
                        help="legacy mytutoros-agent git repo (or set MYTUTOROS_LEGACY_REPO)")
    parser.add_argument("--eval-report", type=Path, default=None)
    parser.add_argument("--replace", action="store_true", help="replace an earlier export made by this tool")
    parser.add_argument("--no-zip", action="store_true")
    args = parser.parse_args(argv)

    out = args.out.resolve()
    if out == ROOT or ROOT in out.parents:
        print(f"refused: the export must be outside this repository ({ROOT})", file=sys.stderr)
        return 2
    if out.exists():
        if not (args.replace and (out / MARKER).exists()):
            print(f"refused: {out} exists; pass --replace to replace an earlier export of this tool", file=sys.stderr)
            return 2
        shutil.rmtree(out)

    if args.legacy_repo is None:
        print("refused: pass --legacy-repo or set MYTUTOROS_LEGACY_REPO", file=sys.stderr)
        return 2
    items = repo_items() + legacy_items(args.legacy_repo) + eval_report_items(args.eval_report) + deck_items(args.deck)
    problems = check_items(items)
    if problems:
        print("\n".join(problems), file=sys.stderr)
        print(f"export refused: {len(problems)} problem(s); nothing was written", file=sys.stderr)
        return 2

    count, total = write_export(out, items, make_zip=not args.no_zip)
    for item in sorted(items, key=lambda i: i.dest):
        print(f"{len(item.data):>10}  {item.dest}")
    print(f"\n{count} files, {total / 1_000_000:.2f} MB ({total:,} bytes) -> {out}")
    if not args.no_zip:
        print(f"zip -> {out.with_suffix('.zip')}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
