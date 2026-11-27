from dataclasses import dataclass
import hashlib
import io
import json
import re
import stat
import unicodedata
from uuid import UUID
import zipfile

from pydantic import ValidationError

from mytutoros.platform.courses.schemas import CourseInput
from mytutoros.platform.zip_bounds import MAX_CENTRAL_DIRECTORY_BYTES, entry_budget_ok


class PackageError(ValueError):
    pass


@dataclass(frozen=True)
class InspectedPackage:
    content: dict
    assets: dict[str, bytes]
    asset_metadata: list[dict]
    license: dict
    provenance: dict


def _json(data):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise PackageError("Duplicate JSON key")
            result[key] = value
        return result

    try:
        return json.loads(
            data,
            object_pairs_hook=unique,
            parse_constant=lambda _: (_ for _ in ()).throw(PackageError("Invalid JSON constant")),
        )
    except (ValueError, UnicodeError, TypeError) as error:
        raise PackageError("Invalid package JSON") from error


def _encode(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode()


def _license(value):
    if not isinstance(value, dict) or set(value) != {
        "identifier",
        "allow_export",
        "allow_edit",
        "allow_remix",
        "attribution",
    }:
        raise PackageError("Explicit license permissions and attribution required")
    if not all(type(value[key]) is bool for key in ("allow_export", "allow_edit", "allow_remix")):
        raise PackageError("Invalid license permissions")
    attribution = value["attribution"]
    valid_attribution = (
        isinstance(attribution, str)
        and len(attribution) <= 20000
        or isinstance(attribution, list)
        and len(attribution) <= 100
        and all(isinstance(item, str) and len(item) <= 20000 for item in attribution)
    )
    if (
        not isinstance(value["identifier"], str)
        or not value["identifier"]
        or len(value["identifier"]) > 120
        or not valid_attribution
    ):
        raise PackageError("Invalid license attribution")
    return value


def _content(value):
    try:
        return CourseInput.model_validate(value).model_dump(mode="json", exclude_none=True)
    except (ValidationError, TypeError) as error:
        raise PackageError("Unsupported or unsafe course content") from error


def _path(name):
    if (
        not isinstance(name, str)
        or not name
        or "\\" in name
        or ":" in name
        or "\x00" in name
        or name.startswith("/")
        or any(part in ("", ".", "..") for part in name.split("/"))
    ):
        raise PackageError("Unsafe archive path")
    if unicodedata.normalize("NFC", name) != name or any(ord(char) < 32 for char in name):
        raise PackageError("Noncanonical archive path")
    return name.casefold()


def _asset_ids(content):
    return {
        str(UUID(value))
        for module in content["modules"]
        for lesson in module["lessons"]
        for block in lesson["blocks"]
        for key, value in block["data"].items()
        if key in {"asset_id", "captions_asset_id"} and value
    }


def build_package(content, assets, license, provenance, asset_metadata=None):
    content, license = _content(content), _license(license)
    if set(assets) != _asset_ids(content):
        raise PackageError("Assets must exactly match instructional references")
    if not isinstance(provenance, dict) or set(provenance) - {
        "creator",
        "release_id",
        "course_id",
        "imported_from",
    }:
        raise PackageError("Invalid provenance")
    files = {"course.json": _encode(content)}
    metadata = {item["id"]: item for item in (asset_metadata or [])}
    descriptions = []
    for asset_id, data in assets.items():
        UUID(asset_id)
        path = f"assets/{asset_id}"
        files[path] = data
        item = metadata.get(asset_id, {})
        descriptions.append(
            {
                "id": asset_id,
                "path": path,
                "mime_type": item.get("mime_type", "application/octet-stream"),
                "license": _license(item.get("license", license)),
            }
        )
    manifest = {
        "format": "coursepkg",
        "version": 1,
        "course_path": "course.json",
        "license": license,
        "provenance": provenance,
        "assets": descriptions,
        "files": {
            name: {"sha256": hashlib.sha256(data).hexdigest(), "size_bytes": len(data)}
            for name, data in files.items()
        },
    }
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", _encode(manifest))
        for path, data in files.items():
            archive.writestr(path, data)
    payload = output.getvalue()
    inspect_package(payload)
    return payload


def inspect_package(
    payload, max_archive_bytes=50_000_000, max_expanded_bytes=100_000_000, max_entries=1000
):
    """Validate the full archive in memory before any storage or draft writes."""
    if len(payload) > max_archive_bytes:
        raise PackageError("Archive size limit exceeded")
    if not entry_budget_ok(
        payload,
        max_entries=max_entries,
        max_central_directory_bytes=MAX_CENTRAL_DIRECTORY_BYTES,
    ):
        raise PackageError("Archive expansion limit exceeded")
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            infos = archive.infolist()
            if (
                len(infos) > max_entries
                or sum(info.file_size for info in infos) > max_expanded_bytes
            ):
                raise PackageError("Archive expansion limit exceeded")
            names = set()
            for info in infos:
                canonical = _path(info.filename)
                mode = info.external_attr >> 16
                if (
                    canonical in names
                    or info.is_dir()
                    or stat.S_ISLNK(mode)
                    or (stat.S_IFMT(mode) not in (0, stat.S_IFREG))
                    or info.flag_bits & 1
                    or info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                ):
                    raise PackageError("Duplicate, colliding or unsupported archive entry")
                if info.file_size > max(1_000_000, info.compress_size * 200):
                    raise PackageError("Archive compression ratio limit exceeded")
                names.add(canonical)
            if (
                "manifest.json" not in archive.namelist()
                or archive.getinfo("manifest.json").file_size > 1_000_000
            ):
                raise PackageError("Manifest is required")
            manifest = _json(archive.read("manifest.json"))
            if (
                not isinstance(manifest, dict)
                or set(manifest)
                != {"format", "version", "course_path", "license", "provenance", "assets", "files"}
                or manifest["format"] != "coursepkg"
                or type(manifest["version"]) is not int
                or manifest["version"] != 1
                or manifest["course_path"] != "course.json"
            ):
                raise PackageError("Unsupported package manifest")
            license = _license(manifest["license"])
            if not isinstance(manifest["provenance"], dict) or set(manifest["provenance"]) - {
                "creator",
                "release_id",
                "course_id",
                "imported_from",
            }:
                raise PackageError("Invalid provenance")
            checksums = manifest["files"]
            if (
                not isinstance(checksums, dict)
                or set(archive.namelist()) != {"manifest.json", *checksums}
                or "course.json" not in checksums
            ):
                raise PackageError("Unmanifested or missing archive entries")
            files = {}
            for path, description in checksums.items():
                _path(path)
                if (
                    not isinstance(description, dict)
                    or set(description) != {"sha256", "size_bytes"}
                    or not isinstance(description["sha256"], str)
                    or not re.fullmatch("[0-9a-f]{64}", description["sha256"])
                    or type(description["size_bytes"]) is not int
                    or description["size_bytes"] != archive.getinfo(path).file_size
                ):
                    raise PackageError("Invalid checksum record")
                data = archive.read(path)
                if hashlib.sha256(data).hexdigest() != description["sha256"]:
                    raise PackageError("Package checksum mismatch")
                files[path] = data
            content = _content(_json(files["course.json"]))
            assets, descriptions = {}, manifest["assets"]
            if not isinstance(descriptions, list):
                raise PackageError("Invalid assets")
            for item in descriptions:
                if not isinstance(item, dict) or set(item) != {
                    "id",
                    "path",
                    "mime_type",
                    "license",
                }:
                    raise PackageError("Invalid asset metadata")
                asset_id = str(UUID(item["id"]))
                if (
                    asset_id in assets
                    or item["path"] != f"assets/{asset_id}"
                    or item["path"] not in files
                    or not isinstance(item["mime_type"], str)
                    or len(item["mime_type"]) > 120
                ):
                    raise PackageError("Invalid or duplicate asset")
                _license(item["license"])
                assets[asset_id] = files[item["path"]]
            if set(assets) != _asset_ids(content) or set(files) != {
                "course.json",
                *[item["path"] for item in descriptions],
            }:
                raise PackageError("Asset references do not match package")
            return InspectedPackage(content, assets, descriptions, license, manifest["provenance"])
    except PackageError:
        raise
    except (
        zipfile.BadZipFile,
        KeyError,
        TypeError,
        ValueError,
        RuntimeError,
        NotImplementedError,
        OSError,
    ) as error:
        raise PackageError("Invalid course package") from error
