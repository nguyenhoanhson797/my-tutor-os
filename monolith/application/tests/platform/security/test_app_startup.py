import pytest

from mytutoros.platform.app import create_app
from mytutoros.platform.config import PlatformSettings


@pytest.mark.integration
def test_app_refuses_deletion_ledger_inside_sdk_root(pg_factory, tmp_path):
    sdk = tmp_path / "sdk"
    sdk.mkdir()
    ledger = sdk / "ledger"
    ledger.write_text("")
    with pytest.raises(RuntimeError, match="outside SDK workspace"):
        create_app(
            PlatformSettings(deletion_ledger_path=str(ledger), agent_state_root=str(sdk)),
            session_factory=pg_factory,
        )
