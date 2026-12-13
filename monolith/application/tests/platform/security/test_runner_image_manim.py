"""Runner image carries the Manim toolchain at the aligned memory cap.

Post-#387 the math animator executes generated code only inside the
sandbox at SYSTEM isolation, invoking ``python -m manim`` with
``ResourceLimits(memory_mb=4096, timeout_s=300, cpu_seconds=300)``
(``agents/math_animator/renderer.py``). That reroute is only usable in the
Docker venue if the runner image actually ships the toolchain — manim
(pip, for ``python -m manim``), ffmpeg (manim's muxer), and LaTeX +
dvisvgm (Tex/MathTex scenes) — and the compose memory cap no longer
strangles the request below what the renderer asks for (the previous 1g
cap made every render fail closed).
"""

from __future__ import annotations

from pathlib import Path

import pytest
import yaml

APP_ROOT = Path(__file__).resolve().parents[3]
REPO_ROOT = APP_ROOT.parents[1]


def _runner_dockerfile() -> str:
    return (APP_ROOT / "Dockerfile.runner").read_text(encoding="utf-8")


def test_runner_image_installs_manim_pip_package() -> None:
    text = _runner_dockerfile()
    pip_at = text.index("pip install --no-cache-dir")
    # The manim entry must appear inside a pip install list (line-continued
    # tokens), not merely in a comment, pinned to the compatible range the
    # renderer argv was verified against (0.19-0.22) for build reproducibility.
    pip_block = text[pip_at : text.index("\n\n", pip_at)]
    tokens = [token.strip('"') for token in pip_block.split()]
    assert "manim>=0.19,<0.23" in tokens


def test_runner_image_installs_ffmpeg_and_latex_toolchain() -> None:
    text = _runner_dockerfile()
    apt_at = text.index("apt-get install")
    apt_block = text[apt_at : text.index("rm -rf /var/lib/apt/lists", apt_at)]
    for package in (
        "ffmpeg",
        "dvisvgm",
        "texlive-latex-base",
        "texlive-latex-recommended",
        "texlive-latex-extra",
    ):
        assert package in apt_block.split(), f"{package} missing from runner apt installs"


def _service_mem_limit(compose_path: Path, service: str) -> str:
    data = yaml.safe_load(compose_path.read_text(encoding="utf-8"))
    return str(data["services"][service]["mem_limit"])


def test_app_compose_runner_mem_cap_aligns_with_render_request() -> None:
    # The renderer requests memory_mb=4096 (renderer.py:_RENDER_MEMORY_MB)
    # as a per-process RLIMIT_AS; the cgroup cap is the *aggregate* RSS
    # ceiling (runner server + manim + latex/dvisvgm/ffmpeg children), so
    # it sits above the request with headroom rather than equal to it.
    # Equality (4g) left zero room for the child processes the render
    # spawns under the same cgroup.
    assert _service_mem_limit(APP_ROOT / "docker-compose.yml", "sandbox-runner") == "6g"


@pytest.mark.parametrize("compose_name", ["compose.managed.yaml", "compose.prod.yaml"])
def test_deploy_composes_define_no_runner_service_to_align(compose_name: str) -> None:
    # The deploy (platform) composes ship no sandbox-runner service — their
    # 4g mem_limit lines belong to clamav — so there is no runner cap to
    # align there; the platform venue renders via bwrap instead.
    path = REPO_ROOT / "monolith" / "deploy" / compose_name
    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert "sandbox-runner" not in data["services"]
