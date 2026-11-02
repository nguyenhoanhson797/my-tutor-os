#!/usr/bin/env bash
# Nightly backup of My Tutor OS: PostgreSQL, MinIO data, and DeepTutor state.
#
# Each part is streamed through age (public-key encryption) to a local backup
# directory, checksummed, copied off the server with rclone, verified against
# the remote, and then pruned past BACKUP_RETENTION_DAYS (default 30).
#
# Not backed up on purpose:
#   - The deletion ledger and the staged-object registry. They are an
#     append-only authority outside the rollback boundary. Restoring a backup
#     must never reverse a deletion. Their own retention is an owner decision.
#   - TLS certificates (caddy_data). They are reissued automatically.
#
# Writers (api and worker) are stopped for the dump so the parts are consistent.
# Expected downtime: a few minutes. The web app and Caddy keep running.
#
# Required in deploy/.env: BACKUP_AGE_RECIPIENT, BACKUP_RCLONE_REMOTE.
# Optional: BACKUP_LOCAL_DIR (default /var/backups/my-tutor-os),
#           BACKUP_RETENTION_DAYS (default 30).
#
# Usage: deploy/scripts/backup.sh

set -euo pipefail
# shellcheck source=deploy/scripts/common.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

require_cmd docker
require_cmd age
require_cmd rclone
require_cmd sha256sum

load_env
[ -n "${BACKUP_AGE_RECIPIENT:-}" ] || fail "BACKUP_AGE_RECIPIENT is not set"
[ -n "${BACKUP_RCLONE_REMOTE:-}" ] || fail "BACKUP_RCLONE_REMOTE is not set"
if [[ "$BACKUP_AGE_RECIPIENT" == *REPLACE_WITH_* ]] || [[ "$BACKUP_RCLONE_REMOTE" == *REPLACE_WITH_* ]]; then
	fail "backup settings still hold placeholders"
fi

LOCAL_DIR="${BACKUP_LOCAL_DIR:-/var/backups/my-tutor-os}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
[[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || fail "BACKUP_RETENTION_DAYS must be a whole number"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="$LOCAL_DIR/$STAMP"
APP_IMAGE="$PROJECT_NAME/app:${APP_TAG:-local}"
mkdir -p "$OUT_DIR"
chmod 700 "$LOCAL_DIR" "$OUT_DIR"

resume_writers() {
	dc start api worker >/dev/null 2>&1 || log "WARNING: could not restart api and worker; check services"
}
trap resume_writers EXIT

log "Stop writers (api, worker) for a consistent snapshot"
dc stop api worker >/dev/null

log "Dump PostgreSQL (pg_dump custom format)"
dc exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
	| age -r "$BACKUP_AGE_RECIPIENT" -o "$OUT_DIR/postgres.dump.age"

log "Archive MinIO data volume"
docker run --rm --user 0:0 --entrypoint tar --volume "$(prod_volume minio_data):/src:ro" "$APP_IMAGE" -C /src -cf - . \
	| age -r "$BACKUP_AGE_RECIPIENT" -o "$OUT_DIR/minio-data.tar.age"

log "Archive DeepTutor state volume"
docker run --rm --user 0:0 --entrypoint tar --volume "$(prod_volume deeptutor_state):/src:ro" "$APP_IMAGE" -C /src -cf - . \
	| age -r "$BACKUP_AGE_RECIPIENT" -o "$OUT_DIR/deeptutor-state.tar.age"

log "Resume writers"
dc start api worker >/dev/null
trap - EXIT

cat >"$OUT_DIR/meta.txt" <<EOF
created_utc=$STAMP
app_tag=${APP_TAG:-local}
retention_days=$RETENTION_DAYS
included=postgresql,minio-data,deeptutor-state
excluded=deletion-ledger,staged-object-registry,caddy-tls
EOF

(cd "$OUT_DIR" && sha256sum ./*.age meta.txt >SHA256SUMS)

log "Copy to off-server destination"
rclone copy "$OUT_DIR" "$BACKUP_RCLONE_REMOTE/$STAMP" --checksum
rclone check "$OUT_DIR" "$BACKUP_RCLONE_REMOTE/$STAMP" --one-way --checksum
log "Remote copy verified"

log "Prune backups older than $RETENTION_DAYS days"
find "$LOCAL_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$RETENTION_DAYS" -print -exec rm -rf {} +
rclone delete "$BACKUP_RCLONE_REMOTE" --min-age "${RETENTION_DAYS}d"
rclone rmdirs "$BACKUP_RCLONE_REMOTE" --leave-root

log "Backup $STAMP complete"
