"""No new test file may land in a directory no PR job executes (item 403).

The PR jobs in ``.github/workflows/ci.yml`` run ``tests/platform``,
``tests/i18n``, ``tests/api``, ``tests/core``, the bounded
``tests/services/partners`` + ``tests/services/workspace`` subset (item 403),
and two Windows-arm files under ``tests/platform`` on a Windows lane. A test
added anywhere else
earns a green check without running — that is how audit-wave arms in
``tests/services``, ``tests/tools``, ``tests/utils`` and two dozen other
directories merged on five green contexts that never executed them (their
verdicts rested on QA's own execution and the nightly whole-tree run).

This guard freezes the current per-directory inventory of the uncovered
directories **and** the exact set of ``test_*.py`` files sitting directly under
``tests/`` (per-directory counts alone cannot see those). Adding a test file
to an uncovered directory, creating a new uncovered directory, or adding a
root-level test file fails this test in the platform job. To proceed, either
place the test under a covered directory, add the directory to a PR job in
``ci.yml`` (and remove its baseline entry here), or update the baseline
deliberately in the same PR with the reason stated.
"""

from __future__ import annotations

from pathlib import Path
import re

APP_ROOT = Path(__file__).resolve().parents[3]
REPO_ROOT = APP_ROOT.parent.parent
TESTS_DIR = APP_ROOT / "tests"
CI_YML = REPO_ROOT / ".github" / "workflows" / "ci.yml"

# Per-directory counts of test_*.py files in directories no PR job runs,
# measured at b38b5550 after moving the two merged audit files
# (tools/test_vision_image_utils.py, utils/test_document_extractor.py) under
# tests/platform/security/. Deliberate updates only, with the reason in review.
BASELINE_UNCOVERED: dict[str, int] = {
    "agents": 54,
    "app": 10,
    "architecture": 1,
    "book": 30,
    "capabilities": 41,
    "cli": 20,  # +1 when #466 (test_workers_warning_stream.py) merged first
    "co_writer": 1,
    "config": 1,
    "integration": 1,
    "knowledge": 23,
    "logging": 7,
    "modules": 6,
    "multi_user": 42,  # -1 when test_ws_cookie_origin.py moved to tests/api (item 428)
    "notes": 3,
    "partners": 4,
    "plugins": 13,
    "reading": 27,
    "runtime": 36,
    "scripts": 11,
    # 309 = 367 total services test files minus the bounded PR-covered
    # subtrees (46 under services/partners + 12 under services/workspace,
    # item 403); the count below excludes covered subtrees, so new files
    # anywhere else under services/ still fail this guard.
    "services": 309,
    "textbook_struct": 1,
    "tools": 26,
    "utils": 8,
    "video_learning": 7,
    "visualizers": 2,
}

# test_*.py files directly under tests/ — invisible to per-directory counts,
# frozen by exact name (QA executed a root probe file past the first guard).
BASELINE_ROOT_TEST_FILES: frozenset[str] = frozenset(
    {
        "test_matrix_requirements.py",
        "test_packaging_metadata.py",
        "test_release_workflow_guards.py",
    }
)


def _covered_directories_from_text(text: str) -> set[str]:
    """Tests-relative paths a PR job actually runs, from ci.yml *run lines*.

    A commented-out or prose mention of a tests path must not mark a directory
    covered: only non-comment lines carrying a ``pytest`` invocation count, plus
    shard-source lines (item 477): the platform matrix job collects its shard's
    nodeids from the root named on its shard-selection line and runs ``pytest``
    over them in a following step, so naming the root there is the coverage
    claim, exactly as a pytest line naming the directory is. (The collect step's
    own ``pytest --collect-only .../tests/platform`` line also counts directly.)
    Paths keep their full depth below ``tests/`` (``services/partners``) so a
    bounded job covering one subtree does not mark its whole parent covered;
    a run line naming files contributes their directory.
    """
    covered: set[str] = set()
    for line in text.splitlines():
        stripped = line.strip()
        is_run_line = "pytest" in line
        is_shard_source_line = "shard" in line.lower()
        if not stripped or stripped.startswith("#") or not (is_run_line or is_shard_source_line):
            continue
        for path in re.findall(r"monolith/application/tests/([A-Za-z0-9_/.\-]+)", line):
            path = path.rstrip("/")
            if path.endswith(".py"):
                path = path.rsplit("/", 1)[0] if "/" in path else path
            covered.add(path)
    return covered


def _covered_paths() -> set[str]:
    return _covered_directories_from_text(CI_YML.read_text(encoding="utf-8"))


def _covered_directories() -> set[str]:
    """Top-level tests directories with any PR-job coverage."""
    return {path.split("/")[0] for path in _covered_paths()}


