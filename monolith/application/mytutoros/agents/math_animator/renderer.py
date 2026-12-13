"""Manim rendering service for the math animator capability."""

from __future__ import annotations

import ast
import asyncio
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
from typing import Awaitable, Callable

from mytutoros.services.path_service import get_path_service

from .models import RenderedArtifact, RenderResult
from .utils import build_repair_error_message, slugify_filename, trim_error_message

YON_IMAGE_PATTERN = re.compile(
    r"###\s*YON_IMAGE_(\d+)_START\s*###\s*(.*?)\s*###\s*YON_IMAGE_\1_END\s*###",
    re.DOTALL | re.IGNORECASE,
)
SCENE_PATTERN = re.compile(r"class\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*.*?Scene.*?\)\s*:")

QUALITY_FLAG_MAP = {
    "low": "-ql",
    "medium": "-qm",
    "high": "-qh",
}

# Generated-code allowlist (security audit F-d887c45006 / F-87eced0c61).
# LLM-authored code is written to scene.py and executed by a Manim subprocess,
# so anything outside this list must never reach the renderer: only
# manim/numpy/math imports, no dunder access, no dynamic-import/eval/file
# builtins, no decorators or global mutation, plain-name scene bases, and no
# executable statements at module level (imports, simple constant assignments,
# helper functions and Scene classes only). The generator applies the same
# validator so a rejected script is just another unusable generation (retry),
# and the renderer re-checks before writing or spawning — defense in depth.
# QA re-review payloads (2026-12-13-pr387) closed the indirect forms: dunder-
# shaped names (`__builtins__['ev'+'al']`, `__builtins__.eval`), runtime
# format-string traversal (`.format`/`.format_map` field access is invisible
# to the AST), and deep module surface (dotted imports, dangerous
# ImportFrom aliases, deep attribute chains through imported packages).
# QA re-review attempt 1 then executed stepwise aliasing (a = manim.utils;
# b = a.tex_file_writing; c = b.subprocess; c.run(...)), which resets any
# per-expression depth count. Attempt 2 takes the stricter CTO-ruling shape
# (B): a chain rooted at an imported module (or a plain-name alias of one)
# may only be consumed immediately — as a call target, in arithmetic /
# comparison, interpolated in an f-string, as a class base / annotation, or
# as a bare discarded expression. Rebinding it into a variable, return,
# argument, container, subscript, or default is rejected, so there is no
# aliasing boundary for depth to reset at. Dangerous module names are also
# rejected as attribute names anywhere, defense in depth.
_ALLOWED_IMPORT_ROOTS = frozenset({"manim", "numpy", "math"})
_FORBIDDEN_IMPORT_ALIASES = frozenset(
    {
        "builtins",
        "code",
        "codeop",
        "ctypes",
        "ftplib",
        "glob",
        "http",
        "importlib",
        "io",
        "marshal",
        "multiprocessing",
        "nt",
        "os",
        "pathlib",
        "pickle",
        "pkgutil",
        "platform",
        "posix",
        "pty",
        "requests",
        "runpy",
        "shutil",
        "signal",
        "smtplib",
        "socket",
        "ssl",
        "subprocess",
        "sys",
        "telnetlib",
        "tempfile",
        "threading",
        "urllib",
        "webbrowser",
        "zipimport",
    }
)
_FORBIDDEN_ATTRIBUTES = frozenset({"format", "format_map"})
_DANGEROUS_ATTRIBUTES = _FORBIDDEN_IMPORT_ALIASES | frozenset({"Popen", "popen", "system"})
_MAX_ATTRIBUTE_DEPTH = 2


def _is_dunder_shaped(name: str) -> bool:
    return name.startswith("__") and name.endswith("__")


def _alias_is_forbidden(name: str) -> bool:
    return _is_dunder_shaped(name) or name in _FORBIDDEN_NAMES or name in _FORBIDDEN_IMPORT_ALIASES


