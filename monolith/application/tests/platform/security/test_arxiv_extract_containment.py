"""ArXiv source extraction containment (audit F4, items 492 and 496).

``TexDownloader._extract_tar`` and ``_extract_zip`` must never create files or
links outside the extraction directory, and legitimately named siblings must
still be extracted. Archives are built in ``tmp_path``; no network or dev stack.

Item 496 adds the "unextractable member" arm: a legally named member such as
``.../.../escape.txt`` passes the name resolver yet raises ``FileNotFoundError``
while the parent directories are created, and on the F4 base that error aborted
the whole batch. The arm drives the real ``download_arxiv_source`` seam with
``requests.get`` mocked, so it asserts on the caller-visible result too.

Venue: ``tests/platform`` is collected by a PR CI shard, so these arms execute
on the PR.
"""

from __future__ import annotations

from collections.abc import Iterable
import io
from pathlib import Path
import stat
import tarfile
from unittest.mock import MagicMock
import zipfile

import pytest

import mytutoros.tools.tex_downloader as tex_downloader_module
from mytutoros.tools.tex_downloader import TexDownloader

MIN_TEX = b"\\documentclass{article}\n\\begin{document}\nlegit\n\\end{document}\n"


def _downloader(tmp_path: Path) -> TexDownloader:
    return TexDownloader(workspace_dir=str(tmp_path / "ws"))


def _write_tar(path: Path, infos: list[tarfile.TarInfo], payloads: dict[str, bytes]) -> None:
    with tarfile.open(path, "w") as tar:
        for info in infos:
            data = payloads.get(info.name)
            if data is not None:
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
            else:
                tar.addfile(info)


def _regular(name: str, data: bytes) -> tarfile.TarInfo:
    info = tarfile.TarInfo(name=name)
    info.size = len(data)
    return info


def _extract_dir(tmp_path: Path) -> Path:
    extract_dir = tmp_path / "ws" / "work" / "extracted"
    extract_dir.mkdir(parents=True)
    return extract_dir


def _mock_response(content: bytes) -> MagicMock:
    response = MagicMock()
    response.content = content
    response.raise_for_status.return_value = None
    return response


