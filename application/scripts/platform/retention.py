"""Retention audit. Report overdue snapshots/logs without unapproved deletion."""

import argparse

from mytutoros.platform.operations.retention import expired_logs, expired_snapshots


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--backup-root", required=True)
    parser.add_argument("--log-root", required=True)
    args = parser.parse_args()
    backups, logs = expired_snapshots(args.backup_root), expired_logs(args.log_root)
    # Paths can identify private artifacts, so report counts only.
    print({"expired_backups": len(backups), "expired_logs": len(logs), "mode": "audit_only"})
    if backups or logs:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
