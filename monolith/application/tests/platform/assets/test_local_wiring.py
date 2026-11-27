from pathlib import Path

import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.assets.scanner import LocalScanner
from mytutoros.platform.assets.storage import LocalStorage, S3Storage
from mytutoros.platform.config import ConfigError, PlatformSettings


class StubFactory:
    """A session factory stand-in: these tests never open a database connection."""

    def __init__(self):
        self.info = {}

    def configure(self, info=None):
        self.info = info or {}


def settings(tmp_path, **overrides):
    ledger = tmp_path / "deletion-ledger.jsonl"
    ledger.write_text("")
    values = dict(
        profile="local",
        environment="test",
        database_url="",
        frontend_origins=("http://localhost:3000",),
        insecure_loopback_cookies=True,
        signup_challenge="off",
        deletion_ledger_path=str(ledger),
        asset_storage="",
        asset_local_dir="",
        s3_endpoint_url=None,
        s3_access_key=None,
        s3_secret_key=None,
        smtp_host=None,
        clamav_host=None,
        clamav_port=None,
        agent_enabled=False,
        public_base_url="http://localhost:3000",
    )
    values.update(overrides)
    return PlatformSettings(**values)


def test_unset_selection_keeps_the_existing_absent_storage(tmp_path):
    app = create_app(settings(tmp_path), session_factory=StubFactory())

    assert app.state.storage is None
    assert app.state.scanner is None


def test_s3_selection_is_unchanged_when_local_is_unset(tmp_path):
    app = create_app(
        settings(
            tmp_path,
            s3_endpoint_url="http://127.0.0.1:9000",
            s3_access_key="access",
            s3_secret_key="secret",
        ),
        session_factory=StubFactory(),
    )

    assert isinstance(app.state.storage, S3Storage)
    assert app.state.scanner is None


def test_local_selection_builds_the_pair_and_reports_it(tmp_path):
    root = tmp_path / "assets-home" / "objects"
    app = create_app(
        settings(
            tmp_path,
            asset_storage="local",
            asset_local_dir=str(root),
            max_asset_bytes=4096,
        ),
        session_factory=StubFactory(),
    )

    assert isinstance(app.state.storage, LocalStorage)
    assert Path(app.state.storage.root) == root.resolve()
    assert isinstance(app.state.scanner, LocalScanner)
    assert app.state.scanner.max_bytes == 4096
    checks = {check.name: check for check in app.state.integration_report.checks}
    assert checks["object_storage"].enabled
    assert checks["object_storage"].kind == "local"
    assert checks["object_storage"].configured
    assert checks["scanner"].enabled
    assert checks["scanner"].kind == "local-signature"


def test_local_selection_without_a_directory_refuses_startup(tmp_path):
    with pytest.raises(ConfigError) as refused:
        create_app(
            settings(tmp_path, asset_storage="local", asset_local_dir=""),
            session_factory=StubFactory(),
        )
    assert "PLATFORM_ASSET_LOCAL_DIR" in str(refused.value)


def test_local_selection_with_an_unusable_directory_refuses_startup(tmp_path):
    blocker = tmp_path / "not-a-directory"
    blocker.write_text("")
    with pytest.raises(ConfigError) as refused:
        create_app(
            settings(tmp_path, asset_storage="local", asset_local_dir=str(blocker)),
            session_factory=StubFactory(),
        )
    assert "PLATFORM_ASSET_LOCAL_DIR" in str(refused.value)


def test_unknown_storage_mode_refuses_startup(tmp_path):
    with pytest.raises(ConfigError) as refused:
        create_app(
            settings(tmp_path, asset_storage="remote"),
            session_factory=StubFactory(),
        )
    assert "PLATFORM_ASSET_STORAGE" in str(refused.value)


@pytest.mark.parametrize("value", ["-1", "not-a-number", "1.5", str(1024**4 + 1)])
def test_invalid_user_asset_quota_fails_closed_and_names_the_variable(monkeypatch, value):
    monkeypatch.setenv("PLATFORM_MAX_USER_ASSET_BYTES", value)
    with pytest.raises(ConfigError) as refused:
        PlatformSettings()
    assert "PLATFORM_MAX_USER_ASSET_BYTES" in str(refused.value)


@pytest.mark.parametrize(("value", "expected"), [("0", 0), ("1048576", 1048576)])
def test_user_asset_quota_accepts_zero_and_positive_values(monkeypatch, value, expected):
    monkeypatch.setenv("PLATFORM_MAX_USER_ASSET_BYTES", value)
    assert PlatformSettings().max_user_asset_bytes == expected


def test_user_asset_quota_defaults_when_unset(monkeypatch):
    monkeypatch.delenv("PLATFORM_MAX_USER_ASSET_BYTES", raising=False)
    assert PlatformSettings().max_user_asset_bytes == 200 * 1024 * 1024


def test_injected_adapters_win_and_no_local_directory_is_created(tmp_path):
    storage = object()
    scanner = object()
    root = tmp_path / "must-not-be-created"
    app = create_app(
        settings(tmp_path, asset_storage="local", asset_local_dir=str(root)),
        session_factory=StubFactory(),
        storage=storage,
        scanner=scanner,
    )

    assert app.state.storage is storage
    assert app.state.scanner is scanner
    assert not root.exists()
