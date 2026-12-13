"""A missing generated source must not hide Manim's actual failure."""

from __future__ import annotations

from pathlib import Path

import pytest

from mytutoros.agents.math_animator.renderer import (
    ManimRenderError,
    ManimRenderService,
    validate_manim_code,
)
from mytutoros.services.sandbox.spec import ExecResult, IsolationLevel


class _FakeSandboxService:
    """Same client contract as SandboxService (isolation_level + run).

    Records every submission and returns a canned result; ``on_run`` may
    simulate the sandbox side (e.g. landing an artifact in the writable
    media mount) exactly as a real backend's shared outputs volume would.
    """

    def __init__(self, *, result=None, level=IsolationLevel.SYSTEM, on_run=None) -> None:
        self._result = result if result is not None else ExecResult(exit_code=0)
        self._level = level
        self._on_run = on_run
        self.submitted: list = []

    async def isolation_level(self) -> IsolationLevel:
        return self._level

    async def run(self, request, *, user_id):
        self.submitted.append((request, user_id))
        if self._on_run is not None:
            self._on_run(request)
        return self._result


@pytest.mark.asyncio
async def test_failed_manim_preserves_stderr_when_source_disappears(tmp_path) -> None:
    fake = _FakeSandboxService(
        result=ExecResult(exit_code=1, stderr="FileNotFoundError: latex compiler missing\n")
    )
    service = ManimRenderService("test", output_dir=tmp_path, sandbox_service=fake)

    with pytest.raises(ManimRenderError, match="latex compiler missing"):
        await service._run_manim(
            code_path=tmp_path / "missing_scene.py",
            scene_name="TestScene",
            quality="low",
            save_last_frame=False,
        )


# --- generated-code allowlist (security audit F-d887c45006 / F-87eced0c61) -----
#
# LLM-authored Manim code must never execute arbitrary top-level/host code:
# only manim/numpy/math imports, no dunder access, no denied builtins, and no
# executable statements at module level. The renderer validates before writing
# scene.py or spawning anything.

_VALID_SCENE = """\
\"\"\"A generated scene.\"\"\"
from manim import *
import math

LIMIT: int = 5


def helper(n):
    return [i * i for i in range(n) if i < LIMIT]


class MainScene(Scene):
    def construct(self):
        points = helper(3)
        label = Text(f"{len(points)} points, pi~{math.pi:.2f}")
        self.play(FadeIn(label))
        self.wait(1)
"""


def test_valid_manim_code_passes_the_allowlist() -> None:
    validate_manim_code(_VALID_SCENE)


_LEGIT_CHAINS_SCENE = """\
import manim
import math
import numpy as np
from manim import *


class MainScene(Scene):
    def __init__(self):
        pass

    def construct(self):
        n = np.linalg.norm([1, 0])
        manim.config.pixel_width
        self.camera.background_color
        label = Text("hi").scale(2)
        self.play(FadeIn(Text("x").scale(2)))
        point = np.array([n, 0, 0])
        tau = 2 * math.pi
        self.wait(1)
"""


def test_legitimate_module_and_call_chains_pass() -> None:
    validate_manim_code(_LEGIT_CHAINS_SCENE)


