import io
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4
import zipfile

from fastapi import APIRouter
import pytest

from mytutoros.platform.assets.models import Asset
from mytutoros.platform.assets.service import (
    get_asset,
    resolve_asset,
    upload_asset,
    validate_upload,
)
from mytutoros.platform.context import ResolvedResource, ResourceRef
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.identity.service import create_session, resolve_actor, signup

COURSEPKG = (
    Path(__file__).resolve().parents[2] / "fixtures" / "coursepkg" / "teaching-basics.coursepkg"
).read_bytes()


def test_mime_mismatch_and_script_upload_rejected():
    with pytest.raises(PlatformError):
        validate_upload(b"<script>alert(1)</script>", "image/png", 1000)
    with pytest.raises(PlatformError):
        validate_upload(b"<svg></svg>", "image/svg+xml", 1000)


def test_generic_zip_is_refused_before_storage_in_every_deployment():
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        archive.writestr("notes.txt", b"an ordinary archive")
    payload = output.getvalue()

    class Storage:
        def __init__(self):
            self.puts = []

        def put(self, key, data, mime_type):
            self.puts.append((key, data, mime_type))

    storage = Storage()
    actor = SimpleNamespace(permissions={"asset.write"}, tenant_id=uuid4(), user_id=uuid4())
    with pytest.raises(PlatformError) as refused:
        upload_asset(
            SimpleNamespace(info={}),
            actor,
            "notes.zip",
            "application/zip",
            payload,
            storage,
            1024 * 1024,
        )
    assert refused.value.code == "validation_error"
    assert refused.value.message == "Asset MIME mismatch"
    assert storage.puts == []


def test_validate_upload_accepts_a_real_course_package():
    validate_upload(COURSEPKG, "application/zip", 1024 * 1024)


@pytest.mark.integration
def test_shared_course_does_not_expose_draft_asset(pg_session):
    session = pg_session
    owner, source = signup(session, "assetowner@example.test", "a valid long password", "Owner")
    user, target = signup(session, "assetreader@example.test", "a valid long password", "Reader")
    auth, token = create_session(session, user, target)
    actor = resolve_actor(session, token)
    course = ResourceRef("course", uuid4(), source.id, owner.id)
    asset = Asset(
        tenant_id=source.id,
        owner_id=owner.id,
        object_key="test/private",
        filename="private.txt",
        mime_type="text/plain",
        size_bytes=7,
        sha256="a" * 64,
        status="approved",
        parent_kind="course",
        parent_id=course.id,
    )
    session.add(asset)
    session.flush()
    session.info["platform_registry"].register_domain(
        "fixture",
        APIRouter(),
        {
            "asset": resolve_asset,
            "course": lambda s, a, i: ResolvedResource(
                course, frozenset(), frozenset({"course.read"})
            ),
        },
        {},
    )
    with pytest.raises(PlatformError):
        get_asset(session, actor, asset.id)


@pytest.mark.integration
def test_scan_job_is_unavailable_without_scanner_then_approves_trusted_fixture(
    pg_factory, tmp_path
):
    import io

    from fastapi.testclient import TestClient

    from mytutoros.platform.app import create_app
    from mytutoros.platform.config import PlatformSettings
    from mytutoros.platform.jobs.dispatcher import run_one
    from mytutoros.platform.jobs.service import WorkerScope

    class Storage:
        def __init__(self):
            self.data = {}

        def put(self, key, data, mime):
            self.data[key] = data

        def read(self, key):
            return io.BytesIO(self.data[key])

    class Scanner:
        def scan(self, stream, mime, size):
            return stream.read() == b"known clean fixture"

    class RecordingMail:
        def __init__(self):
            self.tokens = {}

        def send(self, address, purpose, token):
            self.tokens[(address, purpose)] = token

    mail = RecordingMail()
    ledger = tmp_path / "ledger"
    ledger.write_text("")
    staging = tmp_path / "staging"
    staging.write_text("")
    storage = Storage()
    app = create_app(
        PlatformSettings(
            insecure_loopback_cookies=True,
            deletion_ledger_path=str(ledger),
            staged_objects_path=str(staging),
            clamav_host=None,
            clamav_port=None,
        ),
        session_factory=pg_factory,
        storage=storage,
        email_adapter=mail,
    )
    with TestClient(app) as client:
        handshake = client.get("/api/v1/auth/session").json()
        headers = {"Origin": "http://localhost:3000", "X-CSRF-Token": handshake["csrf_token"]}
        signed = client.post(
            "/api/v1/auth/signup",
            json={
                "email": "scan@example.test",
                "password": "a valid long password",
                "display_name": "Scanner",
                "age_confirmed": True,
            },
            headers=headers,
        ).json()
        signed_in = client.post(
            "/api/v1/auth/login",
            json={"email": "scan@example.test", "password": "a valid long password"},
            headers={**headers, "X-CSRF-Token": signed["csrf_token"]},
        )
        assert signed_in.status_code == 200, signed_in.text
        headers["X-CSRF-Token"] = signed_in.json()["csrf_token"]
        assert client.post("/api/v1/auth/verification/request", headers=headers).status_code == 202
        token = mail.tokens[("scan@example.test", "verification")]
        confirmed = client.post(
            "/api/v1/auth/verification/confirm", json={"token": token}, headers=headers
        )
        assert confirmed.status_code == 200, confirmed.text
        headers["Content-Type"] = "text/plain"
        upload = client.post("/api/v1/assets", content=b"known clean fixture", headers=headers)
        assert upload.status_code == 201
        asset_id = upload.json()["id"]
        assert client.get(f"/api/v1/assets/{asset_id}/content").status_code == 404
        headers["Idempotency-Key"] = "scan-one"
        assert client.post(f"/api/v1/assets/{asset_id}/scan", headers=headers).status_code == 503
        app.state.scanner = Scanner()
        scan = client.post(f"/api/v1/assets/{asset_id}/scan", headers=headers)
        assert scan.status_code == 202, scan.text
        assert run_one(
            pg_factory,
            app.state.registry,
            WorkerScope("test", frozenset({"asset.scan"})),
            deletion_ledger=app.state.operations.ledger,
            storage=storage,
            scanner=app.state.scanner,
        )
        content = client.get(f"/api/v1/assets/{asset_id}/content")
        assert content.status_code == 200
        assert content.content == b"known clean fixture"
