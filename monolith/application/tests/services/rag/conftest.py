"""Local conftest for RAG integration tests.

The ``--pipeline`` option must be registered from a conftest (or a real
plugin), not from a test module — otherwise pytest raises
``ValueError: pytest_addoption is only supported from a plugin or conftest``.
"""

from __future__ import annotations

import pytest


def pytest_addoption(parser):
    """Register the ``--pipeline`` CLI option used by the integration tests."""
    parser.addoption(
        "--pipeline",
        action="store",
        default="llamaindex",
        help="Pipeline to test (e.g. llamaindex, all)",
    )


@pytest.fixture(autouse=True)
def _isolate_owner_secrets(tmp_path, monkeypatch):
    """Connected-KB registration writes into the owner-private secrets tree."""
    from mytutoros.multi_user import paths

    monkeypatch.setattr(paths, "SYSTEM_ROOT", tmp_path / "data" / "system")
    yield
