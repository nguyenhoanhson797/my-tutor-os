"""Path isolation for knowledge-manager tests.

Connected-KB registration stores credentials in the owner-private secrets tree
(``data/system/user-secrets``). Redirect the multi-user roots per test so a
manager built on ``tmp_path`` never writes into the developer's real tree - the
autouse guard in ``tests/conftest.py`` fails the test if it does.
"""

from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _isolate_owner_secrets(tmp_path, monkeypatch):
    from mytutoros.multi_user import paths

    monkeypatch.setattr(paths, "SYSTEM_ROOT", tmp_path / "data" / "system")
    yield
