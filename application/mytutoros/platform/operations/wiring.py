"""Default lifecycle adapters for the private, UUID-scoped SDK deployment."""

import os
from pathlib import Path

from mytutoros.platform.operations.workspace import DisposableCaches, WorkspaceLifecycle


def default_lifecycle_adapters(settings, *, workspace_adapter=None, cache_adapter=None):
    """Return (workspace, caches), preserving explicit injection.

    Missing root leaves account operations unavailable instead of guessing a
    user-data location. Redis must carry only IDs, as required by the contract.
    """
    root = getattr(settings, "agent_state_root", None) or os.environ.get(
        "PLATFORM_AGENT_STATE_ROOT"
    )
    if workspace_adapter is None and root:
        root = Path(root).resolve()
        ledger_path = Path(settings.deletion_ledger_path).resolve()
        if ledger_path.is_relative_to(root):
            raise RuntimeError("Deletion ledger must be outside SDK workspace")
        workspace_adapter = WorkspaceLifecycle(root)
    if cache_adapter is None:
        cache_adapter = DisposableCaches()
    return workspace_adapter, cache_adapter
