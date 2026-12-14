"""Unit tests for the ``github_query`` tool's pure logic.

We never spawn ``gh`` for real — every test injects its own
``command_runner`` so we can pin returncode / stdout / stderr.
"""

from __future__ import annotations

import asyncio
from typing import Any

import pytest

from mytutoros.tools.github_query import (
    MAX_OUTPUT_CHARS,
    GithubOutcome,
    run_github_query,
)


def _runner(
    *,
    returncode: int = 0,
    stdout: str = "",
    stderr: str = "",
    record: list[list[str]] | None = None,
):
    async def _run(argv, timeout_s):
        if record is not None:
            record.append(list(argv))
        return returncode, stdout, stderr

    return _run


# ---------------------------------------------------------------------------
# Argument validation
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_rejects_missing_query_type() -> None:
    outcome = await run_github_query(
        query_type="",
        target="owner/repo",
        gh_available=lambda: True,
        command_runner=_runner(),
    )
    assert outcome.ok is False
    assert "query_type" in outcome.error


@pytest.mark.asyncio
async def test_rejects_missing_target() -> None:
    outcome = await run_github_query(
        query_type="pr",
        target="",
        gh_available=lambda: True,
        command_runner=_runner(),
    )
    assert outcome.ok is False
    assert "target" in outcome.error


@pytest.mark.asyncio
async def test_rejects_unsupported_query_type() -> None:
    outcome = await run_github_query(
        query_type="merge",  # explicitly write-flavoured, not in the whitelist
        target="owner/repo#1",
        gh_available=lambda: True,
        command_runner=_runner(),
    )
    assert outcome.ok is False
    assert "Unsupported query_type" in outcome.error


# ---------------------------------------------------------------------------
# gh CLI availability
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_reports_gh_missing_gracefully() -> None:
    outcome = await run_github_query(
        query_type="pr",
        target="owner/repo#1",
        gh_available=lambda: False,
        command_runner=_runner(),  # should never be invoked
    )
    assert outcome.ok is False
    assert "`gh`" in outcome.error or "gh" in outcome.error.lower()


# ---------------------------------------------------------------------------
# argv shape — confirms each query_type stays read-only
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_pr_argv_is_view_only() -> None:
    record: list[list[str]] = []
    await run_github_query(
        query_type="pr",
        target="owner/repo#42",
        gh_available=lambda: True,
        command_runner=_runner(stdout='{"title":"x"}', record=record),
    )
    assert record == [
        [
            "gh",
            "pr",
            "view",
            "owner/repo#42",
            "--json",
            "title,state,statusCheckRollup,reviews,url,author,createdAt,body",
        ]
    ]


@pytest.mark.asyncio
async def test_issue_argv_is_view_only() -> None:
    record: list[list[str]] = []
    await run_github_query(
        query_type="issue",
        target="owner/repo#7",
        gh_available=lambda: True,
        command_runner=_runner(stdout='{"title":"x"}', record=record),
    )
    assert record[0][:4] == ["gh", "issue", "view", "owner/repo#7"]


@pytest.mark.asyncio
async def test_run_argv_uses_list_subcommand() -> None:
    record: list[list[str]] = []
    await run_github_query(
        query_type="run",
        target="owner/repo",
        gh_available=lambda: True,
        command_runner=_runner(stdout="[]", record=record),
    )
    assert record[0][:5] == ["gh", "run", "list", "--repo", "owner/repo"]


@pytest.mark.asyncio
async def test_api_query_type_removed() -> None:
    """Audit #86/#87: the generic ``gh api`` passthrough is gone — it let
    any caller GET arbitrary endpoints under the server's gh credentials."""
    record: list[list[str]] = []
    outcome = await run_github_query(
        query_type="api",
        target="repos/owner/repo/issues",
        gh_available=lambda: True,
        command_runner=_runner(stdout="[]", record=record),
    )
    assert outcome.ok is False
    assert "Unsupported query_type" in outcome.error
    assert record == []


# ---------------------------------------------------------------------------
# Target validation (audit #87: argument injection + unrestricted paths)
# ---------------------------------------------------------------------------

