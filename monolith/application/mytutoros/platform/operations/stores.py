import json
import os
from pathlib import Path
import shutil
import subprocess

from sqlalchemy.engine import make_url


class PostgresSnapshot:
    def __init__(self, url, *, schema="public", command_prefix=()):
        self.url, self.schema, self.command_prefix = make_url(url), schema, list(command_prefix)
        if not schema.replace("_", "").isalnum():
            raise ValueError("Invalid schema")

    def _run(self, tool, args, *, stdin=None):
        environment = os.environ.copy()
        environment["PGPASSWORD"] = self.url.password or ""
        command = (
            self.command_prefix
            + [
                tool,
                "-h",
                self.url.host or "localhost",
                "-p",
                str(self.url.port or 5432),
                "-U",
                self.url.username,
                "-d",
                self.url.database,
            ]
            + args
        )
        # Never include credentials or database content in exception messages.
        result = subprocess.run(
            command, input=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=environment
        )
        if result.returncode:
            raise RuntimeError("PostgreSQL snapshot command failed")
        return result.stdout

    def snapshot(self, path):
        Path(path).write_bytes(
            self._run(
                "pg_dump", ["--format=custom", "--schema", self.schema, "--no-owner", "--no-acl"]
            )
        )

    def restore(self, path):
        self._run(
            "pg_restore",
            ["--clean", "--if-exists", "--exit-on-error", "--no-owner", "--no-acl"],
            stdin=Path(path).read_bytes(),
        )


class WorkspaceSnapshot:
    def __init__(self, root):
        self.root = Path(root).resolve()

    def snapshot(self, path):
        if any(file.is_symlink() for file in self.root.rglob("*")):
            raise RuntimeError("Unsafe workspace symlink")
        shutil.copytree(self.root, path)

    def restore(self, path):
        # Isolated empty target is mandatory; never overwrite arbitrary trees.
        if self.root.exists() and any(self.root.iterdir()):
            raise RuntimeError("Workspace restore target must be empty")
        shutil.copytree(path, self.root, dirs_exist_ok=True)


class S3Snapshot:
    def __init__(self, storage, *, prefix=""):
        self.storage, self.prefix = storage, prefix

    def _objects(self):
        paginator = self.storage.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.storage.bucket, Prefix=self.prefix):
            yield from page.get("Contents", [])

    def snapshot(self, path):
        path = Path(path)
        path.mkdir()
        manifest = []
        for index, item in enumerate(self._objects()):
            response = self.storage.client.get_object(Bucket=self.storage.bucket, Key=item["Key"])
            try:
                (path / str(index)).write_bytes(response["Body"].read())
            finally:
                response["Body"].close()
            manifest.append(
                {
                    "file": str(index),
                    "key": item["Key"],
                    "mime_type": response.get("ContentType", "application/octet-stream"),
                }
            )
        (path / "objects.json").write_text(json.dumps(manifest), encoding="utf-8")

    def restore(self, path):
        if any(self._objects()):
            raise RuntimeError("S3 restore target prefix must be empty")
        path = Path(path)
        for item in json.loads((path / "objects.json").read_text(encoding="utf-8")):
            if not item["key"].startswith(self.prefix) or not item["file"].isdigit():
                raise RuntimeError("Invalid S3 snapshot object")
            self.storage.put(item["key"], (path / item["file"]).read_bytes(), item["mime_type"])
