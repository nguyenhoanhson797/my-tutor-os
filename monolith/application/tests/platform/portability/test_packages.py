import io
import stat
from uuid import uuid4
import zipfile

import pytest

from mytutoros.platform.portability.package import PackageError, build_package, inspect_package


def content():
    return {
        "title": "Test",
        "description": "",
        "modules": [
            {
                "id": str(uuid4()),
                "title": "M",
                "position": 0,
                "lessons": [
                    {
                        "id": str(uuid4()),
                        "title": "L",
                        "position": 0,
                        "blocks": [
                            {
                                "id": str(uuid4()),
                                "type": "heading",
                                "schemaVersion": 1,
                                "data": {"text": "Hello", "level": 2},
                            }
                        ],
                    }
                ],
            }
        ],
    }


def package():
    return build_package(
        content(),
        {},
        {
            "identifier": "CC-BY-4.0",
            "allow_export": True,
            "allow_edit": True,
            "allow_remix": True,
            "attribution": "Creator",
        },
        {"creator": "Creator", "release_id": str(uuid4())},
    )


def rewrite(payload, change):
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        files = {name: archive.read(name) for name in archive.namelist()}
    change(files)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, value in files.items():
            archive.writestr(name, value)
    return output.getvalue()


def test_round_trip_preserves_content_and_license():
    result = inspect_package(package())
    assert result.content["title"] == "Test"
    assert result.license["attribution"] == "Creator"
    assert result.assets == {}


def test_entry_budget_is_checked_before_the_archive_is_opened(monkeypatch):
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        for index in range(1001):
            archive.writestr(f"entry-{index}", b"")

    def refuse(*args, **kwargs):
        raise AssertionError("ZipFile must not be constructed for an over-budget archive")

    monkeypatch.setattr("mytutoros.platform.portability.package.zipfile.ZipFile", refuse)
    with pytest.raises(PackageError, match="expansion"):
        inspect_package(output.getvalue())


@pytest.mark.parametrize(
    "name",
    [
        "../escape",
        "/escape",
        "C:/escape",
        "assets\\escape",
        "assets/../escape",
        "assets/X",
        "ASSETS/x",
    ],
)
def test_rejects_traversal_or_unmanifested_paths(name):
    with pytest.raises(PackageError):
        inspect_package(rewrite(package(), lambda files: files.update({name: b"bad"})))


def test_rejects_checksum_mismatch():
    with pytest.raises(PackageError):
        inspect_package(rewrite(package(), lambda files: files.update({"course.json": b"{}"})))


def test_rejects_duplicate_paths():
    output = io.BytesIO(package())
    with zipfile.ZipFile(output, "a") as archive:
        archive.writestr("course.json", "{}")
    with pytest.raises(PackageError):
        inspect_package(output.getvalue())


def test_rejects_case_collisions_and_symlinks():
    payload = rewrite(
        package(), lambda files: files.update({"assets/X": b"one", "assets/x": b"two"})
    )
    with pytest.raises(PackageError):
        inspect_package(payload)
    output = io.BytesIO(package())
    with zipfile.ZipFile(output, "a") as archive:
        entry = zipfile.ZipInfo("assets/link")
        entry.create_system = 3
        entry.external_attr = (stat.S_IFLNK | 0o777) << 16
        archive.writestr(entry, "../outside")
    with pytest.raises(PackageError):
        inspect_package(output.getvalue())


def test_asset_bytes_and_list_attribution_are_preserved():
    value = content()
    asset_id = str(uuid4())
    value["modules"][0]["lessons"][0]["blocks"][0] = {
        "id": str(uuid4()),
        "type": "image",
        "schemaVersion": 1,
        "data": {"asset_id": asset_id, "alt": "Example"},
    }
    license = {
        "identifier": "CC-BY-4.0",
        "allow_export": True,
        "allow_edit": True,
        "allow_remix": True,
        "attribution": ["One", "Two\nThree"],
    }
    result = inspect_package(
        build_package(
            value,
            {asset_id: b"example bytes"},
            license,
            {},
            [{"id": asset_id, "mime_type": "image/png", "license": license}],
        )
    )
    assert result.assets[asset_id] == b"example bytes"
    assert result.license["attribution"] == ["One", "Two\nThree"]
    assert result.asset_metadata[0]["license"] == license


def test_rejects_expansion_before_reading_content():
    payload = rewrite(package(), lambda files: files.update({"bomb": b"0" * 1000000}))
    with pytest.raises(PackageError):
        inspect_package(payload, max_expanded_bytes=1000)


def test_rejects_unknown_mandatory_block_and_private_fields():
    value = content()
    value["modules"][0]["lessons"][0]["blocks"][0]["type"] = "arbitrary.execute"
    with pytest.raises(PackageError):
        build_package(value, {}, inspect_package(package()).license, {})
    value = content()
    value["notes"] = "Private learner note"
    with pytest.raises(PackageError):
        build_package(value, {}, inspect_package(package()).license, {})
