"""Read-only GitHub queries via the ``gh`` CLI.

Pure-function shape on top of an injectable ``run_command`` callback so
tests don't need to mock ``asyncio.subprocess``. The tool exposes a
restricted set of operations:

* ``pr``    — view a pull request (title, state, checks, reviews)
* ``issue`` — view an issue (title, state, body, comments)
* ``run``   — list recent workflow runs for a repo
* ``repo``  — show repo metadata

There is deliberately **no generic ``api`` passthrough** (audit #86/#87):
a free-form ``gh api`` path let any authenticated caller GET arbitrary
GitHub endpoints (org/user data, search, workflow logs) under the
server process's ``gh`` credentials. ``target`` is validated against an
``owner/repo[#number]`` pattern (or a matching ``github.com`` URL, which
is normalized to that form) before any argv is built, so dash-leading
argument injection (``-X``, ``--json=…``) cannot reach ``gh`` either.

**Read-only by construction**: the command vocabulary below contains
*only* ``view`` / ``list``. The tool does not expose mutation verbs
(``close``, ``merge``, ``comment``, ``edit`` …) — the model can't get
them through this interface even by trying to be creative with
``target``.

If ``gh`` is not installed (which is the common case on most deploys)
:py:func:`run_github_query` returns a friendly ``ok=False`` outcome
instead of raising, so the LLM gets a clear "tool unavailable on this
system" message that it can relay to the user.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import logging
import re
import shutil
from typing import Awaitable, Callable

logger = logging.getLogger(__name__)

DEFAULT_TIMEOUT_S = 20.0
MAX_OUTPUT_CHARS = 16_000

QueryType = str  # "pr" | "issue" | "run" | "repo"

# Mapping from (query_type, target) → argv. Each is a strict *read-only*
# template — no mutation verbs.
_PR_FIELDS = "title,state,statusCheckRollup,reviews,url,author,createdAt,body"
_ISSUE_FIELDS = "title,state,body,comments,url,author,createdAt,labels"
_REPO_FIELDS = "description,defaultBranchRef,stargazerCount,forkCount,visibility,url"
_RUN_FIELDS = "name,status,conclusion,workflowName,event,createdAt,url"

ALLOWED_QUERY_TYPES = ("pr", "issue", "run", "repo")

# owner: 1-39 chars, alphanumerics and hyphens, no leading/trailing hyphen.
# repo: 1-100 chars of [A-Za-z0-9._-], never "." or "..".
_OWNER = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?"
_REPO = r"(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}"
_REPO_TARGET_RE = re.compile(rf"^(?P<owner>{_OWNER})/(?P<repo>{_REPO})$")
_NUMBERED_TARGET_RE = re.compile(rf"^(?P<owner>{_OWNER})/(?P<repo>{_REPO})(?:#(?P<num>\d+))?$")
_GITHUB_URL_RE = re.compile(
    rf"^https://github\.com/(?P<owner>{_OWNER})/(?P<repo>{_REPO})"
    r"(?:/(?P<kind>pull|issues)/(?P<num>\d+)/?)?$"
)
_URL_KIND_FOR_QUERY_TYPE = {"pr": "pull", "issue": "issues"}


@dataclass(frozen=True)
class GithubOutcome:
    """Result of one ``gh`` invocation."""

    ok: bool
    output: str = ""
    error: str = ""
    query_type: str = ""
    target: str = ""


# A "command runner" — given an argv list and a timeout, returns
# (returncode, stdout, stderr). Injectable so the tool stays unit-
# testable without spawning real subprocesses.
CommandRunner = Callable[[list[str], float], Awaitable[tuple[int, str, str]]]


async def run_github_query(
    *,
    query_type: str,
    target: str,
    timeout_s: float = DEFAULT_TIMEOUT_S,
    command_runner: CommandRunner | None = None,
    gh_available: Callable[[], bool] | None = None,
) -> GithubOutcome:
    """Run one read-only ``gh`` command and return its output.

    Arguments
    ---------
    query_type : "pr" | "issue" | "run" | "repo"
        Determines which read-only template to use.
    target : str
        ``owner/repo[#number]`` or ``github.com`` URL for ``pr`` /
        ``issue``; ``owner/repo`` for ``run`` and ``repo``. Targets are
        validated and normalized before any command runs; anything else
        is refused.
    """
    q = (query_type or "").strip().lower()
    t = (target or "").strip()
    if not q:
        return GithubOutcome(ok=False, error="query_type is required.")
    if not t:
        return GithubOutcome(ok=False, query_type=q, error="target is required.")
    if q not in ALLOWED_QUERY_TYPES:
        return GithubOutcome(
            ok=False,
            query_type=q,
            target=t,
            error=(f"Unsupported query_type {q!r}. Choose one of: pr, issue, run, repo."),
        )

    normalized = _normalize_target(q, t)
    if normalized is None:
        return GithubOutcome(
            ok=False,
            query_type=q,
            target=t,
            error=(
                f"Invalid target for query_type {q!r}: expected owner/repo[#number] "
                "or a https://github.com/owner/repo URL."
            ),
        )
    t = normalized

    is_available = gh_available or _default_gh_available
    if not is_available():
        return GithubOutcome(
            ok=False,
            query_type=q,
            target=t,
            error=(
                "The `gh` CLI is not installed on this server, so GitHub "
                "queries can't run here. Tell the user; they may need to "
                "ask their admin to install it."
            ),
        )

    argv = _build_argv(q, t)
    if argv is None:
        return GithubOutcome(
            ok=False,
            query_type=q,
            target=t,
            error=(f"Unsupported query_type {q!r}. Choose one of: pr, issue, run, repo, api."),
        )

    runner = command_runner or _default_command_runner
    try:
        rc, stdout, stderr = await runner(argv, timeout_s)
    except asyncio.TimeoutError:
        return GithubOutcome(
            ok=False,
            query_type=q,
            target=t,
            error=f"`gh` timed out after {timeout_s:g}s.",
        )
    except Exception as exc:  # pragma: no cover — defensive
        return GithubOutcome(
            ok=False,
            query_type=q,
            target=t,
            error=f"`gh` invocation failed: {exc}",
        )

    if rc != 0:
        err_line = (stderr or stdout).strip().splitlines()[:3]
        return GithubOutcome(
            ok=False,
            query_type=q,
            target=t,
            error=" / ".join(err_line) or f"gh exited with code {rc}.",
        )

    out = stdout.strip()
    if len(out) > MAX_OUTPUT_CHARS:
        out = out[:MAX_OUTPUT_CHARS].rstrip() + "\n…[truncated]"
    return GithubOutcome(ok=True, output=out, query_type=q, target=t)


# ---------------------------------------------------------------------------
# Internals
# ---------------------------------------------------------------------------


def _build_argv(query_type: str, target: str) -> list[str] | None:
    if query_type == "pr":
        return [
            "gh",
            "pr",
            "view",
            target,
            "--json",
            _PR_FIELDS,
        ]
    if query_type == "issue":
        return [
            "gh",
            "issue",
            "view",
            target,
            "--json",
            _ISSUE_FIELDS,
        ]
    if query_type == "run":
        return [
            "gh",
            "run",
            "list",
            "--repo",
            target,
            "--limit",
            "10",
            "--json",
            _RUN_FIELDS,
        ]
    if query_type == "repo":
        return [
            "gh",
            "repo",
            "view",
            target,
            "--json",
            _REPO_FIELDS,
        ]
    return None


def _normalize_target(query_type: str, target: str) -> str | None:
    """Validate ``target`` for ``query_type`` and return its canonical form.

    Accepts ``owner/repo[#number]`` (number only for pr/issue) or a
    ``https://github.com/owner/repo[/pull|issues/N]`` URL, normalized to
    ``owner/repo[#number]``. Anything else — dash-leading strings, extra
    path segments, whitespace, non-GitHub URLs, query strings — returns
    ``None`` so no caller-supplied token can be parsed by ``gh`` as one
    of its own options (audit #87).
    """
    if target.startswith("-"):
        return None
    if query_type in _URL_KIND_FOR_QUERY_TYPE:
        match = _NUMBERED_TARGET_RE.match(target)
        if match is not None:
            return _join_numbered(match, allow_number=True)
        match = _GITHUB_URL_RE.match(target)
        if match is not None:
            kind = match.group("kind")
            if kind is not None and kind != _URL_KIND_FOR_QUERY_TYPE[query_type]:
                return None
            return _join_numbered(match, allow_number=True)
        return None
    # run / repo: bare owner/repo, optionally as a github.com repo URL.
    if _REPO_TARGET_RE.match(target) is not None:
        return target
    match = _GITHUB_URL_RE.match(target)
    if match is not None and match.group("kind") is None:
        return f"{match.group('owner')}/{match.group('repo')}"
    return None


def _join_numbered(match: re.Match[str], *, allow_number: bool) -> str | None:
    base = f"{match.group('owner')}/{match.group('repo')}"
    num = match.group("num") if allow_number else None
    if num is None:
        return base
    number = int(num)
    if number < 1:
        return None
    return f"{base}#{number}"


def _default_gh_available() -> bool:
    return shutil.which("gh") is not None


async def _default_command_runner(argv: list[str], timeout_s: float) -> tuple[int, str, str]:
    """Run ``argv`` as a subprocess, time-bounded, capturing stdout+stderr."""
    proc = await asyncio.create_subprocess_exec(
        *argv,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        raise
    return (
        proc.returncode if proc.returncode is not None else -1,
        stdout_b.decode("utf-8", errors="replace") if stdout_b else "",
        stderr_b.decode("utf-8", errors="replace") if stderr_b else "",
    )


__all__ = [
    "ALLOWED_QUERY_TYPES",
    "DEFAULT_TIMEOUT_S",
    "GithubOutcome",
    "QueryType",
    "run_github_query",
]
