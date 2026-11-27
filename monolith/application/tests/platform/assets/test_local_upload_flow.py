"""The HTTP upload path with the local pair: quarantine, scan, approved.

Marked integration because sign-up, assets and jobs need PostgreSQL; the storage and
scanner themselves are covered offline in test_local_storage.py and test_local_scanner.py.

Both tests below are written and waiting for a free PostgreSQL slot. They must not be run
while the CTO gate train owns the PC (see the PR): the module's integration marker keeps
them out of the offline gate, and pg_factory skips them without PLATFORM_TEST_DATABASE_URL.
"""

from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.assets.scanner import LocalScanner
from mytutoros.platform.assets.storage import LocalStorage
from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.jobs.dispatcher import run_one
from mytutoros.platform.jobs.service import WorkerScope
from mytutoros.platform.ratelimit import RateDecision

pytestmark = pytest.mark.integration

ORIGIN = {"Origin": "http://localhost:3000"}
PASSWORD = "a valid long password"
PNG = b"\x89PNG\r\n\x1a\n" + b"local asset fixture"
COURSEPKG = (
    Path(__file__).resolve().parents[2] / "fixtures" / "coursepkg" / "teaching-basics.coursepkg"
).read_bytes()


class RecordingMail:
    def __init__(self):
        self.tokens = {}

    def send(self, address, purpose, token):
        self.tokens[(address, purpose)] = token


class AllowAll:
    """No Redis in this suite: every limit admits, and no failure lock is stored."""

    def hit(self, key, limit, window_seconds):
        return RateDecision(allowed=True)

    def lock_remaining(self, name):
        return 0

    def count_failure(self, name, window_seconds):
        return 0

    def start_lock(self, name, seconds):
        return None

    def clear(self, *names):
        return None


def _app(pg_factory, tmp_path):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("")
    staging = tmp_path / "staged-objects.jsonl"
    staging.write_text("")
    mail = RecordingMail()
    settings = PlatformSettings(
        profile="local",
        environment="test",
        frontend_origins=("http://localhost:3000",),
        insecure_loopback_cookies=True,
        signup_challenge="off",
        deletion_ledger_path=str(ledger),
        staged_objects_path=str(staging),
        asset_storage="local",
        asset_local_dir=str(tmp_path / "assets-home"),
        max_asset_bytes=1024 * 1024,
        s3_endpoint_url=None,
        clamav_host=None,
        clamav_port=None,
    )
    app = create_app(
        settings,
        session_factory=pg_factory,
        email_adapter=mail,
        rate_limiter=AllowAll(),
    )
    assert isinstance(app.state.storage, LocalStorage)
    assert isinstance(app.state.scanner, LocalScanner)
    return app, mail


def _account(client, mail, email):
    headers = dict(ORIGIN)
    headers["X-CSRF-Token"] = client.get("/api/v1/auth/session").json()["csrf_token"]
    signed_up = client.post(
        "/api/v1/auth/signup",
        json={"email": email, "password": PASSWORD, "display_name": "Local"},
        headers=headers,
    )
    assert signed_up.status_code == 201, signed_up.text
    headers["X-CSRF-Token"] = signed_up.json()["csrf_token"]
    signed_in = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": PASSWORD},
        headers=headers,
    )
    assert signed_in.status_code == 200, signed_in.text
    headers["X-CSRF-Token"] = signed_in.json()["csrf_token"]
    requested = client.post("/api/v1/auth/verification/request", headers=headers)
    assert requested.status_code == 202, requested.text
    confirmed = client.post(
        "/api/v1/auth/verification/confirm",
        json={"token": mail.tokens[(email, "verification")]},
        headers=headers,
    )
    assert confirmed.status_code == 200, confirmed.text
    return headers


def _upload_scan_download(client, pg_factory, app, headers, payload, content_type, filename):
    upload = client.post(
        "/api/v1/assets",
        content=payload,
        headers={**headers, "Content-Type": content_type, "X-Filename": filename},
    )
    assert upload.status_code == 201, upload.text
    asset_id = upload.json()["id"]
    assert upload.json()["status"] == "quarantined"
    # Quarantine is not readable, even by its owner, until a scan approves it.
    assert client.get(f"/api/v1/assets/{asset_id}/content").status_code == 404

    stored = [path for path in Path(app.state.storage.root).rglob(asset_id) if path.is_file()]
    assert len(stored) == 1
    assert stored[0].read_bytes() == payload

    queued = client.post(
        f"/api/v1/assets/{asset_id}/scan",
        headers={**headers, "Idempotency-Key": f"scan-{asset_id}"},
    )
    assert queued.status_code == 202, queued.text
    assert run_one(
        pg_factory,
        app.state.registry,
        WorkerScope("test", frozenset({"asset.scan"})),
        deletion_ledger=app.state.operations.ledger,
        storage=app.state.storage,
        scanner=app.state.scanner,
    )

    content = client.get(f"/api/v1/assets/{asset_id}/content")
    assert content.status_code == 200, content.text
    assert content.content == payload
    assert content.headers["content-type"] == content_type


def test_png_upload_scan_and_download_with_local_storage_and_scanner(pg_factory, tmp_path):
    app, mail = _app(pg_factory, tmp_path)
    with TestClient(app) as client:
        headers = _account(client, mail, "local-png@example.test")
        _upload_scan_download(client, pg_factory, app, headers, PNG, "image/png", "cover.png")


def test_course_package_upload_scan_and_download(pg_factory, tmp_path):
    # The desktop's only product upload path sends the package as application/zip.
    app, mail = _app(pg_factory, tmp_path)
    with TestClient(app) as client:
        headers = _account(client, mail, "local-package@example.test")
        _upload_scan_download(
            client,
            pg_factory,
            app,
            headers,
            COURSEPKG,
            "application/zip",
            "teaching-basics.coursepkg",
        )
