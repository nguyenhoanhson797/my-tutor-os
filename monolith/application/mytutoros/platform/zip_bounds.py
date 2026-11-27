"""Cheap bounds for ZIP containers, checked before ``zipfile`` parses them.

``ZipFile`` reads the whole central directory on construction, so a limit enforced after
``infolist()`` cannot stop that work. Reading the end-of-central-directory record first
bounds both the entry count and the bytes the parser can be asked to read.
"""

MAX_CENTRAL_DIRECTORY_BYTES = 1_000_000


def entry_budget_ok(data, *, max_entries, max_central_directory_bytes=MAX_CENTRAL_DIRECTORY_BYTES):
    """True when the EOCD declares a small enough entry count and central directory.

    A legitimate course package has no ZIP comment, so an EOCD that is not at the end is
    refused; a lying EOCD therefore cannot buy back the parse cost. ZIP64 sentinel values
    (0xFFFF entries or 0xFFFFFFFF central-directory size) also fail these bounds.
    """
    if len(data) < 22:
        return False
    eocd = data.rfind(b"PK\x05\x06", max(0, len(data) - 65557))
    if eocd < 0 or eocd + 22 > len(data):
        return False
    comment_length = int.from_bytes(data[eocd + 20 : eocd + 22], "little")
    if eocd + 22 + comment_length != len(data):
        return False
    total_entries = int.from_bytes(data[eocd + 10 : eocd + 12], "little")
    central_directory_size = int.from_bytes(data[eocd + 12 : eocd + 16], "little")
    return total_entries <= max_entries and central_directory_size <= max_central_directory_bytes
