import errno
import os
import re
import tempfile

from mytutoros.platform.config import ConfigError
from mytutoros.platform.errors import PlatformError

# A key is a slash-separated list of portable file-name segments. The upload and package
# services build keys from prefixes and UUIDs, so nothing legitimate needs "..", a leading
# slash, a drive letter, a backslash (UNC or Windows separator), a colon (drive or stream),
# a NUL, or a dot-only segment.
_SEGMENT = re.compile(r"[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\Z")
_WINDOWS_RESERVED = {
    "con",
    "prn",
    "aux",
    "nul",
    *(f"com{number}" for number in range(1, 10)),
    *(f"lpt{number}" for number in range(1, 10)),
}


class S3Storage:
    def __init__(self, settings):
        # Imported here, not at module scope: the desktop runs the local store and ships no
        # S3 client, and importing the module must not require one.
        import boto3

        self.bucket = settings.s3_bucket
        self.client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            aws_access_key_id=settings.s3_access_key,
            aws_secret_access_key=settings.s3_secret_key,
            region_name=settings.s3_region,
        )

    def put(self, key, data, mime_type):
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=mime_type)

    def read(self, key):
        return self.client.get_object(Bucket=self.bucket, Key=key)["Body"]

    def delete(self, key):
        self.client.delete_object(Bucket=self.bucket, Key=key)


class LocalStorage:
    """One directory as the object store, with the S3Storage interface.

    ``read`` returns a binary file object with ``read(size)`` and ``close()``, like the
    streaming body boto3 returns. A missing object and a refused key both raise
    ``PlatformError("not_found")``: the routes already turn that into a JSON 404 instead of
    a raw ``OSError``/500.

    Keys are never trusted: a key is refused before any directory is created when it is
    absolute, has a drive or UNC prefix, contains a backslash or NUL, has an empty, ``.``
    or ``..`` segment, or contains anything outside the portable file-name alphabet. The
    resolved path must stay inside the root after ``realpath``, so an existing symlinked
    parent or object that points out of the root is refused too.

    Containment is stronger on POSIX than on Windows: ``O_NOFOLLOW`` is absent there and
    ``os.replace``/``mkdir`` follow reparse points, so a local process with write access to
    the asset directory could redirect a read or write between ``resolve`` and ``open``. On
    the desktop that process is the same user, so this is accepted; opening the final
    component with ``FILE_FLAG_OPEN_REPARSE_POINT`` would be the parity fix if ever needed.

    This class is not tenant-aware: isolation comes from the key built as
    ``quarantine/{tenant_id}/{asset_id}`` plus ``resolve_asset`` authorization, so no route
    may ever pass a client-supplied key to these methods.
    """

    def __init__(self, root):
        if not str(root or "").strip():
            raise ConfigError(
                "PLATFORM_ASSET_LOCAL_DIR is required when PLATFORM_ASSET_STORAGE=local"
            )
        path = os.path.abspath(os.path.expanduser(os.fspath(root)))
        try:
            os.makedirs(path, mode=0o700, exist_ok=True)
            if not os.path.isdir(path):
                raise NotADirectoryError(path)
            # Only the configured root is chmodded: missing ancestors created on the way
            # keep the umask's modes rather than having a directory above the root changed.
            if os.name == "posix":
                os.chmod(path, 0o700)
        except OSError as exc:
            raise ConfigError("PLATFORM_ASSET_LOCAL_DIR must name a writable directory") from exc
        self.root = os.path.realpath(path)
        if not os.access(self.root, os.W_OK):
            raise ConfigError("PLATFORM_ASSET_LOCAL_DIR must name a writable directory")

    def put(self, key, data, mime_type):
        model = self._resolve(key)
        parent = os.path.dirname(model)
        self._ensure_parent(parent)
        # Re-resolve after creating the parents: the check above must cover the path the
        # temp file and the final replace actually use.
        target = self._resolve(key)
        descriptor, temporary = tempfile.mkstemp(prefix=".tmp-", dir=parent)
        try:
            with os.fdopen(descriptor, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            if os.name == "posix":
                os.chmod(temporary, 0o600)
            os.replace(temporary, target)
            if os.name == "posix":
                self._fsync_directory(parent)
        except BaseException:
            try:
                os.unlink(temporary)
            except FileNotFoundError:
                pass
            raise

    def read(self, key):
        path = self._resolve(key)
        flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
        try:
            descriptor = os.open(path, flags)
        except OSError as exc:
            if exc.errno in {errno.ENOENT, errno.ENOTDIR, errno.EISDIR, errno.ELOOP}:
                raise PlatformError("not_found") from None
            raise PlatformError("service_unavailable", "Object store unavailable") from exc
        return os.fdopen(descriptor, "rb")

    def delete(self, key):
        path = self._resolve(key)
        try:
            os.unlink(path)
        except FileNotFoundError:
            return
        except OSError as exc:
            if exc.errno in {errno.ENOENT, errno.ENOTDIR}:
                return
            if exc.errno == errno.EISDIR:
                raise PlatformError("not_found") from None
            raise PlatformError("service_unavailable", "Object store unavailable") from exc

    def _resolve(self, key):
        if not isinstance(key, str) or not key:
            raise PlatformError("not_found")
        if "\x00" in key or "\\" in key or key.startswith("/"):
            raise PlatformError("not_found")
        segments = key.split("/")
        if any(not _SEGMENT.fullmatch(segment) for segment in segments):
            raise PlatformError("not_found")
        if any(segment.split(".", 1)[0].lower() in _WINDOWS_RESERVED for segment in segments):
            raise PlatformError("not_found")
        target = os.path.realpath(os.path.join(self.root, *segments))
        root = os.path.normcase(self.root)
        candidate = os.path.normcase(target)
        try:
            inside = os.path.commonpath((root, candidate)) == root
        except ValueError:
            inside = False
        if not inside:
            raise PlatformError("not_found")
        return target

    @staticmethod
    def _fsync_directory(directory):
        # Directory fsync is a durability nicety; some FUSE/network mounts reject it with
        # EINVAL and that must not turn an already stored object into a failed request.
        try:
            descriptor = os.open(directory, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)
        except OSError:
            pass

    def _ensure_parent(self, parent):
        # Creation starts at the configured root, so this never creates or chmods an
        # ancestor above it.
        relative = os.path.relpath(parent, self.root)
        if relative == ".":
            return
        current = self.root
        for segment in relative.split(os.sep):
            if segment in {"", ".", ".."}:
                raise PlatformError("not_found")
            current = os.path.join(current, segment)
            try:
                os.mkdir(current, mode=0o700)
            except FileExistsError:
                if not os.path.isdir(current):
                    raise PlatformError("not_found") from None
            else:
                if os.name == "posix":
                    os.chmod(current, 0o700)
