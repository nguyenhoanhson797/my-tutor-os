import os
from pathlib import Path
import stat
import subprocess
import sys

import pytest

from mytutoros.platform.assets.storage import LocalStorage
from mytutoros.platform.errors import PlatformError


def test_local_storage_imports_and_runs_without_the_s3_client():
    """The desktop ships no boto3. A local store must not need the S3 client at all."""
    script = "\n".join(
        [
            "import sys",
            "sys.modules['boto3'] = None",
            "from mytutoros.platform.assets.storage import LocalStorage",
            "import tempfile",
            "store = LocalStorage(tempfile.mkdtemp())",
            "store.put('quarantine/tenant/asset', b'payload', 'text/plain')",
            "stream = store.read('quarantine/tenant/asset')",
            "assert stream.read() == b'payload'",
            "stream.close()",
        ]
    )
    result = subprocess.run([sys.executable, "-c", script], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


def storage_for(tmp_path):
    return LocalStorage(tmp_path / "objects")


def test_put_read_delete_round_trip(tmp_path):
    storage = storage_for(tmp_path)
    storage.put("quarantine/tenant/asset", b"first payload", "text/plain")

    stream = storage.read("quarantine/tenant/asset")
    try:
        assert stream.read(5) == b"first"
        assert stream.read() == b" payload"
    finally:
        stream.close()

    storage.delete("quarantine/tenant/asset")
    with pytest.raises(PlatformError):
        storage.read("quarantine/tenant/asset")


def test_overwrite_replaces_content_without_a_second_file(tmp_path):
    storage = storage_for(tmp_path)
    storage.put("quarantine/tenant/asset", b"old", "text/plain")
    storage.put("quarantine/tenant/asset", b"new", "text/plain")

    stream = storage.read("quarantine/tenant/asset")
    try:
        assert stream.read() == b"new"
    finally:
        stream.close()
    directory = Path(storage.root) / "quarantine" / "tenant"
    assert [entry.name for entry in directory.iterdir()] == ["asset"]


def test_missing_read_and_delete_behave_like_an_absent_object(tmp_path):
    storage = storage_for(tmp_path)
    with pytest.raises(PlatformError) as missing:
        storage.read("quarantine/tenant/missing")
    assert missing.value.code == "not_found"
    assert missing.value.status_code == 404
    # S3 delete of a missing key is a no-op, so a retried cleanup must not fail.
    storage.delete("quarantine/tenant/missing")


@pytest.mark.parametrize(
    "key",
    [
        "",
        "/etc/passwd",
        "../x",
        "a/../../x",
        "quarantine/../../x",
        "quarantine/./asset",
        "quarantine//asset",
        "quarantine/..",
        "quarantine/asset\x00name",
        "C:/windows/asset",
        r"C:\windows\asset",
        r"\\server\share\asset",
        "quarantine/a b",
        "quarantine/.hidden",
        "quarantine/asset.",
        "quarantine/CON",
        "quarantine/NUL.txt",
    ],
)
def test_unsafe_keys_are_refused_before_any_filesystem_work(tmp_path, key):
    storage = storage_for(tmp_path)
    with pytest.raises(PlatformError) as refused:
        storage._resolve(key)
    assert refused.value.code == "not_found"
    assert refused.value.status_code == 404


@pytest.mark.parametrize(
    "key",
    [
        "quarantine/asset:stream",
        "quarantine/COM1.txt",
        "quarantine/asset ",
        "quarantine/asset.",
    ],
)
def test_windows_hostile_names_are_refused(tmp_path, key):
    storage = storage_for(tmp_path)
    with pytest.raises(PlatformError) as refused:
        storage._resolve(key)
    assert refused.value.code == "not_found"


def test_traversal_put_writes_nothing_outside_the_root(tmp_path):
    storage = storage_for(tmp_path)
    for key in ("../escape", "a/../../escape", "quarantine/../../escape"):
        with pytest.raises(PlatformError):
            storage.put(key, b"payload", "text/plain")
    assert sorted(entry.name for entry in tmp_path.iterdir()) == ["objects"]
    assert list((tmp_path / "objects").rglob("*")) == []


def test_symlinked_parent_out_of_the_root_is_refused(tmp_path):
    storage = storage_for(tmp_path)
    outside = tmp_path / "outside"
    outside.mkdir()
    link = Path(storage.root) / "link"
    try:
        link.symlink_to(outside, target_is_directory=True)
    except (NotImplementedError, OSError):
        pytest.skip("this platform does not permit creating symlinks")

    with pytest.raises(PlatformError):
        storage.put("link/asset", b"payload", "text/plain")
    assert list(outside.iterdir()) == []


def test_symlinked_object_out_of_the_root_is_refused(tmp_path):
    storage = storage_for(tmp_path)
    outside = tmp_path / "secret.txt"
    outside.write_bytes(b"not for the asset store")
    link = Path(storage.root) / "leak"
    try:
        link.symlink_to(outside)
    except (NotImplementedError, OSError):
        pytest.skip("this platform does not permit creating symlinks")

    with pytest.raises(PlatformError):
        storage.read("leak")


def test_successful_atomic_write_leaves_only_the_object(tmp_path):
    storage = storage_for(tmp_path)
    storage.put("quarantine/tenant/asset", b"payload", "text/plain")
    directory = Path(storage.root) / "quarantine" / "tenant"
    assert [entry.name for entry in directory.iterdir()] == ["asset"]


def test_failed_replace_removes_the_temporary_file(tmp_path, monkeypatch):
    storage = storage_for(tmp_path)

    def fail(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr("mytutoros.platform.assets.storage.os.replace", fail)
    with pytest.raises(OSError):
        storage.put("quarantine/tenant/asset", b"payload", "text/plain")

    directory = Path(storage.root) / "quarantine" / "tenant"
    assert list(directory.iterdir()) == []


@pytest.mark.skipif(os.name != "posix", reason="directory fsync is a POSIX durability step")
def test_put_fsyncs_the_file_and_its_directory(tmp_path, monkeypatch):
    storage = storage_for(tmp_path)
    synced = []
    real_fsync = os.fsync

    def record(descriptor):
        synced.append(stat.S_ISDIR(os.fstat(descriptor).st_mode))
        return real_fsync(descriptor)

    monkeypatch.setattr("mytutoros.platform.assets.storage.os.fsync", record)
    storage.put("quarantine/tenant/asset", b"payload", "text/plain")
    assert synced == [False, True]


def test_a_directory_fsync_error_is_ignored(monkeypatch):
    monkeypatch.setattr("mytutoros.platform.assets.storage.os.open", lambda *args: 1)
    monkeypatch.setattr("mytutoros.platform.assets.storage.os.close", lambda descriptor: None)

    def fail(descriptor):
        raise OSError("directory fsync is not supported")

    monkeypatch.setattr("mytutoros.platform.assets.storage.os.fsync", fail)
    # Some FUSE/network mounts reject directory fsync; the object is already stored.
    LocalStorage._fsync_directory("ignored")


@pytest.mark.skipif(os.name != "posix", reason="POSIX mode bits are not meaningful on Windows")
def test_object_is_0600_and_created_directories_are_0700(tmp_path):
    storage = storage_for(tmp_path)
    storage.put("quarantine/tenant/asset", b"payload", "text/plain")

    target = Path(storage.root) / "quarantine" / "tenant" / "asset"
    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    for directory in (target.parent.parent, target.parent, Path(storage.root)):
        assert stat.S_IMODE(directory.stat().st_mode) == 0o700