_FORBIDDEN_NAMES = frozenset(
    {
        "eval",
        "exec",
        "open",
        "compile",
        "__import__",
        "input",
        "breakpoint",
        "globals",
        "locals",
        "vars",
        "getattr",
        "setattr",
        "delattr",
        "help",
        "exit",
        "quit",
    }
)
_ALLOWED_TOP_LEVEL = (
    ast.Import,
    ast.ImportFrom,
    ast.ClassDef,
    ast.FunctionDef,
    ast.AsyncFunctionDef,
)
# The Manim child inherits only what it needs to find its own tools
# (interpreter libraries, ffmpeg/latex via PATH, a temp dir); deployment
# secrets in the server environment never cross into generated-code execution.
_CHILD_ENV_KEEP = (
    "PATH",
    "PATHEXT",
    "SystemRoot",
    "WINDIR",
    "COMSPEC",
    "TEMP",
    "TMP",
    "TMPDIR",
    "HOME",
    "USERPROFILE",
    "LANG",
    "LC_ALL",
    "TERM",
)


def _chain_root_name(node: ast.AST) -> str | None:
    cursor = node
    while isinstance(cursor, ast.Attribute):
        cursor = cursor.value
    return cursor.id if isinstance(cursor, ast.Name) else None


def _collect_immediate(node: ast.AST | None, marked: set[int]) -> None:
    """Mark attribute chains consumed on the spot (call target, arithmetic,
    comparison, f-string interpolation) — never stored or passed onward."""
    if isinstance(node, ast.Attribute):
        cursor: ast.AST = node
        while isinstance(cursor, ast.Attribute):
            marked.add(id(cursor))
            cursor = cursor.value
    elif isinstance(node, ast.Call):
        _collect_immediate(node.func, marked)
    elif isinstance(node, ast.BinOp):
        _collect_immediate(node.left, marked)
        _collect_immediate(node.right, marked)
    elif isinstance(node, ast.UnaryOp):
        _collect_immediate(node.operand, marked)
    elif isinstance(node, ast.Compare):
        _collect_immediate(node.left, marked)
        for comparator in node.comparators:
            _collect_immediate(comparator, marked)
    elif isinstance(node, ast.FormattedValue):
        _collect_immediate(node.value, marked)
        _collect_immediate(node.format_spec, marked)
    elif isinstance(node, ast.JoinedStr):
        for value in node.values:
            _collect_immediate(value, marked)


def _module_root_names(tree: ast.AST) -> tuple[set[str], set[str]]:
    """(directly imported bindings, those plus plain-name aliases of them).

    Aliases propagate through ``x = manim``, tuple unpacking of names, and
    parameters whose default is a module name — the cheap capture forms.
    An attribute-valued rebinding is rejected by the immediate-use rule
    itself, so it never needs to propagate.
    """
    direct: set[str] = set()
    nodes = list(ast.walk(tree))
    for node in nodes:
        if isinstance(node, ast.Import):
            for alias in node.names:
                direct.add(alias.asname or alias.name)
        elif isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if alias.name != "*":
                    direct.add(alias.asname or alias.name)

    roots = set(direct)

    def _pairs(targets: list[ast.expr], values: list[ast.expr]) -> None:
        for target, value in zip(targets, values, strict=False):
            if isinstance(target, ast.Name) and isinstance(value, ast.Name) and value.id in roots:
                roots.add(target.id)

    def _target_names(target: ast.AST) -> list[str]:
        if isinstance(target, ast.Name):
            return [target.id]
        if isinstance(target, (ast.Tuple, ast.List)):
            names: list[str] = []
            for elt in target.elts:
                names.extend(_target_names(elt))
            return names
        return []

    def _iter_yields_root(expr: ast.AST) -> bool:
        if isinstance(expr, ast.Name):
            return expr.id in roots
        if isinstance(expr, (ast.Tuple, ast.List, ast.Set)):
            return any(isinstance(elt, ast.Name) and elt.id in roots for elt in expr.elts)
        return False

    def _param_defaults(arguments: ast.arguments) -> None:
        positional = [*arguments.posonlyargs, *arguments.args]
        defaults = [None] * (len(positional) - len(arguments.defaults)) + list(arguments.defaults)
        for param, default in zip(positional, defaults, strict=False):
            if isinstance(default, ast.Name) and default.id in roots:
                roots.add(param.arg)
        for param, default in zip(arguments.kwonlyargs, arguments.kw_defaults, strict=False):
            if isinstance(default, ast.Name) and default.id in roots:
                roots.add(param.arg)

    func_params: dict[str, list[str]] = {}
    for node in nodes:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            arguments = node.args
            names = [param.arg for param in (*arguments.posonlyargs, *arguments.args)]
            names += [param.arg for param in arguments.kwonlyargs]
            func_params.setdefault(node.name, []).extend(names)

    changed = True
    while changed:
        before = len(roots)
        for node in nodes:
            if isinstance(node, ast.Assign):
                value = node.value
                if isinstance(value, (ast.Tuple, ast.List)):
                    for target in node.targets:
                        if isinstance(target, (ast.Tuple, ast.List)):
                            _pairs(target.elts, value.elts)
                        elif isinstance(value, ast.Name) and value.id in roots:
                            roots.update(_target_names(target))
                elif isinstance(value, ast.Name) and value.id in roots:
                    for target in node.targets:
                        roots.update(_target_names(target))
            elif (
                isinstance(node, ast.AnnAssign)
                and isinstance(node.target, ast.Name)
                and isinstance(node.value, ast.Name)
                and node.value.id in roots
            ):
                roots.add(node.target.id)
            elif isinstance(node, ast.NamedExpr) and isinstance(node.value, ast.Name):
                if node.value.id in roots:
                    roots.update(_target_names(node.target))
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                _param_defaults(node.args)
            elif isinstance(node, (ast.For, ast.AsyncFor, ast.comprehension)):
                if _iter_yields_root(node.iter):
                    roots.update(_target_names(node.target))
            elif isinstance(node, (ast.With, ast.AsyncWith)):
                for item in node.items:
                    if isinstance(item.context_expr, ast.Name) and item.context_expr.id in roots:
                        if item.optional_vars is not None:
                            roots.update(_target_names(item.optional_vars))
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
                params = func_params.get(node.func.id, [])
                for param, arg in zip(params, node.args, strict=False):
                    if isinstance(arg, ast.Name) and arg.id in roots:
                        roots.add(param)
                for keyword in node.keywords:
                    if (
                        keyword.arg
                        and keyword.arg in params
                        and isinstance(keyword.value, ast.Name)
                        and keyword.value.id in roots
                    ):
                        roots.add(keyword.arg)
        changed = len(roots) != before
    return direct, roots