def _is_covered(relative_posix: str, covered_paths: set[str]) -> bool:
    return any(
        relative_posix == path or relative_posix.startswith(path + "/") for path in covered_paths
    )


def _root_test_files() -> set[str]:
    return {path.name for path in TESTS_DIR.glob("test_*.py") if path.is_file()}


def _test_file_counts() -> dict[str, int]:
    """Per-top-level-directory counts of test files no PR job runs.

    Files under a covered path (a whole covered directory, or a bounded
    subtree such as ``services/partners``) are excluded, so the frozen
    baseline for a partially covered parent counts only its uncovered rest.
    """
    covered_paths = _covered_paths()
    counts: dict[str, int] = {}
    for directory in sorted(TESTS_DIR.iterdir()):
        if not directory.is_dir() or directory.name == "__pycache__":
            continue
        count = 0
        for path in directory.rglob("test_*.py"):
            relative = path.relative_to(TESTS_DIR).as_posix()
            if not _is_covered(relative, covered_paths):
                count += 1
        if count:
            counts[directory.name] = count
    return counts


def test_no_new_test_files_in_a_directory_no_pr_job_runs() -> None:
    covered = _covered_directories()
    counts = _test_file_counts()
    uncovered = counts

    assert uncovered == BASELINE_UNCOVERED, (
        "Test-file inventory in directories no PR job runs has changed.\n"
        f"  covered by ci.yml: {sorted(covered)}\n"
        f"  grew: {sorted(set(uncovered) - set(BASELINE_UNCOVERED))}\n"
        f"  count changes: "
        f"{ {k: (BASELINE_UNCOVERED.get(k), uncovered[k]) for k in uncovered if BASELINE_UNCOVERED.get(k) != uncovered[k]} }\n"
        f"  shrank/now covered: {sorted(set(BASELINE_UNCOVERED) - set(uncovered))}\n"
        "A new test in an uncovered directory would merge on a green check "
        "that never executes it. Move the test under a covered directory "
        "(tests/platform, tests/i18n, tests/api, tests/core), add its "
        "directory to a PR job in .github/workflows/ci.yml, or update "
        "BASELINE_UNCOVERED deliberately with the reason stated in review."
    )


def test_the_guard_still_sees_the_four_pr_job_directories() -> None:
    # If ci.yml is restructured so this extraction finds nothing, the guard
    # above would silently freeze the wrong set; pin the known four.
    assert {"api", "core", "i18n", "platform"} <= _covered_directories()


def test_the_guard_sees_the_bounded_services_subtrees() -> None:
    # The bounded services job covers exactly these two subtrees (item 403);
    # pinning them keeps a ci.yml edit from silently un-covering them while
    # the services baseline stays at its partially covered count.
    assert {"services/partners", "services/workspace"} <= _covered_paths()


def test_no_new_test_files_at_the_tests_root() -> None:
    current = _root_test_files()
    assert current == set(BASELINE_ROOT_TEST_FILES), (
        "Test files directly under tests/ have changed.\n"
        f"  added: {sorted(current - set(BASELINE_ROOT_TEST_FILES))}\n"
        f"  removed: {sorted(set(BASELINE_ROOT_TEST_FILES) - current)}\n"
        "A root-level test file sits in no directory a PR job runs and is "
        "invisible to per-directory counts. Move it under a covered directory "
        "(tests/platform, tests/i18n, tests/api, tests/core), or update "
        "BASELINE_ROOT_TEST_FILES deliberately with the reason stated in review."
    )


def test_a_commented_pytest_line_does_not_cover_a_directory() -> None:
    text = (
        "# pytest -q monolith/application/tests/services\n"
        "run: pytest -q monolith/application/tests/api\n"
        "  # TODO: pytest -q monolith/application/tests/utils\n"
    )
    assert _covered_directories_from_text(text) == {"api"}


def test_a_real_pytest_run_line_covers_a_directory() -> None:
    # Becoming covered must be earned by a real run line, not a comment.
    text = "run: |\n  pytest -q monolith/application/tests/services\n"
    assert _covered_directories_from_text(text) == {"services"}


def test_a_shard_source_line_covers_its_root_directory() -> None:
    # Item 477: the platform matrix job enumerates its shard files from the
    # named root in the same step that runs pytest over the generated list.
    text = (
        'shard_root = Path("monolith/application/tests/platform")\n'
        'pytest -q -n auto "${SHARD_FILES[@]}"\n'
    )
    assert _covered_directories_from_text(text) == {"platform"}


def test_a_shard_word_without_a_tests_path_covers_nothing() -> None:
    text = 'echo "shard 1 of 6"\npytest -q "${SHARD_FILES[@]}"\n'
    assert _covered_directories_from_text(text) == set()