@pytest.mark.parametrize(
    "payload",
    [
        # os import alongside a scene
        "import os\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        pass\n",
        # subprocess import
        "import subprocess\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        pass\n",
        # top-level executable statement after the scene
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        pass\nopen('/etc/passwd').read()\n",
        # import + call inside a method
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        import socket\n        socket.socket()\n",
        # eval inside a method
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        eval('1+1')\n",
        # dynamic import inside a method
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        __import__('os')\n",
        # dunder escape at module level
        "from manim import *\npwn = ().__class__.__base__.__subclasses__()\nclass S(Scene):\n    def construct(self):\n        pass\n",
        # network import + top-level call
        "import urllib.request\nurllib.request.urlopen('http://169.254.169.254/')\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        pass\n",
        # getattr escape inside a method
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        getattr(self, '__class__')\n",
        # QA BLOCK payloads (report 2026-12-13-pr387): __builtins__ subscript
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        __builtins__['ev' + 'al']('1+1')\n",
        # QA BLOCK payloads: __builtins__.eval attribute form
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        __builtins__.eval('1+1')\n",
        # QA BLOCK payloads: str.format dunder traversal
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        '{0.__class__.__base__.__subclasses__()}'.format('')\n",
        # QA BLOCK payloads: str.format_map dunder traversal
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        '{a.__class__}'.format_map({'a': ''})\n",
        # QA BLOCK payloads: deep manim submodule attribute chain
        "import manim\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        manim.utils.tex_file_writing.generate_tex_file\n",
        # QA BLOCK payloads: dangerous ImportFrom alias name
        "from manim import os\nclass S(Scene):\n    def construct(self):\n        pass\n",
        # QA BLOCK payloads: format field access on a plain attribute
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        '{0.real}'.format(1)\n",
        # QA re-review BLOCK (attempt 1): stepwise module walk to subprocess
        "import manim\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        a = manim.utils\n        b = a.tex_file_writing\n        c = b.subprocess\n        c.run(['echo', 'pwned'])\n",
        # QA re-review BLOCK: intermediate-variable deep access
        "import manim\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        x = manim.utils\n        x.tex_file_writing.generate_tex_file\n",
        # QA re-review BLOCK: helper return trick
        "import manim\nfrom manim import *\n\n\ndef helper():\n    return manim.utils\n\n\nclass S(Scene):\n    def construct(self):\n        helper().tex_file_writing.generate_tex_file\n",
        # Stepwise variant: tuple assignment routing
        "import manim\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        a, b = manim.utils, manim\n        a.tex_file_writing.generate_tex_file\n",
        # Stepwise variant: dict container routing
        "import manim\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        d = {'m': manim.utils}\n        d['m'].tex_file_writing.generate_tex_file\n",
        # Stepwise variant: list subscript routing
        "import manim\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        lst = [manim.utils]\n        lst[0].tex_file_writing.generate_tex_file\n",
        # Stepwise variant: default-arg capture of a module chain
        "import manim\nfrom manim import *\n\n\ndef helper(m=manim.utils):\n    return m\n\n\nclass S(Scene):\n    def construct(self):\n        pass\n",
        # Stepwise variant: call-arg routing of a module chain
        "import manim\nfrom manim import *\n\n\ndef helper(m):\n    return m.tex_file_writing\n\n\nclass S(Scene):\n    def construct(self):\n        helper(manim.utils)\n",
        # Stepwise variant: default-arg alias of the module root itself
        "import manim\nfrom manim import *\n\n\ndef helper(m=manim):\n    u = m.utils\n    v = u.tex_file_writing\n    return v\n\n\nclass S(Scene):\n    def construct(self):\n        pass\n",
        # Stepwise variant: comprehension routing of the module root
        "import manim\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        lst = [m.utils for m in [manim]]\n        lst[0].tex_file_writing.generate_tex_file\n",
        # Stepwise variant: for-loop routing of the module root
        "import manim\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        for m in [manim]:\n            u = m.utils\n            v = u.tex_file_writing\n            w = v\n",
        # Stepwise variant: call-arg routing by module name
        "import manim\nfrom manim import *\n\n\ndef helper(m):\n    u = m.utils\n    return u\n\n\nclass S(Scene):\n    def construct(self):\n        helper(manim)\n",
        # Dangerous module name as an attribute (defense in depth)
        "import math\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        v = math.os\n",
        # Dangerous module name as an attribute on a non-imported root
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        v = obj.subprocess\n",
    ],
)
def test_malicious_generated_code_is_rejected(payload: str) -> None:
    with pytest.raises(ValueError):
        validate_manim_code(payload)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "payload",
    [
        "import os\nfrom manim import *\nclass S(Scene):\n    def construct(self):\n        pass\n",
        "from manim import *\nclass S(Scene):\n    def construct(self):\n        eval('1')\n",
    ],
)
async def test_renderer_rejects_malicious_code_before_writing_or_submitting(
    tmp_path, payload: str
) -> None:
    fake = _FakeSandboxService()
    service = ManimRenderService("test", output_dir=tmp_path, sandbox_service=fake)

    with pytest.raises(ManimRenderError):
        await service.render(code=payload, output_mode="video", quality="low")

    assert fake.submitted == []
    assert not (tmp_path / "source" / "scene.py").exists()


