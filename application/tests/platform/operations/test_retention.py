from datetime import datetime, timedelta, timezone
import json
import os

from mytutoros.platform.operations.retention import expired_logs, expired_snapshots


def test_thirty_day_retention_audit_preserves_untracked_files(tmp_path):
    now = datetime.now(timezone.utc)
    backup = tmp_path / "generated"
    backup.mkdir()
    (backup / "manifest.json").write_text(
        json.dumps(
            {
                "version": 1,
                "created_at": (now - timedelta(days=31)).isoformat(),
                "expires_at": (now - timedelta(days=1)).isoformat(),
            }
        )
    )
    untracked = tmp_path / "user-content.txt"
    untracked.write_text("user fixture")
    log = tmp_path / "platform-synthetic.jsonl"
    log.touch()
    stamp = (now - timedelta(days=31)).timestamp()
    os.utime(log, (stamp, stamp))
    assert expired_snapshots(tmp_path, now=now) == [backup]
    assert expired_logs(tmp_path, now=now) == [log]
    assert untracked.exists() and backup.exists() and log.exists()