def _tar_bytes(entries: Iterable[tuple[str, bytes]]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name, data in entries:
            info = tarfile.TarInfo(name=name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def _zip_bytes(entries: Iterable[tuple[str, bytes]]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in entries:
            zf.writestr(name, data)
    return buf.getvalue()


def _files_outside(root: Path, names: list[str]) -> list[Path]:
    hits = []
    for path in root.rglob("*"):
        if path.name in names and root not in path.parents:
            hits.append(path)
    return hits


def test_tar_symlink_member_with_outside_target_is_skipped(tmp_path: Path) -> None:
    outside = tmp_path / "outside_marker.txt"
    outside.write_text("outside", encoding="utf-8")
    tar_path = tmp_path / "source.tar"
    link_info = tarfile.TarInfo(name="innocent.tex")
    link_info.type = tarfile.SYMTYPE
    link_info.linkname = str(outside)
    _write_tar(
        tar_path,
        [_regular("main.tex", MIN_TEX), link_info],
        {"main.tex": MIN_TEX},
    )
    extract_dir = _extract_dir(tmp_path)

    _downloader(tmp_path)._extract_tar(tar_path, extract_dir)

    assert (extract_dir / "main.tex").read_bytes() == MIN_TEX
    link_path = extract_dir / "innocent.tex"
    assert not link_path.exists()
    assert not link_path.is_symlink()
    assert outside.read_text(encoding="utf-8") == "outside"


def test_tar_hardlink_member_with_outside_target_is_skipped(tmp_path: Path) -> None:
    outside = tmp_path / "outside_hardlink_target.txt"
    outside.write_text("outside", encoding="utf-8")
    tar_path = tmp_path / "source.tar"
    link_info = tarfile.TarInfo(name="innocent_hard.tex")
    link_info.type = tarfile.LNKTYPE
    link_info.linkname = str(outside)
    _write_tar(
        tar_path,
        [_regular("main.tex", MIN_TEX), link_info],
        {"main.tex": MIN_TEX},
    )
    extract_dir = _extract_dir(tmp_path)

    _downloader(tmp_path)._extract_tar(tar_path, extract_dir)

    assert (extract_dir / "main.tex").read_bytes() == MIN_TEX
    assert not (extract_dir / "innocent_hard.tex").exists()
    assert outside.read_text(encoding="utf-8") == "outside"


def test_tar_dotdot_and_absolute_members_are_not_written_outside(tmp_path: Path) -> None:
    abs_escape = tmp_path / "tar_abs_escape.txt"
    tar_path = tmp_path / "source.tar"
    _write_tar(
        tar_path,
        [
            _regular("main.tex", MIN_TEX),
            _regular("../tar_dotdot_escape.txt", b"escape"),
            _regular(str(abs_escape), b"escape"),
        ],
        {
            "main.tex": MIN_TEX,
            "../tar_dotdot_escape.txt": b"escape",
            str(abs_escape): b"escape",
        },
    )
    extract_dir = _extract_dir(tmp_path)

    _downloader(tmp_path)._extract_tar(tar_path, extract_dir)

    assert (extract_dir / "main.tex").read_bytes() == MIN_TEX
    assert list(tmp_path.rglob("tar_dotdot_escape.txt")) == []
    assert not abs_escape.exists()


def test_zip_dotdot_and_absolute_members_escape_nothing_and_offenders_skipped(
    tmp_path: Path,
) -> None:
    zip_path = tmp_path / "source.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("main.tex", MIN_TEX)
        zf.writestr("../zip_dotdot_escape.txt", b"escape")
        zf.writestr("/zip_abs_escape.txt", b"escape")
    extract_dir = _extract_dir(tmp_path)

    _downloader(tmp_path)._extract_zip(zip_path, extract_dir)

    assert (extract_dir / "main.tex").read_bytes() == MIN_TEX
    assert list(tmp_path.rglob("*zip_dotdot_escape.txt")) == []
    assert list(tmp_path.rglob("*zip_abs_escape.txt")) == []


def test_zip_drive_and_unc_prefixed_members_are_skipped(tmp_path: Path) -> None:
    zip_path = tmp_path / "source.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("main.tex", MIN_TEX)
        zf.writestr("C:/zip_drive_escape.txt", b"escape")
        zf.writestr("\\\\server\\share\\zip_unc_escape.txt", b"escape")
    extract_dir = _extract_dir(tmp_path)

    _downloader(tmp_path)._extract_zip(zip_path, extract_dir)

    assert (extract_dir / "main.tex").read_bytes() == MIN_TEX
    assert list(tmp_path.rglob("*zip_drive_escape.txt")) == []
    assert list(tmp_path.rglob("*zip_unc_escape.txt")) == []
    # Hardening only (item 496, N2): zipfile already sanitizes drive/UNC names;
    # these arms pin that comportment, they are not red on base.


def test_zip_symlink_entry_cannot_create_escaping_link(tmp_path: Path) -> None:
    """A zip ``S_IFLNK`` entry must not produce a file or link.

    Honest framing (item 496, N2): on the F4 base ``3b594dfc`` ``zipfile`` does
    not create a link, it writes ``innocent_link.tex`` as a *plain file holding
    the link-target path* (harmless junk, not an escape). This arm is therefore
    a no-write regression guard, not proof of a closed escape; the tar
    symlink/hardlink arms above are the real base escapes.
    """
    outside = tmp_path / "outside_zip_marker.txt"
    outside.write_text("outside", encoding="utf-8")
    zip_path = tmp_path / "source.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("main.tex", MIN_TEX)
        info = zipfile.ZipInfo("innocent_link.tex")
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        zf.writestr(info, str(outside))
    extract_dir = _extract_dir(tmp_path)

    _downloader(tmp_path)._extract_zip(zip_path, extract_dir)

    assert (extract_dir / "main.tex").read_bytes() == MIN_TEX
    link_path = extract_dir / "innocent_link.tex"
    assert not link_path.is_symlink()
    assert not link_path.exists()
    assert outside.read_text(encoding="utf-8") == "outside"


# ---------------------------------------------------------------------------
# Item 496 (N1): an unextractable member is skipped, it does not abort the batch
# ---------------------------------------------------------------------------

# ".../..." passes the name resolver (relative, not absolute, resolves inside the
# root) and raises FileNotFoundError while extracting where the parent
# directories are not created (Windows): on the F4 base (3b594dfc, 17fc4047) that
# aborted the whole tar batch and surfaced as "Processing failed". On Linux the
# parents are created, so the member is merely extracted inside the root.
UNEXTRACTABLE = ".../.../escape.txt"


def test_tar_unextractable_member_is_skipped_and_download_continues(
    tmp_path: Path,
) -> None:
    payload = _tar_bytes(
        [
            ("main.tex", MIN_TEX),
            (UNEXTRACTABLE, b"escape"),
        ]
    )
    downloader = _downloader(tmp_path)

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(tex_downloader_module.requests, "get", lambda *a, **k: _mock_response(payload))
        result = downloader.download_arxiv_source(arxiv_url="https://arxiv.org/abs/1706.03762")

    assert result.success is True, result.error
    assert result.tex_content is not None and "legit" in result.tex_content
    assert result.tex_path is not None
    assert Path(result.tex_path).read_bytes() == MIN_TEX
    # Extracted (Linux) or skipped (Windows), the member stays inside the workspace.
    assert [p for p in tmp_path.rglob("escape.txt") if (tmp_path / "ws") not in p.parents] == []
    assert not (tmp_path / "escape.txt").exists()


def test_tar_unextractable_member_does_not_stop_later_members(tmp_path: Path) -> None:
    tar_path = tmp_path / "source.tar"
    _write_tar(
        tar_path,
        [
            _regular(UNEXTRACTABLE, b"escape"),
            _regular("later.tex", MIN_TEX),
        ],
        {UNEXTRACTABLE: b"escape", "later.tex": MIN_TEX},
    )
    extract_dir = _extract_dir(tmp_path)

    _downloader(tmp_path)._extract_tar(tar_path, extract_dir)

    # Linux creates ".../..." as real directories, so the member is extractable
    # there and lands harmlessly inside the root (the abort in the F4 base only
    # happens where the parents are not created, e.g. Windows). Either way it
    # never leaves extract_dir, and the member after it is always extracted.
    assert (extract_dir / "later.tex").read_bytes() == MIN_TEX
    assert [p for p in tmp_path.rglob("escape.txt") if extract_dir not in p.parents] == []
    assert {p.name for p in extract_dir.rglob("*") if p.is_file()} == {
        "later.tex",
        "escape.txt",
    } or {p.name for p in extract_dir.rglob("*") if p.is_file()} == {"later.tex"}


def test_zip_unextractable_member_is_skipped_and_download_continues(
    tmp_path: Path,
) -> None:
    payload = _zip_bytes(
        [
            ("main.tex", MIN_TEX),
            (UNEXTRACTABLE, b"escape"),
        ]
    )
    downloader = _downloader(tmp_path)

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(tex_downloader_module.requests, "get", lambda *a, **k: _mock_response(payload))
        result = downloader.download_arxiv_source(arxiv_url="https://arxiv.org/abs/1706.03762")

    assert result.success is True, result.error
    assert result.tex_content is not None and "legit" in result.tex_content
    # zipfile.extract creates the missing parents, so the same name is not
    # unextractable in a zip; whatever happens it stays inside the workspace.
    assert _files_outside(tmp_path / "ws", ["escape.txt"]) == []
    assert not (tmp_path / "escape.txt").exists()


def test_zip_member_that_raises_while_extracting_is_skipped(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Guard the per-member catch: a raising member must not abort the zip batch."""
    zip_path = tmp_path / "source.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("main.tex", MIN_TEX)
        zf.writestr("boom.tex", b"boom")
    extract_dir = _extract_dir(tmp_path)
    real_extract = zipfile.ZipFile.extract

    def extract(self, member, path=None, pwd=None):
        name = member.filename if hasattr(member, "filename") else member
        if name == "boom.tex":
            raise FileNotFoundError(2, "No such file or directory", name)
        return real_extract(self, member, path, pwd)

    monkeypatch.setattr(zipfile.ZipFile, "extract", extract)

    _downloader(tmp_path)._extract_zip(zip_path, extract_dir)

    assert (extract_dir / "main.tex").read_bytes() == MIN_TEX
    assert not (extract_dir / "boom.tex").exists()


# ---------------------------------------------------------------------------
# Item 498 (N1b): FilterError and BadZipFile members are skipped, not fatal
# ---------------------------------------------------------------------------

# Both classes below are *not* ``OSError``/``ValueError`` subclasses, so the
# previous ``except (OSError, ValueError)`` let them escape the per-member guard
# and abort the whole batch, losing every member after the bad one.
#   tarfile.FilterError    : the filter="data" policy refuses the member
#   zipfile.BadZipFile     : a CRC-corrupt member fails while decompressing
# The staged layout is always: good member, offending member, later member.


def _corrupt_stored_member(zip_path: Path, member_name: str) -> None:
    """Flip one payload byte of a STORED member, keeping the directory intact.

    The archive is written with ``ZIP_STORED`` so the payload is literal in the
    file; the central directory keeps the *original* CRC, so reading the member
    back raises ``zipfile.BadZipFile: Bad CRC-32``. Nothing else changes, so the
    archive still opens and its other members still read normally.
    """
    payload = member_name.encode("utf-8")
    data = bytearray(zip_path.read_bytes())
    offset = data.find(payload) + len(payload)  # local header: comment byte follows
    cursor = offset + 1  # skip the NUL of the local header's file name
    data[cursor] ^= 0xFF
    zip_path.write_bytes(bytes(data))


def test_zip_crc_corrupt_member_is_skipped_and_later_member_extracted(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """A CRC-corrupt zip member must not abort the batch (the exact QA regression)."""
    zip_path = tmp_path / "source.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_STORED) as zf:
        zf.writestr("first.tex", b"\\section{first}\n")
        zf.writestr("corrupt.tex", b"corrupt-payload")
        zf.writestr("later.tex", MIN_TEX)
    _corrupt_stored_member(zip_path, "corrupt.tex")
    extract_dir = _extract_dir(tmp_path)

    with caplog.at_level("WARNING", logger=tex_downloader_module.logger.name):
        _downloader(tmp_path)._extract_zip(zip_path, extract_dir)

    assert (extract_dir / "first.tex").exists()
    # zipfile.extract writes the (corrupt) bytes to disk *before* the CRC check
    # runs, so "corrupt.tex" exists but holds garbage: what matters is that it
    # is inside extract_dir (never an escape) and that the batch continued.
    assert (extract_dir / "corrupt.tex").read_bytes() != b"corrupt-payload"
    assert [p for p in tmp_path.rglob("*") if p.name == "corrupt.tex"] == [
        extract_dir / "corrupt.tex"
    ]
    # The regression: on base the corrupt member aborted the loop and this was lost.
    assert (extract_dir / "later.tex").read_bytes() == MIN_TEX
    assert any(
        record.getMessage().startswith("Unextractable zip member corrupt.tex")
        and "BadZipFile" in record.getMessage()
        for record in caplog.records
    ), [record.getMessage() for record in caplog.records]


def test_tar_member_refused_by_data_filter_is_skipped_and_later_member_extracted(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    """A ``tarfile.FilterError`` from a member must not abort the batch.

    No real archive can reach the ``filter="data"`` refusal through
    ``_extract_tar``: every member the filter would refuse (escaping symlink or
    hard link, device/fifo, out-of-root path) is already skipped by the earlier
    explicit rules, so the ``FilterError`` guard is the last line of defence for
    a member those rules miss. This arm therefore **monkeypatches**
    ``tarfile.TarFile.extract`` to raise ``tarfile.FilterError`` for one member
    and delegates to the real implementation for the others; the archive itself
    is real. It proves: the refusal is logged, it is skipped rather than fatal,
    and the member after it is still extracted.
    """
    tar_path = tmp_path / "source.tar"
    _write_tar(
        tar_path,
        [
            _regular("first.tex", b"\\section{first}\n"),
            _regular("refused.tex", b"x"),
            _regular("later.tex", MIN_TEX),
        ],
        {"first.tex": b"\\section{first}\n", "refused.tex": b"x", "later.tex": MIN_TEX},
    )
    extract_dir = _extract_dir(tmp_path)
    real_extract = tarfile.TarFile.extract

    def extract(self, member, path="", set_attrs=True, *, numeric_owner=False, filter=None):
        if member.name == "refused.tex":
            raise tarfile.FilterError(
                member, "refused to link outside the destination (data filter)"
            )
        return real_extract(
            self,
            member,
            path,
            set_attrs=set_attrs,
            numeric_owner=numeric_owner,
            filter=filter,
        )

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(tarfile.TarFile, "extract", extract)
        with caplog.at_level("WARNING", logger=tex_downloader_module.logger.name):
            _downloader(tmp_path)._extract_tar(tar_path, extract_dir)

    assert (extract_dir / "first.tex").exists()
    assert not (extract_dir / "refused.tex").exists()
    # The regression: a FilterError used to abort the batch and lose this member.
    assert (extract_dir / "later.tex").read_bytes() == MIN_TEX
    assert any(
        record.getMessage().startswith("Unextractable tar member refused.tex")
        and "FilterError" in record.getMessage()
        for record in caplog.records
    ), [record.getMessage() for record in caplog.records]