_BAD_TARGETS_PR = [
    "-X",
    "--json=title",
    "-h",
    "-owner/repo#1",
    "owner/repo#1 --web",
    "owner/repo#1\n--json title",
    "../etc/passwd",
    "owner",
    "owner/repo/extra",
    "owner//repo",
    "owner/repo#abc",
    "owner/repo#",
    "owner/repo#0",
    "https://evil.example/owner/repo/pull/1",
    "http://github.com/owner/repo/pull/1",
    "https://github.com/owner/repo/issues/1",  # wrong kind for pr
    "https://github.com/owner/repo/pull/1?tab=files",
    "owner/repo/pull/1",
    "/owner/repo#1",
    "owner name/repo#1",
]


@pytest.mark.asyncio
@pytest.mark.parametrize("target", _BAD_TARGETS_PR)
async def test_pr_rejects_invalid_targets(target: str) -> None:
    record: list[list[str]] = []
    outcome = await run_github_query(
        query_type="pr",
        target=target,
        gh_available=lambda: True,
        command_runner=_runner(stdout="{}", record=record),
    )
    assert outcome.ok is False
    assert "Invalid target" in outcome.error
    assert record == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "target",
    ["-x", "--repo=evil/x", "owner", "a/b/c", "https://github.com/a/b/pull/1", "a//b"],
)
async def test_run_and_repo_reject_invalid_targets(target: str) -> None:
    for q in ("run", "repo"):
        record: list[list[str]] = []
        outcome = await run_github_query(
            query_type=q,
            target=target,
            gh_available=lambda: True,
            command_runner=_runner(stdout="{}", record=record),
        )
        assert outcome.ok is False, (q, target)
        assert record == [], (q, target)


@pytest.mark.asyncio
async def test_pr_url_target_is_normalized() -> None:
    record: list[list[str]] = []
    outcome = await run_github_query(
        query_type="pr",
        target="https://github.com/My-Org/my_repo.js/pull/42",
        gh_available=lambda: True,
        command_runner=_runner(stdout="{}", record=record),
    )
    assert outcome.ok is True
    assert record[0][3] == "My-Org/my_repo.js#42"


@pytest.mark.asyncio
async def test_issue_url_target_is_normalized() -> None:
    record: list[list[str]] = []
    await run_github_query(
        query_type="issue",
        target="https://github.com/owner/repo/issues/7/",
        gh_available=lambda: True,
        command_runner=_runner(stdout="{}", record=record),
    )
    assert record[0][3] == "owner/repo#7"


@pytest.mark.asyncio
async def test_repo_url_target_is_normalized() -> None:
    record: list[list[str]] = []
    outcome = await run_github_query(
        query_type="repo",
        target="https://github.com/owner/repo",
        gh_available=lambda: True,
        command_runner=_runner(stdout="{}", record=record),
    )
    assert outcome.ok is True
    assert record[0][3] == "owner/repo"


@pytest.mark.asyncio
async def test_issue_rejects_pr_url() -> None:
    record: list[list[str]] = []
    outcome = await run_github_query(
        query_type="issue",
        target="https://github.com/owner/repo/pull/1",
        gh_available=lambda: True,
        command_runner=_runner(stdout="{}", record=record),
    )
    assert outcome.ok is False
    assert record == []


# ---------------------------------------------------------------------------
# Output handling
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_truncates_oversized_output() -> None:
    huge = "y" * (MAX_OUTPUT_CHARS + 500)
    outcome = await run_github_query(
        query_type="pr",
        target="o/r#1",
        gh_available=lambda: True,
        command_runner=_runner(stdout=huge),
    )
    assert outcome.ok is True
    assert outcome.output.endswith("[truncated]")


@pytest.mark.asyncio
async def test_surfaces_nonzero_exit_as_failure() -> None:
    outcome = await run_github_query(
        query_type="pr",
        target="o/r#1",
        gh_available=lambda: True,
        command_runner=_runner(returncode=1, stderr="not found"),
    )
    assert outcome.ok is False
    assert "not found" in outcome.error