def _immediately_consumed(tree: ast.AST, direct_roots: set[str]) -> set[int]:
    marked: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            _collect_immediate(node.func, marked)
        elif isinstance(
            node, (ast.BinOp, ast.UnaryOp, ast.Compare, ast.FormattedValue, ast.JoinedStr)
        ):
            _collect_immediate(node, marked)
        elif isinstance(node, ast.Expr) and _chain_root_name(node.value) in direct_roots:
            _collect_immediate(node.value, marked)
        elif isinstance(node, ast.ClassDef):
            for base in node.bases:
                _collect_immediate(base, marked)
        elif isinstance(node, ast.AnnAssign):
            _collect_immediate(node.annotation, marked)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            _collect_immediate(node.returns, marked)
            arguments = node.args
            params = [
                *arguments.posonlyargs,
                *arguments.args,
                *arguments.kwonlyargs,
                arguments.vararg,
                arguments.kwarg,
            ]
            for param in params:
                if param is not None:
                    _collect_immediate(param.annotation, marked)
    return marked


def validate_manim_code(code: str) -> None:
    """Reject generated code outside the Manim allowlist. Raises ``ValueError``."""
    try:
        tree = ast.parse(code)
    except SyntaxError as exc:
        raise ValueError(f"generated code does not parse: {exc}") from exc

    for node in tree.body:
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
            if isinstance(node.value.value, str):
                continue  # module docstring
        if isinstance(node, ast.Assign):
            if any(isinstance(part, ast.Call) for part in ast.walk(node.value)):
                raise ValueError("top-level assignments may not call anything")
            continue
        if isinstance(node, ast.AnnAssign):
            if node.value is not None and any(
                isinstance(part, ast.Call) for part in ast.walk(node.value)
            ):
                raise ValueError("top-level assignments may not call anything")
            continue
        if not isinstance(node, _ALLOWED_TOP_LEVEL):
            raise ValueError(
                f"top-level {type(node).__name__} statements are not allowed "
                "in generated Manim code"
            )

    direct_roots, module_roots = _module_root_names(tree)
    consumed = _immediately_consumed(tree, direct_roots)

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                # Exactly the allowed roots: no dotted/submodule imports.
                if alias.name not in _ALLOWED_IMPORT_ROOTS:
                    raise ValueError(f"import of {alias.name!r} is not allowed in generated code")
                if alias.asname and _alias_is_forbidden(alias.asname):
                    raise ValueError(
                        f"import alias {alias.asname!r} is not allowed in generated code"
                    )
        elif isinstance(node, ast.ImportFrom):
            if node.level or not node.module:
                raise ValueError("relative imports are not allowed in generated code")
            if node.module not in _ALLOWED_IMPORT_ROOTS:
                raise ValueError(f"import from {node.module!r} is not allowed in generated code")
            for alias in node.names:
                if alias.name == "*":
                    continue
                if _alias_is_forbidden(alias.name):
                    raise ValueError(
                        f"imported name {alias.name!r} is not allowed in generated code"
                    )
                if alias.asname and _alias_is_forbidden(alias.asname):
                    raise ValueError(
                        f"import alias {alias.asname!r} is not allowed in generated code"
                    )
        elif isinstance(node, ast.Name):
            if _is_dunder_shaped(node.id):
                raise ValueError(f"use of {node.id!r} is not allowed in generated code")
            if node.id in _FORBIDDEN_NAMES:
                raise ValueError(f"use of {node.id!r} is not allowed in generated code")
        elif isinstance(node, ast.Attribute):
            if _is_dunder_shaped(node.attr):
                raise ValueError(f"dunder access {node.attr!r} is not allowed in generated code")
            if node.attr in _FORBIDDEN_ATTRIBUTES:
                raise ValueError(f"attribute {node.attr!r} is not allowed in generated code")
            if node.attr in _DANGEROUS_ATTRIBUTES:
                raise ValueError(f"attribute {node.attr!r} is not allowed in generated code")
            if _chain_root_name(node) in module_roots and id(node) not in consumed:
                raise ValueError(
                    "module-rooted attribute chains may only be used immediately "
                    "(called, interpolated, compared, or in arithmetic), "
                    "never rebound, returned, or passed onward"
                )
            depth = 0
            cursor: ast.AST = node
            while isinstance(cursor, ast.Attribute):
                depth += 1
                cursor = cursor.value
            if depth > _MAX_ATTRIBUTE_DEPTH:
                raise ValueError("attribute chains deeper than 2 are not allowed in generated code")
        elif isinstance(node, (ast.Global, ast.Nonlocal)):
            raise ValueError("global/nonlocal statements are not allowed in generated code")
        elif isinstance(node, ast.ClassDef):
            if node.decorator_list:
                raise ValueError("decorators are not allowed in generated code")
            if node.keywords:
                raise ValueError("class keywords are not allowed in generated code")
            for base in node.bases:
                if not isinstance(base, (ast.Name, ast.Attribute)):
                    raise ValueError("scene class bases must be plain names")
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if node.decorator_list:
                raise ValueError("decorators are not allowed in generated code")


