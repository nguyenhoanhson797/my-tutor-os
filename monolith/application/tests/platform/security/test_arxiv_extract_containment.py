"""ArXiv source extraction containment (audit item 492, finding F-5d02c6beaa).

``TexDownloader._extract_tar`` and ``_extract_zip`` must never create files or
links outside the extraction directory, and legitimately named siblings must
still be extracted. Archives are built in ``tmp_path``; no network or dev stack.

Venue: ``tests/platform`` is collected by a PR CI shard, so these arms execute
on the PR.
"""

from __future__ import annotations

import io
from pathlib import Path
import stat
import tarfile
import zipfile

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


def test_zip_symlink_entry_cannot_create_escaping_link(tmp_path: Path) -> None:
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
