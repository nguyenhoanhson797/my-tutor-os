"""The owner secret store is unreachable from a partner exec cwd (#58).

Audit #58 follow-up. The file-level fix keeps a connected-KB credential out of
every workspace, but the trust boundary is the human: on a multi-user
deployment a partner turn is a different human from the process identity, so
the record must also be unreachable by path. The exec gate refuses the
no-isolation subprocess backend for a partner turn unless the deployment is
the explicit single-user AUTH-off local shape (see
``tests/agents/chat/test_exec_gate_k6.py``).

These arms use the real backends across a real process boundary:

* with bwrap/OS isolation available, a partner cwd cannot read the record by a
  relative or an absolute path;
* in the explicit single-user local shape the subprocess backend can read the
  owner's own record - deliberately, because there the agent already runs as
  the owner's OS account, and the test pins that documented behaviour rather
  than pretending it is contained.
"""

from __future__ import annotations

import os
from pathlib import Path
import shutil
import sys

import pytest

from mytutoros.services.rag.kb_credentials import store_credentials

SECRET = "owner-secret-in-the-private-store"


def _record_and_workspace(partners_root: Path) -> tuple[Path, Path]:
    block = store_credentials("kb", {"api_key": SECRET})
    from mytutoros.multi_user.paths import get_owner_secrets_dir

    record = get_owner_secrets_dir() / "private" / "knowledge-bases" / f"{block['ref']}.json"
    assert record.is_file()
    workspace = partners_root / "ada" / "workspace"
    workspace.mkdir(parents=True, exist_ok=True)
    return record, workspace


@pytest.mark.asyncio
async def test_the_single_user_local_subprocess_reads_the_owner_record_deliberately(
    partners_root,
) -> None:
    """Documented local shape: agent == owner OS account, so 0600 is not a wall.

    The K6 gate allows this backend for a partner turn only when authentication
    is off (explicit single-user mode); the point of this arm is to pin what
    that mode means for the filesystem, not to claim it is isolated.
    """
    from mytutoros.services.sandbox.backends import RestrictedSubprocessBackend
    from mytutoros.services.sandbox.spec import ExecRequest

    record, workspace = _record_and_workspace(partners_root)
    relative = os.path.relpath(record, workspace)
    backend = RestrictedSubprocessBackend(inherit_virtualenv=False)

    result = await backend.exec(
        ExecRequest(command=f'cat "{relative}"', workdir=str(workspace), env={})
    )

    assert result.exit_code == 0, result.stderr
    assert SECRET in result.stdout


@pytest.mark.skipif(
    not (sys.platform.startswith("linux") and shutil.which("bwrap")),
    reason="bwrap OS isolation is not available on this host",
)
@pytest.mark.asyncio
async def test_bwrap_partner_exec_cannot_read_the_owner_record(partners_root) -> None:
    from mytutoros.services.sandbox.backends import BwrapBackend
    from mytutoros.services.sandbox.spec import ExecRequest, Mount

    record, workspace = _record_and_workspace(partners_root)
    backend = BwrapBackend(inherit_virtualenv=False)
    healthy, detail = await backend.health()
    if not healthy:
        pytest.skip(f"bwrap cannot create a namespace here: {detail}")

    mount = Mount(host_path=str(workspace), sandbox_path=str(workspace), read_only=False)
    relative = os.path.relpath(record, workspace)
    for target in (relative, str(record)):
        request = ExecRequest.of_argv(
            ("cat", target),
            workdir=str(workspace),
            mounts=(mount,),
            env={},
        )
        result = await backend.exec(request)
        assert SECRET not in result.stdout
        assert result.exit_code != 0 or result.error
