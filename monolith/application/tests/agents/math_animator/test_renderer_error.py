"""A missing generated source must not hide Manim's actual failure."""

from __future__ import annotations

from io import BytesIO
import subprocess

import pytest

from mytutoros.agents.math_animator.renderer import (
    ManimRenderError,
    ManimRenderService,
    validate_manim_code,
)


@pytest.mark.asyncio
async def test_failed_manim_preserves_stderr_when_source_disappears(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    class FailedProcess:
        stdout = BytesIO(b"")
        stderr = BytesIO(b"FileNotFoundError: latex compiler missing\n")

        def wait(self) -> int:
            return 1

    monkeypatch.setattr(
        "mytutoros.agents.math_animator.renderer.subprocess.Popen",
        lambda *_args, **_kwargs: FailedProcess(),
    )
    service = ManimRenderService("test", output_dir=tmp_path)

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
async def test_renderer_rejects_malicious_code_before_writing_or_spawning(
    monkeypatch: pytest.MonkeyPatch, tmp_path, payload: str
) -> None:
    spawned: list = []
    monkeypatch.setattr(
        "mytutoros.agents.math_animator.renderer.subprocess.Popen",
        lambda *a, **k: spawned.append((a, k)),
    )
    service = ManimRenderService("test", output_dir=tmp_path)

    with pytest.raises(ManimRenderError):
        await service.render(code=payload, output_mode="video", quality="low")

    assert spawned == []
    assert not (tmp_path / "source" / "scene.py").exists()


@pytest.mark.asyncio
async def test_manim_child_gets_a_scrubbed_windowless_environment(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    captured: dict = {}

    class FakeProcess:
        stdout = BytesIO(b"")
        stderr = BytesIO(b"")

        def wait(self) -> int:
            return 0

    def fake_popen(*args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return FakeProcess()

    monkeypatch.setattr("mytutoros.agents.math_animator.renderer.subprocess.Popen", fake_popen)
    monkeypatch.setattr(subprocess, "CREATE_NO_WINDOW", 0x08000000, raising=False)
    monkeypatch.setattr("os.name", "nt")
    monkeypatch.setenv("MYTUTOROS_SECRET_SENTINEL", "must-not-leak")
    service = ManimRenderService("test", output_dir=tmp_path)

    await service._run_manim(
        code_path=tmp_path / "scene.py",
        scene_name="TestScene",
        quality="low",
        save_last_frame=False,
    )

    env = captured["kwargs"].get("env") or {}
    assert "MYTUTOROS_SECRET_SENTINEL" not in env
    assert "PATH" in env
    assert captured["kwargs"].get("creationflags") == 0x08000000