def _child_env() -> dict[str, str]:
    return {key: os.environ[key] for key in _CHILD_ENV_KEEP if key in os.environ}


def _no_window_kwargs() -> dict:
    if os.name != "nt":
        return {}
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return {"creationflags": flags} if flags else {}


class ManimRenderError(RuntimeError):
    """Raised when Manim rendering fails."""


class ManimRenderService:
    def __init__(
        self,
        turn_id: str,
        progress_callback: Callable[[str, bool], Awaitable[None]] | None = None,
        *,
        output_dir: str | Path | None = None,
        workspace_root: str | Path | None = None,
    ) -> None:
        self.turn_id = turn_id
        self.progress_callback = progress_callback
        self.workspace_root = Path(workspace_root).resolve() if workspace_root else None
        self.path_service = None if output_dir else get_path_service()
        self.base_dir = (
            Path(output_dir).resolve()
            if output_dir
            else self.path_service.get_agent_dir("math_animator") / turn_id
        )
        self.source_dir = self.base_dir / "source"
        self.artifacts_dir = self.base_dir / "artifacts"
        self.media_dir = self.base_dir / "media"
        self.meta_dir = self.base_dir / "meta"
        for path in (self.source_dir, self.artifacts_dir, self.media_dir, self.meta_dir):
            path.mkdir(parents=True, exist_ok=True)

    async def render(self, *, code: str, output_mode: str, quality: str) -> RenderResult:
        try:
            validate_manim_code(code)
        except ValueError as exc:
            raise ManimRenderError(f"Generated code rejected: {exc}") from exc
        await self._emit_progress(f"Preparing {output_mode} render workspace (quality={quality}).")
        source_name = "scene.py" if output_mode == "video" else "scene_image.py"
        source_path = self.source_dir / source_name
        source_path.write_text(code, encoding="utf-8")
        await self._emit_progress(f"Saved generated code to {source_name}.", raw=True)

        if output_mode == "image":
            artifacts = await self._render_image_blocks(code=code, quality=quality)
        else:
            artifacts = [await self._render_video(code_path=source_path, quality=quality)]

        source_code_path = str(source_path)
        if self.workspace_root is not None:
            source_code_path = source_path.resolve().relative_to(self.workspace_root).as_posix()
        return RenderResult(
            output_mode=output_mode,
            artifacts=artifacts,
            source_code_path=source_code_path,
            quality=quality,
        )

    async def _render_video(self, *, code_path: Path, quality: str) -> RenderedArtifact:
        scene_name = self._extract_scene_name(code_path.read_text(encoding="utf-8"))
        await self._emit_progress(f"Launching Manim scene `{scene_name}`.")
        await self._run_manim(
            code_path=code_path, scene_name=scene_name, quality=quality, save_last_frame=False
        )
        video_file = self._find_rendered_file(".mp4")
        target_name = slugify_filename(f"{self.turn_id}-{scene_name}.mp4", f"{self.turn_id}.mp4")
        artifact_path = self.artifacts_dir / target_name
        artifact_path.write_bytes(video_file.read_bytes())
        await self._emit_progress(f"Saved rendered video as {artifact_path.name}.")
        return self._build_artifact(artifact_path, "video", "video/mp4", "Animation video")

    async def _render_image_blocks(self, *, code: str, quality: str) -> list[RenderedArtifact]:
        matches = list(YON_IMAGE_PATTERN.finditer(code))
        if not matches:
            raise ManimRenderError(
                "Image mode requires code blocks wrapped in ### YON_IMAGE_n_START ### / END ###."
            )

        residual = YON_IMAGE_PATTERN.sub("", code).strip()
        if residual:
            raise ManimRenderError("Image mode code must only contain YON_IMAGE anchor blocks.")

        artifacts: list[RenderedArtifact] = []
        for idx, match in enumerate(matches, start=1):
            block_code = match.group(2).strip()
            try:
                validate_manim_code(block_code)
            except ValueError as exc:
                raise ManimRenderError(f"Generated code rejected: {exc}") from exc
            block_path = self.source_dir / f"image_block_{idx:02d}.py"
            block_path.write_text(block_code, encoding="utf-8")
            scene_name = self._extract_scene_name(block_code)
            await self._emit_progress(
                f"Rendering image block {idx}/{len(matches)} with scene `{scene_name}`."
            )
            await self._run_manim(
                code_path=block_path,
                scene_name=scene_name,
                quality=quality,
                save_last_frame=True,
            )
            image_file = self._find_rendered_file(".png")
            artifact_path = self.artifacts_dir / f"image-{idx:02d}.png"
            artifact_path.write_bytes(image_file.read_bytes())
            await self._emit_progress(f"Saved image artifact {artifact_path.name}.")
            artifacts.append(
                self._build_artifact(
                    artifact_path,
                    "image",
                    "image/png",
                    f"Image {idx}",
                )
            )
        return artifacts

    async def _run_manim(
        self,
        *,
        code_path: Path,
        scene_name: str,
        quality: str,
        save_last_frame: bool,
    ) -> None:
        quality_flag = QUALITY_FLAG_MAP.get(quality, "-qm")
        command = [
            sys.executable,
            "-m",
            "manim",
            quality_flag,
            str(code_path),
            scene_name,
            "--media_dir",
            str(self.media_dir),
            "--progress_bar",
            "none",
        ]
        if save_last_frame:
            command.append("-s")
        else:
            command.extend(["--format", "mp4"])

        await self._emit_progress(
            f"Started Manim process for `{scene_name}` with command: {' '.join(command)}",
            raw=True,
        )

        # Use subprocess.Popen instead of asyncio.create_subprocess_exec
        # for Windows compatibility (SelectorEventLoop doesn't support
        # asyncio subprocesses). Reader threads + asyncio.Queue preserve
        # real-time streaming output.
        process = subprocess.Popen(
            command,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=_child_env(),
            start_new_session=os.name != "nt",
            **_no_window_kwargs(),
        )

        _SENTINEL = None
        queue: asyncio.Queue[tuple[str, str] | None] = asyncio.Queue()
        loop = asyncio.get_running_loop()

        def _reader(stream, prefix: str) -> None:
            assert stream is not None
            for raw_line in stream:
                line = raw_line.decode(errors="ignore").strip()
                if line:
                    loop.call_soon_threadsafe(queue.put_nowait, (prefix, line))
            loop.call_soon_threadsafe(queue.put_nowait, _SENTINEL)

        threading.Thread(target=_reader, args=(process.stdout, "stdout"), daemon=True).start()
        threading.Thread(target=_reader, args=(process.stderr, "stderr"), daemon=True).start()

        stdout_lines: list[str] = []
        stderr_lines: list[str] = []
        streams_open = 2
        try:
            async with asyncio.timeout(300):
                while streams_open > 0:
                    item = await queue.get()
                    if item is _SENTINEL:
                        streams_open -= 1
                        continue
                    prefix, line = item
                    lines = stdout_lines if prefix == "stdout" else stderr_lines
                    lines.append(line[:4000])
                    if len(lines) > 2000:
                        del lines[:1000]
                    await self._emit_progress(f"[{prefix}] {line[:4000]}", raw=True)
                return_code = await asyncio.to_thread(process.wait)
        except BaseException:
            from mytutoros.runtime.process import kill_process_tree

            await asyncio.to_thread(kill_process_tree, process.pid)
            await asyncio.to_thread(process.wait)
            raise
        await self._emit_progress(f"Manim process finished with exit code {return_code}.", raw=True)
        if return_code != 0:
            detail = trim_error_message(
                "\n".join(
                    part for part in ["\n".join(stdout_lines), "\n".join(stderr_lines)] if part
                )
            )
            try:
                generated_code = code_path.read_text(encoding="utf-8")
            except OSError:
                # The renderer's stderr is still the cause if the source file
                # disappeared while Manim was running.
                generated_code = ""
            raise ManimRenderError(build_repair_error_message(detail, code=generated_code))

    async def _emit_progress(self, message: str, raw: bool = False) -> None:
        if self.progress_callback is None:
            return
        await self.progress_callback(message, raw)

    def _find_rendered_file(self, suffix: str) -> Path:
        # Manim stores many transient chunks under ``partial_movie_files``.
        # We only want the final exported artifact for the scene.
        matches = [
            path
            for path in self.media_dir.rglob(f"*{suffix}")
            if "partial_movie_files" not in path.parts
        ]
        if not matches:
            matches = list(self.media_dir.rglob(f"*{suffix}"))
        if not matches:
            raise ManimRenderError(f"Rendered {suffix} artifact not found.")
        return max(matches, key=lambda path: path.stat().st_mtime)

    @staticmethod
    def _extract_scene_name(code: str) -> str:
        match = SCENE_PATTERN.search(code)
        if not match:
            raise ManimRenderError("Generated code does not define a renderable Manim Scene class.")
        return match.group(1)

    def _build_artifact(
        self,
        artifact_path: Path,
        artifact_type: str,
        content_type: str,
        label: str,
    ) -> RenderedArtifact:
        if self.workspace_root is not None:
            relative_path = artifact_path.resolve().relative_to(self.workspace_root).as_posix()
            url = ""
        else:
            assert self.path_service is not None
            relative_path = ""
            rel_path = artifact_path.resolve().relative_to(
                self.path_service.user_data_dir.resolve()
            )
            url = f"/files/outputs/{rel_path.as_posix()}"
        return RenderedArtifact(
            type=artifact_type,
            filename=artifact_path.name,
            url=url,
            content_type=content_type,
            label=label,
            relative_path=relative_path,
        )


__all__ = [
    "ManimRenderError",
    "ManimRenderService",
    "YON_IMAGE_PATTERN",
    "validate_manim_code",
]
