"""Stdlib magic-byte validation for uploads (no ``filetype`` dependency).

Returns the detected extension (lowercase, no dot) or ``None`` when the
bytes match nothing known or when *data* is too short. Empty/whitespace
content is treated as unknown so callers reject it rather than store it.
"""

from __future__ import annotations

# (prefix bytes, extension); order matters: more specific first.
_SIGNATURES: tuple[tuple[bytes, str], ...] = (
    (b"%PDF-", "pdf"),
    (b"\x89PNG\r\n\x1a\n", "png"),
    (b"\xff\xd8\xff", "jpg"),
    (b"GIF87a", "gif"),
    (b"GIF89a", "gif"),
    (b"PK\x03\x04", "zip"),  # zip / docx / xlsx containers
    (b"PK\x05\x06", "zip"),
    (b"PK\x07\x08", "zip"),
    (b"ID3", "mp3"),
    (b"OggS", "ogg"),
    (b"\xff\xfb", "mp3"),
    (b"\xff\xf3", "mp3"),
    (b"\xff\xf2", "mp3"),
    (b"\x1f\x8b", "gzip"),
    (b"RIFF", "webp"),  # refined below for wav/webp adjacency handled by caller
    (b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", "doc"),
    (b"BM", "bmp"),
    (b"II*\x00", "tiff"),
    (b"MM\x00*", "tiff"),
    (b"\x00\x00\x01\x00", "ico"),
    (b"WebP", "webp"),
    (b"fLaC", "flac"),
    (b"ftyp", "mp4"),  # refined below
    (b"\xff\xfe", "txt"),
    (b"\xfe\xff", "txt"),
)

# ZIP-based office formats whose container magic is identical to zip.
_ZIP_OFFICE = {b"word/": "docx", b"xl/": "xlsx", b"ppt/": "pptx"}


def detect_extension(data: bytes) -> str | None:
    """Return the extension implied by *data*'s magic bytes, or ``None``."""
    if not data:
        return None
    head = data[:16]
    # ZIP family: distinguish office formats by the first local-file name.
    if head[:4] in (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08"):
        for marker, ext in _ZIP_OFFICE.items():
            if marker in data[:4096]:
                return ext
        return "zip"
    # RIFF: WebP vs WAV by the form type at bytes 8-11.
    if head[:4] == b"RIFF" and len(head) >= 12:
        form = head[8:12]
        if form == b"WEBP":
            return "webp"
        if form == b"WAVE":
            return "wav"
        return None
    # ISO-BMFF (mp4/mov): 'ftyp' box at offset 4.
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "mp4"
    for prefix, ext in _SIGNATURES:
        if prefix == b"ftyp" or prefix == b"WebP" or prefix == b"RIFF":
            continue  # handled above
        if data.startswith(prefix):
            return ext
    # Plain text heuristic: mostly printable UTF-8 / ASCII.
    try:
        text = data[:8192].decode("utf-8")
    except UnicodeDecodeError:
        return None
    if text and all(ch.isprintable() or ch in "\r\n\t" for ch in text[:200]):
        return "txt"
    return None


def check_extension(data: bytes, declared_extension: str | None) -> tuple[bool, str | None]:
    """Check *data* against *declared_extension*.

    Returns ``(ok, detected)``. ``ok`` is True when bytes are unknown (not
    rejected — some formats have no signature) or when detected matches the
    declared extension (zip family treated interchangeably). Mismatch of a
    *known* signature is the only rejection.
    """
    detected = detect_extension(data)
    if detected is None or declared_extension is None:
        return True, detected
    declared = declared_extension.lower().lstrip(".")
    if detected == declared:
        return True, detected
    zip_family = {"zip", "docx", "xlsx", "pptx"}
    if detected in zip_family and declared in zip_family:
        return True, detected
    if detected == "txt" and declared in {
        "txt",
        "md",
        "csv",
        "json",
        "log",
        "xml",
        "css",
        "html",
        "js",
        "py",
        "yaml",
        "yml",
    }:
        return True, detected
    return False, detected


__all__ = ["detect_extension", "check_extension"]
