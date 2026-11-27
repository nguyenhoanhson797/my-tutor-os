import io
from io import BytesIO
import json
from pathlib import Path
import zipfile

import pytest

from mytutoros.platform.assets.scanner import ALLOWED_MIME_TYPES, LocalScanner

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 8
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 8
PDF = b"%PDF-1.7\n" + b"\x00" * 8
COURSEPKG = (
    Path(__file__).resolve().parents[2] / "fixtures" / "coursepkg" / "teaching-basics.coursepkg"
).read_bytes()
MP4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 8
TEXT = b"hello world\n"
VTT = b"WEBVTT\n\n00:00.000 --> 00:01.000\nHi\n"


def scanner(**overrides):
    values = {"max_bytes": 1024 * 1024}
    values.update(overrides)
    return LocalScanner(**values)


def coursepkg(*, version=1, extra_entries=(), padding=""):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        manifest = {
            "format": "coursepkg",
            "version": version,
            "course_path": "course.json",
            "files": {"course.json": {"sha256": "0" * 64, "size_bytes": 2}},
            "padding": padding,
        }
        archive.writestr("manifest.json", json.dumps(manifest))
        archive.writestr("course.json", b"{}")
        for name in extra_entries:
            archive.writestr(name, b"")
    return output.getvalue()


@pytest.mark.parametrize(
    ("mime_type", "payload"),
    [
        ("image/png", PNG),
        ("image/jpeg", JPEG),
        ("application/pdf", PDF),
        ("application/zip", COURSEPKG),
        ("video/mp4", MP4),
        ("text/plain", TEXT),
        ("text/vtt", VTT),
    ],
)
def test_allowed_type_with_matching_content_is_accepted(mime_type, payload):
    assert scanner().scan(BytesIO(payload), mime_type, len(payload)) is True


@pytest.mark.parametrize("mime_type", sorted(ALLOWED_MIME_TYPES))
def test_body_that_does_not_match_the_declared_type_is_refused(mime_type):
    # Invalid UTF-8 and no binary signature: no allowed type can justify it.
    payload = b"\xff\xfe\x00\x00"
    assert scanner().scan(BytesIO(payload), mime_type, len(payload)) is False


