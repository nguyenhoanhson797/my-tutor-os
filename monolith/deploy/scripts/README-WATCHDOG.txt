MyTutorOS on-box watchdog
=========================

This file is installed as /opt/mtos/README-WATCHDOG.txt, beside watchdog.sh, the
script that tutor-watchdog.service runs. The runbook is
docs/operations/CLOUD_MVP_RUNBOOK.md, section 8.4.

What it checks, on every run
----------------------------

1. Disk. The volume that holds the compose stack and the volume that holds the
   backups. It alerts at or above WATCHDOG_DISK_WARN_PERCENT (default 80).
2. Services. Every service in WATCHDOG_SERVICES (default: caddy api worker
   postgres redis minio clamav) must be running, and healthy where it has a
   healthcheck. A container that is "starting" is logged, not alerted.
3. Backup age. The newest off-server backup set that holds a SHA256SUMS file must
   be no older than WATCHDOG_BACKUP_MAX_AGE_HOURS (default 26).

A healthy run logs an OK line for each check and sends no mail, exit 0.
On a problem it sends one mail through the PLATFORM_SMTP_* relay and exits 1.
The unit accepts exit 1 as a normal result, so an alert does not mark the unit
failed. The same set of problems is mailed once. A healthy run clears that state,
so the next fault is mailed again.

Backups with no off-server destination
--------------------------------------

A local path is never an off-server destination. The remote in use is
WATCHDOG_RCLONE_REMOTE, or BACKUP_RCLONE_REMOTE when WATCHDOG_RCLONE_REMOTE is
unset or empty. If that remote is empty, or starts with /, ./ or ../, the
watchdog raises the backup alert. It does not fall back to the other variable
once a value is set. The mail says that no off-server destination is configured.
It names the local copy under the backup directory, or says that no local copy
was found there. The journal line also gives the age of the local copy. The alert
text does not include that age, so the mail goes out when the set of problems
changes, not every 15 minutes.

Installing, and which timer runs
--------------------------------

install-watchdog.sh copies this file, watchdog.sh, common.sh and the two
tutor-watchdog units into /opt/mtos and /etc/systemd/system. It compares each copy
byte for byte, then runs systemctl daemon-reload. It enables, starts, restarts and
disables no timer. The deploy scripts (deploy.sh and up-market.sh) run it once the
stack is up. They call it as root, or with sudo -n when they are not root, and a
failure is only a warning: the stack stays up and the installer is run again by
hand.

Two timers can run these checks: tutor-watchdog.timer, and the hand-written
mtos-watchdog.timer if it is still installed. Both run every 15 minutes and share
one last-alert file under /var/lib/mtos-watchdog. Only one should stay enabled.
The owner disables mtos-watchdog.timer at cutover. Enabling tutor-watchdog.timer
and disabling mtos-watchdog.timer are not part of the installer. Check which
timers are running with:

    systemctl list-timers

Looking at a run
----------------

    journalctl -u tutor-watchdog.service --since today

WATCHDOG_DRY_RUN=1 builds the mail and prints it instead of sending it. The
thresholds and recipients are set in monolith/deploy/.env, or with a drop-in:
systemctl edit tutor-watchdog.service. The runbook lists every key.
