"""The one course-package rule shared by upload validation and the local scanner.

``application/zip`` means "course package" in every deployment: ``validate_upload`` (used
by both the S3/ClamAV and desktop paths) and ``LocalScanner`` call this helper, so a generic
ZIP is refused before any storage call. ClamAV remains a malware policy only; it does not
change the type decision, and the cloud path must not become more permissive.
"""

import io
import json
import zipfile

from mytutoros.platform.zip_bounds import MAX_CENTRAL_DIRECTORY_BYTES, entry_budget_ok

_MANIFEST = "manifest.json"
_MAX_ENTRIES = 1000
_MAX_MANIFEST_BYTES = 1_000_000
_MAX_COMPRESSION_RATIO = 200


def is_course_package(data):
    """True only for a ZIP carrying the product's ``coursepkg`` manifest.

    A real package starts with the ZIP local header and carries ``manifest.json`` with
    ``format=coursepkg``, ``version=1`` (an int, not ``True``) and
    ``course_path=course.json``; the manifest is the first entry written by the product's
    builder, but it is found by name. Only that manifest is read here (bounded), so a
    package with large assets is not expanded. Any bad ZIP, missing/duplicate key or
    foreign manifest is refused.
    """
    if not data.startswith(b"PK\x03\x04"):
        return False
    if not entry_budget_ok(
        data,
        max_entries=_MAX_ENTRIES,
        max_central_directory_bytes=MAX_CENTRAL_DIRECTORY_BYTES,
    ):
        return False
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            # Cheap bounds before reading anything out of the archive, mirrored from
            # portability.package.inspect_package: a bounded entry count and a manifest
            # entry that cannot expand past 1 MB or 200x its compressed size.
            entries = archive.infolist()
            if len(entries) > _MAX_ENTRIES:
                return False
            if sum(entry.filename == _MANIFEST for entry in entries) != 1:
                return False
            info = archive.getinfo(_MANIFEST)
            if info.file_size > _MAX_MANIFEST_BYTES:
                return False
            if info.file_size > max(
                _MAX_MANIFEST_BYTES, info.compress_size * _MAX_COMPRESSION_RATIO
            ):
                return False
            manifest = json.loads(archive.read(info))
    except Exception:
        return False
    if not isinstance(manifest, dict):
        return False
    files = manifest.get("files")
    return (
        manifest.get("format") == "coursepkg"
        and type(manifest.get("version")) is int
        and manifest["version"] == 1
        and manifest.get("course_path") == "course.json"
        and isinstance(files, dict)
        and "course.json" in files
    )