@pytest.mark.parametrize(
    "mime_type",
    [
        "",
        "application/octet-stream",
        "image/svg+xml",
        "text/html",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
)
def test_types_outside_the_allowlist_are_refused(mime_type):
    assert scanner().scan(BytesIO(COURSEPKG), mime_type, len(COURSEPKG)) is False


def test_application_zip_is_not_a_blanket_archive_allow():
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("notes.txt", b"an ordinary archive")
    payload = output.getvalue()
    assert payload.startswith(b"PK\x03\x04")
    assert scanner().scan(BytesIO(payload), "application/zip", len(payload)) is False


def test_application_zip_with_a_foreign_manifest_is_refused():
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr(
            "manifest.json",
            json.dumps({"format": "backup", "version": 1, "course_path": "course.json"}),
        )
        archive.writestr("course.json", b"{}")
    payload = output.getvalue()
    assert scanner().scan(BytesIO(payload), "application/zip", len(payload)) is False


def test_coursepkg_entry_count_is_bounded():
    accepted = coursepkg(extra_entries=[f"assets/{index}" for index in range(998)])
    assert scanner().scan(BytesIO(accepted), "application/zip", len(accepted)) is True

    refused = coursepkg(extra_entries=[f"assets/{index}" for index in range(999)])
    assert scanner().scan(BytesIO(refused), "application/zip", len(refused)) is False


def test_entry_budget_is_checked_before_the_zip_is_opened(monkeypatch):
    payload = coursepkg(extra_entries=[f"assets/{index}" for index in range(999)])

    def refuse(*args, **kwargs):
        raise AssertionError("ZipFile must not be constructed for an over-budget archive")

    monkeypatch.setattr("mytutoros.platform.assets.coursepkg.zipfile.ZipFile", refuse)
    assert scanner().scan(BytesIO(payload), "application/zip", len(payload)) is False


def end_of_central_directory(*, entries=1, cd_size=100, cd_offset=0, comment=b""):
    return (
        b"PK\x05\x06"
        + b"\x00\x00"
        + b"\x00\x00"
        + entries.to_bytes(2, "little")
        + entries.to_bytes(2, "little")
        + cd_size.to_bytes(4, "little")
        + cd_offset.to_bytes(4, "little")
        + len(comment).to_bytes(2, "little")
        + comment
    )


def test_a_zip64_locator_is_refused_before_the_zip_is_opened(monkeypatch):
    prefix = b"PK\x03\x04" + b"\x00" * 100
    eocd_offset = len(prefix) + 20
    # The plain EOCD is internally consistent (24 + 100 == 124) so only the ZIP64
    # locator check can refuse it; without that check zipfile follows the locator.
    payload = (
        prefix
        + b"PK\x06\x07"
        + b"\x00" * 16
        + end_of_central_directory(entries=1, cd_size=100, cd_offset=eocd_offset - 100)
    )

    def refuse(*args, **kwargs):
        raise AssertionError("ZipFile must not be constructed for a ZIP64 archive")

    monkeypatch.setattr("mytutoros.platform.assets.coursepkg.zipfile.ZipFile", refuse)
    assert scanner().scan(BytesIO(payload), "application/zip", len(payload)) is False


def test_an_inconsistent_central_directory_pointer_is_refused_before_the_zip_is_opened(
    monkeypatch,
):
    prefix = b"PK\x03\x04" + b"\x00" * 100
    # The EOCD is at 104 but claims its 100-byte directory starts at 0.
    payload = prefix + end_of_central_directory(entries=1, cd_size=100, cd_offset=0)

    def refuse(*args, **kwargs):
        raise AssertionError("ZipFile must not be constructed for an inconsistent archive")

    monkeypatch.setattr("mytutoros.platform.assets.coursepkg.zipfile.ZipFile", refuse)
    assert scanner().scan(BytesIO(payload), "application/zip", len(payload)) is False


def test_coursepkg_central_directory_size_is_bounded(monkeypatch):
    # 902 entries (under the count cap) but long names push the central directory past 1 MB.
    extra = [f"assets/{index:04d}-" + "a" * 1200 for index in range(900)]
    payload = coursepkg(extra_entries=extra)
    assert 1_000_000 < len(payload) < 4_000_000

    def refuse(*args, **kwargs):
        raise AssertionError("ZipFile must not be constructed for an over-budget archive")

    monkeypatch.setattr("mytutoros.platform.assets.coursepkg.zipfile.ZipFile", refuse)
    assert (
        scanner(max_bytes=4_000_000).scan(BytesIO(payload), "application/zip", len(payload))
        is False
    )


@pytest.mark.parametrize(
    "payload",
    [
        b"PK\x03\x04",
        COURSEPKG[:-10],
        COURSEPKG + b"trailing",
    ],
)
def test_a_truncated_or_trailing_eocd_is_refused(payload):
    assert scanner().scan(BytesIO(payload), "application/zip", len(payload)) is False


def test_coursepkg_manifest_expansion_is_bounded():
    payload = coursepkg(padding="a" * 1_100_000)
    # The crafted archive is small; only its manifest entry claims to expand past 1 MB.
    assert len(payload) < 1_000_000
    assert scanner().scan(BytesIO(payload), "application/zip", len(payload)) is False


def test_coursepkg_version_must_be_an_integer_not_a_boolean():
    refused = coursepkg(version=True)
    assert scanner().scan(BytesIO(refused), "application/zip", len(refused)) is False

    accepted = coursepkg(version=1)
    assert scanner().scan(BytesIO(accepted), "application/zip", len(accepted)) is True


def test_application_zip_without_course_json_is_refused():
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr(
            "manifest.json",
            json.dumps(
                {"format": "coursepkg", "version": 1, "course_path": "course.json", "files": {}}
            ),
        )
    payload = output.getvalue()
    assert scanner().scan(BytesIO(payload), "application/zip", len(payload)) is False


def test_oversize_and_undersize_are_refused():
    limited = scanner(max_bytes=4)
    assert limited.scan(BytesIO(b"hello"), "text/plain", 5) is False
    assert limited.scan(BytesIO(b"hell"), "text/plain", 4) is True
    assert limited.scan(BytesIO(b""), "text/plain", 0) is False
    assert limited.scan(BytesIO(b""), "text/plain", -1) is False


def test_declared_size_must_match_the_stream_length():
    # A larger object must not be approved on the strength of its first bytes: the extra
    # byte read exposes the mismatch and the asset is rejected.
    assert scanner().scan(BytesIO(b"hello!"), "text/plain", 5) is False
    # A truncated object is rejected too.
    assert scanner().scan(BytesIO(b"hell"), "text/plain", 5) is False


def test_a_short_read_stream_is_read_to_the_declared_size():
    class ShortReads:
        def __init__(self, data):
            self.data = data
            self.offset = 0

        def read(self, size):
            chunk = self.data[self.offset : self.offset + min(size, 3)]
            self.offset += len(chunk)
            return chunk

    assert scanner().scan(ShortReads(TEXT), "text/plain", len(TEXT)) is True
    # The extra-byte check still sees an object longer than its declaration.
    assert scanner().scan(ShortReads(TEXT + b"!"), "text/plain", len(TEXT)) is False


def test_declared_size_must_be_an_integer():
    assert scanner().scan(BytesIO(TEXT), "text/plain", None) is False
    assert scanner().scan(BytesIO(TEXT), "text/plain", "13") is False


def test_invalid_utf8_text_is_refused():
    assert scanner().scan(BytesIO(b"\xff\xfe"), "text/plain", 2) is False


def test_vtt_needs_its_header_and_accepts_a_utf8_bom():
    assert scanner().scan(BytesIO(b"not captions"), "text/vtt", 12) is False
    assert scanner().scan(BytesIO(b"\xef\xbb\xbf" + VTT), "text/vtt", len(VTT) + 3) is True


def test_a_stream_error_is_refused_rather_than_raised():
    class Broken:
        def read(self, size):
            raise OSError("read failed")

    assert scanner().scan(Broken(), "text/plain", 1) is False


def test_allowed_list_matches_the_product_upload_policy():
    # assets/service.py validate_upload accepts exactly these types. Keep the two gates in
    # step: widening the product policy means adding the type here and its check above.
    assert set(ALLOWED_MIME_TYPES) == {
        "image/png",
        "image/jpeg",
        "application/pdf",
        "application/zip",
        "text/plain",
        "text/vtt",
        "video/mp4",
    }
