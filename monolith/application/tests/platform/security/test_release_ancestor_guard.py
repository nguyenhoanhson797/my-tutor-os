"""Docker release must refuse tags whose commit is not on main (audit #53, K21).

The docker-release workflow validates only the tag *format*, then builds and
pushes with `packages: write` - including `latest` for a stable-looking tag -
with no check that the tagged commit is an ancestor of `origin/main`. An
off-main commit (publishable by a principal who cannot merge to main) could
become the versioned GHCR image and replace `latest`. The PyPI workflow
already gates this; these arms hold the Docker workflow to the same rule.

Venue: ``tests/platform`` is collected by the Backend platform PR job, so
these arms execute on the PR. (The older release guards in root-level
``tests/test_release_workflow_guards.py`` are NOT collected by any PR job and
carry no CI evidence; the collected arms here are the ones that count.)
"""

from __future__ import annotations

from pathlib import Path
import shutil
import subprocess

import pytest
import yaml

APP_ROOT = Path(__file__).resolve().parents[3]
DOCKER_WORKFLOW = APP_ROOT / ".github" / "workflows" / "docker-release.yml"


def _document() -> dict:
    return yaml.safe_load(DOCKER_WORKFLOW.read_text(encoding="utf-8"))


def _steps() -> list[dict]:
    return _document()["jobs"]["build-and-push"]["steps"]


def _verify_step_index(steps: list[dict]) -> int:
    for index, step in enumerate(steps):
        if "merge-base --is-ancestor" in str(step.get("run") or ""):
            return index
    raise AssertionError("no ancestor-verification step in the build-and-push job")


def _verify_script(steps: list[dict]) -> str:
    return str(steps[_verify_step_index(steps)]["run"])


def test_ancestor_gate_before_build_push_and_metadata() -> None:
    steps = _steps()
    verify_index = _verify_step_index(steps)

    checkout = next(
        step for step in steps if str(step.get("uses") or "").startswith("actions/checkout")
    )
    assert str(checkout.get("with", {}).get("fetch-depth")) == "0", (
        "checkout must fetch full history or the ancestor check cannot run"
    )

    script = _verify_script(steps)
    assert "git fetch origin main:refs/remotes/origin/main --no-tags" in script
    assert "merge-base --is-ancestor" in script
    assert "not on origin/main" in script

    def index_of(predicate) -> int:
        return next(i for i, step in enumerate(steps) if predicate(step))

    meta_index = index_of(lambda s: s.get("id") == "meta")
    build_index = index_of(lambda s: "build-push-action" in str(s.get("uses") or ""))
    checkout_index = index_of(lambda s: str(s.get("uses") or "").startswith("actions/checkout"))
    assert checkout_index < verify_index < meta_index, (
        "ancestor gate must run after checkout and before metadata/latest"
    )
    assert verify_index < build_index, "ancestor gate must run before build/push"


def test_workflow_header_records_the_dormant_ruling() -> None:
    """Item 429: this workflow is vendored upstream and NOT registered.

    The header must keep stating the dormancy ruling so nobody registers or
    moves the file into root .github/workflows/ believing it is the live
    publishing path - it publishes ghcr.io/hkuds/deeptutor (upstream's
    namespace), not this product's images.
    """
    text = DOCKER_WORKFLOW.read_text(encoding="utf-8")
    header = "\n".join(text.splitlines()[:35])
    assert "DORMANT" in header
    assert "item 429" in header
    assert "hkuds/deeptutor" in header


def test_latest_tag_is_computed_only_after_the_gate() -> None:
    """`latest` lives in the metadata step; a refused run dies before it."""
    steps = _steps()
    meta = next(step for step in steps if step.get("id") == "meta")
    tags = str(meta["with"]["tags"])
    assert "value=latest" in tags
    assert _verify_step_index(steps) < steps.index(meta)


def _git(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        check=True,
    )


def _bash() -> str | None:
    """Prefer Git Bash next to git.exe so Windows temp paths stay native."""
    git = shutil.which("git")
    if git:
        for candidate in (
            Path(git).parent.parent / "bin" / "bash.exe",
            Path(git).parent / "bash.exe",
        ):
            if candidate.is_file():
                return str(candidate)
    return shutil.which("bash")


@pytest.fixture()
def two_branch_repos(tmp_path: Path) -> tuple[Path, Path]:
    """Bare origin with a main commit (tag v1.0.0) and a side-only commit (tag v2.0.0)."""
    if shutil.which("git") is None or _bash() is None:
        pytest.skip("git and bash are required to execute the workflow shell logic")

    origin = tmp_path / "origin.git"
    seed = tmp_path / "seed"
    origin.mkdir()
    _git(origin, "init", "--bare", "-b", "main")
    _git(tmp_path, "clone", "--no-local", str(origin), str(seed))
    _git(seed, "config", "user.email", "test@example.com")
    _git(seed, "config", "user.name", "Test")
    (seed / "file.txt").write_text("main\n", encoding="utf-8")
    _git(seed, "add", ".")
    _git(seed, "commit", "-m", "main commit")
    _git(seed, "tag", "v1.0.0")
    _git(seed, "checkout", "-b", "side")
    (seed / "file.txt").write_text("side only\n", encoding="utf-8")
    _git(seed, "add", ".")
    _git(seed, "commit", "-m", "side commit")
    _git(seed, "tag", "v2.0.0")
    _git(seed, "push", "origin", "main", "side", "v1.0.0", "v2.0.0")

    work = tmp_path / "work"
    _git(tmp_path, "clone", "--no-local", str(origin), str(work))
    _git(work, "config", "user.email", "test@example.com")
    _git(work, "config", "user.name", "Test")
    return origin, work


def _run_verify_script(work: Path, tag: str) -> subprocess.CompletedProcess[str]:
    script = (
        _verify_script(_steps())
        .replace("${{ github.event.release.tag_name }}", tag)
        .replace("${{github.event.release.tag_name}}", tag)
    )
    bash = _bash()
    assert bash is not None  # the fixture already skipped when absent
    return subprocess.run(
        [bash, "-s"],
        input=script,
        cwd=str(work),
        capture_output=True,
        text=True,
        check=False,
    )


def test_main_ancestor_tag_passes_the_executed_gate(two_branch_repos: tuple[Path, Path]) -> None:
    _origin, work = two_branch_repos
    result = _run_verify_script(work, "v1.0.0")
    assert result.returncode == 0, result.stderr


def test_side_branch_tag_is_refused_by_the_executed_gate(
    two_branch_repos: tuple[Path, Path],
) -> None:
    _origin, work = two_branch_repos
    result = _run_verify_script(work, "v2.0.0")
    assert result.returncode != 0
    assert "v2.0.0" in result.stderr
    assert "not on origin/main" in result.stderr