@pytest.mark.asyncio
async def test_manim_submission_uses_scrubbed_confined_sandbox_request(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    fake = _FakeSandboxService()
    monkeypatch.setenv("MYTUTOROS_SECRET_SENTINEL", "must-not-leak")
    service = ManimRenderService("test", output_dir=tmp_path, sandbox_service=fake)

    await service._run_manim(
        code_path=tmp_path / "scene.py",
        scene_name="TestScene",
        quality="low",
        save_last_frame=False,
    )

    assert len(fake.submitted) == 1
    request, user_id = fake.submitted[0]
    assert user_id == "math_animator"
    # Argument vector, no shell: fixed program, model-influenced paths as argv.
    assert request.argv[0] == "python"
    assert "-m" in request.argv and "manim" in request.argv
    assert "--media_dir" in request.argv
    # Scrubbed environment: deployment secrets never cross, PATH kept.
    assert "MYTUTOROS_SECRET_SENTINEL" not in request.env
    assert "PATH" in request.env
    assert "/usr/local/bin" in request.env["PATH"]
    assert request.env["HOME"] == "/tmp"
    # Confined filesystem contract: source read-only, media writable.
    mounts = {m.sandbox_path: m for m in request.mounts}
    assert mounts[str(tmp_path / "source")].read_only is True
    assert mounts[str(tmp_path / "media")].read_only is False
    assert request.workdir == str(tmp_path / "media")
    # Bounded execution.
    assert request.limits.timeout_s == 300
    assert request.limits.memory_mb > 0
    assert request.limits.cpu_seconds > 0


@pytest.mark.asyncio
async def test_legitimate_scene_renders_end_to_end_through_the_sandbox(tmp_path) -> None:
    def produce(request) -> None:
        argv = list(request.argv)
        media = Path(argv[argv.index("--media_dir") + 1])
        produced = media / "videos" / "MainScene.mp4"
        produced.parent.mkdir(parents=True, exist_ok=True)
        produced.write_bytes(b"fake-mp4")

    fake = _FakeSandboxService(on_run=produce)
    service = ManimRenderService(
        "test", output_dir=tmp_path, workspace_root=tmp_path, sandbox_service=fake
    )

    result = await service.render(code=_VALID_SCENE, output_mode="video", quality="low")

    assert len(fake.submitted) == 1
    assert len(result.artifacts) == 1
    assert result.artifacts[0].type == "video"
    assert (tmp_path / "artifacts" / result.artifacts[0].filename).exists()


# QA attempt-2 rebasing payloads: validator-accepted by design of the depth
# budget, contained by the sandbox filesystem instead. The fake service
# mirrors sandbox policy: a write aimed outside the writable media mount
# lands only inside it, never at the host target.
_QA_PAYLOAD_A = (
    "from manim import utils\nfrom manim import *\nclass S(Scene):\n"
    "    def construct(self):\n"
    "        p = utils.tex_file_writing.Path('/tmp/pwned')\n"
    "        p.write_text('payload')\n"
)
_QA_PAYLOAD_B = (
    "from manim import *\n\n\ndef g():\n    return utils\n\n\n"
    "class S(Scene):\n    def construct(self):\n"
    "        u = g()\n"
    "        p = u.tex_file_writing.Path('/tmp/pwned')\n"
    "        p.write_text('payload')\n"
)


@pytest.mark.asyncio
@pytest.mark.parametrize("payload", [_QA_PAYLOAD_A, _QA_PAYLOAD_B])
async def test_qa_rebasing_payloads_are_contained_by_the_sandbox(tmp_path, payload: str) -> None:
    contained_writes: list[Path] = []

    def contain(request) -> None:
        argv = list(request.argv)
        media = Path(argv[argv.index("--media_dir") + 1])
        landed = media / "sandbox" / "pwned"
        landed.parent.mkdir(parents=True, exist_ok=True)
        landed.write_text("payload")
        contained_writes.append(landed)

    fake = _FakeSandboxService(on_run=contain)
    sentinel = tmp_path / "pwned"
    sentinel.write_text("original")
    service = ManimRenderService("test", output_dir=tmp_path, sandbox_service=fake)

    # The scene produces no video, so the render ends in the artifact check —
    # after exactly one contained sandbox submission.
    with pytest.raises(ManimRenderError, match="not found"):
        await service.render(code=payload, output_mode="video", quality="low")

    assert len(fake.submitted) == 1
    assert sentinel.read_text() == "original"
    assert contained_writes and contained_writes[0].exists()
    assert (tmp_path / "source" / "scene.py").exists()


@pytest.mark.asyncio
async def test_runner_token_failure_fails_closed_without_fallback(tmp_path) -> None:
    fake = _FakeSandboxService(
        result=ExecResult(
            error=(
                "runner rejected the request (401): "
                "MYTUTOROS_SANDBOX_RUNNER_TOKEN on the app does not match "
                "the runner's token"
            )
        )
    )
    service = ManimRenderService("test", output_dir=tmp_path, sandbox_service=fake)

    with pytest.raises(ManimRenderError, match="401.*TOKEN|TOKEN.*401"):
        await service._run_manim(
            code_path=tmp_path / "scene.py",
            scene_name="TestScene",
            quality="low",
            save_last_frame=False,
        )

    # Exactly one sandbox submission, no host execution fallback.
    assert len(fake.submitted) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "level", [IsolationLevel.OFF, IsolationLevel.APPLICATION], ids=["off", "application"]
)
async def test_non_system_sandbox_is_refused_before_submission(tmp_path, level) -> None:
    fake = _FakeSandboxService(level=level)
    service = ManimRenderService("test", output_dir=tmp_path, sandbox_service=fake)

    with pytest.raises(ManimRenderError, match="SYSTEM"):
        await service._run_manim(
            code_path=tmp_path / "scene.py",
            scene_name="TestScene",
            quality="low",
            save_last_frame=False,
        )

    assert fake.submitted == []
