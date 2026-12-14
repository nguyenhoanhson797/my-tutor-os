"""User-supplied files served over HTTP must be inert (audit #54, K18).

Every route that streams a user-supplied file — inline preview or download —
must carry ``Content-Security-Policy: sandbox...`` and
``X-Content-Type-Options: nosniff`` so uploaded HTML/SVG/XML cannot execute in
the application origin. This file lives under ``tests/api``, which the PR jobs
collect (standing venue rule for this wave).

Each arm calls the real handler with its store seam monkeypatched to a tmp
file and asserts on the actual response headers.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

import pytest


def _assert_inert_file_headers(response) -> None:
    headers = response.headers
    assert headers.get("x-content-type-options") == "nosniff"
    csp = headers.get("content-security-policy", "")
    assert "sandbox" in csp, f"missing sandbox CSP on user-file response: {dict(headers)!r}"


def _run(coro):
    return asyncio.run(coro)


def test_attachment_preview_is_sandboxed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.api.routers import attachments
    from mytutoros.services.storage import LocalDiskAttachmentStore

    root = tmp_path / "attachments"
    session_dir = root / "sess1"
    session_dir.mkdir(parents=True)
    (session_dir / "att1_evil.html").write_text("<script>alert(1)</script>", encoding="utf-8")
    store = LocalDiskAttachmentStore(root=root)
    monkeypatch.setattr(attachments, "get_attachment_store", lambda: store)

    response = _run(attachments.get_attachment("sess1", "att1", "evil.html"))

    _assert_inert_file_headers(response)
    assert "inline" in response.headers.get("content-disposition", "")


def test_output_plain_branch_is_sandboxed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.api.routers import outputs

    target = tmp_path / "evil.svg"
    target.write_text("<svg onload=alert(1)>", encoding="utf-8")
    monkeypatch.setattr(outputs, "_resolve_output", lambda _svc, _p: target)
    monkeypatch.setattr(outputs, "_request_path_service", lambda: None)

    response = _run(outputs.read_output("evil.svg", _auth=None))

    _assert_inert_file_headers(response)


def test_output_video_lesson_branch_keeps_its_sandbox_csp(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mytutoros.api.routers import outputs

    lesson = tmp_path / "video_lesson"
    lesson.mkdir()
    target = lesson / "lesson.html"
    target.write_text("<html></html>", encoding="utf-8")
    monkeypatch.setattr(outputs, "_resolve_output", lambda _svc, _p: target)
    monkeypatch.setattr(outputs, "_request_path_service", lambda: None)

    response = _run(outputs.read_output("video_lesson/lesson.html", _auth=None))

    assert "sandbox" in response.headers.get("content-security-policy", "")


def test_kb_raw_file_inline_is_sandboxed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.api.routers import knowledge

    target = tmp_path / "evil.html"
    target.write_text("<script>alert(1)</script>", encoding="utf-8")
    monkeypatch.setattr(knowledge, "_resolve_kb_raw_file_or_404", lambda _kb, _f: target)

    response = _run(knowledge.serve_kb_raw_file("kb", "evil.html"))

    _assert_inert_file_headers(response)
    assert "inline" in response.headers.get("content-disposition", "")


def test_kb_text_preview_is_sandboxed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.api.routers import knowledge

    target = tmp_path / "doc.txt"
    target.write_text("raw", encoding="utf-8")
    monkeypatch.setattr(knowledge, "_resolve_kb_raw_file_or_404", lambda _kb, _f: target)

    async def fake_extract(_target, **_kwargs):
        return "<script>alert(1)</script>"

    monkeypatch.setattr(knowledge, "extract_text_from_path_isolated", fake_extract)

    response = _run(knowledge.serve_kb_raw_file_text_preview("kb", "doc.txt"))

    _assert_inert_file_headers(response)


class _FakeReadingStore:
    def __init__(self, path: Path) -> None:
        self._path = path

    def manifest(self, _material_id: str):
        return SimpleNamespace(filename="evil.html", mime="text/html")

    def raw_path(self, _material_id: str) -> Path:
        return self._path

    def render_path(self, _material_id: str) -> Path:
        return self._path

    def asset_path(self, _material_id: str, _name: str) -> Path:
        return self._path

    def media_path(self, _material_id: str, _name: str) -> Path:
        return self._path

    def media_items(self, _material_id: str):
        return [{"name": "x.png", "mime": "image/png"}]


def _patch_reading(monkeypatch: pytest.MonkeyPatch, path: Path) -> None:
    from mytutoros.api.routers import reading

    monkeypatch.setattr(reading, "_store", lambda: _FakeReadingStore(path))
    monkeypatch.setattr(reading, "assert_learning_material", lambda _mid: None)


def test_reading_raw_and_render_are_sandboxed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mytutoros.api.routers import reading

    target = tmp_path / "evil.html"
    target.write_text("<script>alert(1)</script>", encoding="utf-8")
    _patch_reading(monkeypatch, target)

    _assert_inert_file_headers(_run(reading.get_raw("m1")))
    _assert_inert_file_headers(_run(reading.get_render("m1")))


def test_reading_snapshot_asset_is_sandboxed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mytutoros.api.routers import reading

    target = tmp_path / "snap.png"
    target.write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 32)
    _patch_reading(monkeypatch, target)

    _assert_inert_file_headers(_run(reading.get_snapshot_asset("m1", "snap.png")))


def test_reading_media_is_sandboxed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.api.routers import reading

    target = tmp_path / "x.png"
    target.write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 32)
    _patch_reading(monkeypatch, target)

    _assert_inert_file_headers(_run(reading.get_material_media("m1", "x.png")))


def test_library_download_carries_the_same_headers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mytutoros.api.routers import file_library

    target = tmp_path / "evil.html"
    target.write_text("<script>alert(1)</script>", encoding="utf-8")
    entry = {"filename": "evil.html", "is_deleted": False}

    async def fake_get_file(_fid):
        return entry

    fake_store = SimpleNamespace(
        get_file=fake_get_file,
        resolve_path=lambda _fid: target,
    )
    monkeypatch.setattr(file_library, "_get_store", lambda: fake_store)

    response = _run(file_library.download_library_file("f1", _auth=None))

    _assert_inert_file_headers(response)
    assert "attachment" in response.headers.get("content-disposition", "")


def test_workspace_export_zip_carries_the_same_headers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mytutoros.api.routers import workspace as workspace_router
    from mytutoros.services.workspace import data_migration

    target = tmp_path / "export.zip"
    target.write_bytes(b"PK\x03\x04" + b"0" * 32)
    monkeypatch.setattr(workspace_router, "_assert_migration_access", lambda: None)
    monkeypatch.setattr(data_migration, "export_path", lambda _op: target)

    response = _run(workspace_router.download_workspace_export("op123456789"))

    _assert_inert_file_headers(response)
    assert "attachment" in response.headers.get("content-disposition", "")


def test_co_writer_asset_is_sandboxed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.api.routers import co_writer

    doc_root = tmp_path / "doc"
    assets = doc_root / "assets"
    assets.mkdir(parents=True)
    name = "a" * 32 + ".png"
    (assets / name).write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 32)
    fake_storage = SimpleNamespace(doc_root=lambda _doc_id: doc_root)
    monkeypatch.setattr(co_writer, "get_co_writer_storage", lambda: fake_storage)

    response = _run(co_writer.read_note_asset("a" * 32, name))

    _assert_inert_file_headers(response)


def test_avatar_image_is_sandboxed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from mytutoros.api.routers import auth
    from mytutoros.multi_user import identity

    target = tmp_path / "avatar.png"
    target.write_bytes(b"\x89PNG\r\n\x1a\n" + b"0" * 32)
    monkeypatch.setattr(identity, "get_avatar_file", lambda _uid: target)

    response = _run(auth.get_avatar_image("u_ada", None))

    _assert_inert_file_headers(response)


def test_platform_asset_download_is_sandboxed(monkeypatch: pytest.MonkeyPatch) -> None:
    """QA delta: stored platform asset bytes stream through user_file_headers()."""
    from uuid import uuid4

    from mytutoros.platform.assets import router as assets_router

    class _Body:
        def __init__(self) -> None:
            self._pending = b"<script>alert(1)</script>"

        def read(self, _size: int) -> bytes:
            chunk, self._pending = self._pending, b""
            return chunk

        def close(self) -> None:
            return None

    storage = SimpleNamespace(read=lambda _key: _Body())
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(storage=storage)))
    asset = SimpleNamespace(object_key="assets/evil.html", mime_type="text/html")
    monkeypatch.setattr(assets_router, "get_asset", lambda _s, _a, _id: asset)

    response = assets_router.content(uuid4(), request, session=None, actor=None)

    _assert_inert_file_headers(response)
    assert response.headers.get("content-disposition") == "attachment"
    assert response.headers.get("cache-control") == "private, no-store"
