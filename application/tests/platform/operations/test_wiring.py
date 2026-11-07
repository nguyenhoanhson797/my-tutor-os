import pytest

from mytutoros.platform.config import PlatformSettings
from mytutoros.platform.operations.wiring import default_lifecycle_adapters
from mytutoros.platform.operations.workspace import DisposableCaches


def test_default_lifecycle_wiring_uses_only_explicit_root(tmp_path, monkeypatch):
    monkeypatch.delenv("PLATFORM_AGENT_STATE_ROOT", raising=False)
    settings = PlatformSettings(deletion_ledger_path=str(tmp_path / "ledger"))
    workspace, caches = default_lifecycle_adapters(settings)
    assert workspace is None and isinstance(caches, DisposableCaches)
    monkeypatch.setenv("PLATFORM_AGENT_STATE_ROOT", str(tmp_path / "sdk"))
    workspace, caches = default_lifecycle_adapters(settings)
    assert workspace.root == (tmp_path / "sdk").resolve()
    settings.deletion_ledger_path = str(tmp_path / "sdk" / "ledger")
    with pytest.raises(RuntimeError):
        default_lifecycle_adapters(settings)
