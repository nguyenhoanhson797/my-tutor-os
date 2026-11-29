#!/usr/bin/env bash
# Restore a backup into a scratch stack and check it. Never touches the
# production volumes; it only reads the live deletion ledger.
#
# Usage:
#   RESTORE_AGE_IDENTITY=/path/to/age-identity \
#   RESTORE_DELETED_EMAIL=... RESTORE_DELETED_PASSWORD=... \
#   RESTORE_KEEPER_EMAIL=... RESTORE_KEEPER_PASSWORD=... \
#     deploy/scripts/restore-rehearsal.sh <backup-dir> --deleted-subject <uuid>
#
# <uuid> is an account that was deleted after <backup-dir> was taken. The deleted
# account and a keeper (control) account must both exist in the backup with the
# passwords given above. Pass criteria:
#   1. SHA256SUMS verifies.
#   2. PostgreSQL restores with pg_restore --exit-on-error.
#   3. The restored API answers GET /api/v1/ready with 200 inside the scratch network.
#   4. The restored database still holds the deleted account row. The backup
#      predates the deletion, so the row proves the backup brought it back.
#   5. The live deletion ledger still records that account as deleted.
#      Suppression of a restored deleted account depends on this record.
#   6. Login check, two parts, same restored database:
#      a. Control API with an empty ledger: the deleted account logs in with its
#         correct password, and the keeper account logs in. This proves the
#         password is right.
#      b. Live API with the live ledger: the deleted account is refused even with
#         the correct password, and the keeper account still logs in.
#
# Scratch names carry a per-run suffix. The run fails if a scratch name already exists.
# RESTORE_KEEP=1 leaves the scratch containers, network, and volumes for inspection.

set -euo pipefail
# shellcheck source=deploy/scripts/common.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

BACKUP_DIR="${1:-}"
[ -n "$BACKUP_DIR" ] && [ -d "$BACKUP_DIR" ] || fail "usage: restore-rehearsal.sh <backup-dir> --deleted-subject <uuid>"
shift
SUBJECT=""
while [ "$#" -gt 0 ]; do
	case "$1" in
	--deleted-subject)
		SUBJECT="${2:-}"
		shift 2
		;;
	*) fail "unknown argument: $1" ;;
	esac
done
[[ "$SUBJECT" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]] \
	|| fail "--deleted-subject must be a UUID"
IDENTITY="${RESTORE_AGE_IDENTITY:-}"
[ -n "$IDENTITY" ] && [ -f "$IDENTITY" ] || fail "set RESTORE_AGE_IDENTITY to the age identity file"
for name in RESTORE_DELETED_EMAIL RESTORE_DELETED_PASSWORD RESTORE_KEEPER_EMAIL RESTORE_KEEPER_PASSWORD; do
	[ -n "${!name:-}" ] || fail "set $name (the login check needs the deleted and keeper accounts)"
done

require_cmd docker
require_cmd age
require_cmd sha256sum

load_env
export RESTORE_ORIGIN="https://$PUBLIC_HOST"
APP_IMAGE="$PROJECT_NAME/app:${APP_TAG:-local}"
PG_IMAGE="$(grep -m1 '^ *image: postgres:' "$COMPOSE_FILE" | sed -E 's/^ *image: //')"
[ -n "$PG_IMAGE" ] || fail "could not read the PostgreSQL image from compose"
REDIS_IMAGE="$(grep -m1 '^ *image: redis:' "$COMPOSE_FILE" | sed -E 's/^ *image: //')"
[ -n "$REDIS_IMAGE" ] || fail "could not read the Redis image from compose"

RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)-$$"
NET="tutor-restore-net-$RUN_ID"
PG="tutor-restore-pg-$RUN_ID"
API="tutor-restore-api-$RUN_ID"
API_CTRL="tutor-restore-api-ctrl-$RUN_ID"
REDIS="tutor-restore-redis-$RUN_ID"
VOL_STATE="tutor-restore-state-$RUN_ID"
VOL_MINIO="tutor-restore-minio-$RUN_ID"
VOL_LEDGER_EMPTY="tutor-restore-ledger-empty-$RUN_ID"
PG_USER="$POSTGRES_USER"
PG_DB="$POSTGRES_DB"

results=()
record() { results+=("$1: $2"); log "$1 -> $2"; }

teardown() {
	[ "${RESTORE_KEEP:-0}" = "1" ] && { log "RESTORE_KEEP=1, scratch resources kept"; return; }
	docker rm -fv "$API" "$API_CTRL" "$PG" "$REDIS" >/dev/null 2>&1 || true
	docker network rm "$NET" >/dev/null 2>&1 || true
	docker volume rm "$VOL_STATE" "$VOL_MINIO" "$VOL_LEDGER_EMPTY" >/dev/null 2>&1 || true
}

# Refuse to reuse any scratch name. Checked before anything is created.
for name in "$PG" "$REDIS" "$API" "$API_CTRL"; do
	if docker container inspect "$name" >/dev/null 2>&1; then
		fail "scratch container $name already exists"
	fi
done
for vol in "$VOL_STATE" "$VOL_MINIO" "$VOL_LEDGER_EMPTY"; do
	if docker volume inspect "$vol" >/dev/null 2>&1; then
		fail "scratch volume $vol already exists"
	fi
done
if docker network inspect "$NET" >/dev/null 2>&1; then
	fail "scratch network $NET already exists"
fi
trap teardown EXIT

# Poll a container's readiness endpoint from inside it. Returns 0 when it answers 200.
wait_api_healthy() {
	local name="$1"
	for _ in $(seq 1 60); do
		if docker exec "$name" python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/v1/ready', timeout=5).status == 200 else 1)" >/dev/null 2>&1; then
			return 0
		fi
		sleep 2
	done
	return 1
}

# Settings that come from deploy/.env are passed by name (-e NAME) so the values
# never appear on the command line. Docker reads them from this script's environment.
start_restored_api() {
	local name="$1" ledger_volume="$2"
	docker run -d --name "$name" --network "$NET" \
		-e PLATFORM_ENVIRONMENT=production \
		-e PLATFORM_DATABASE_URL="postgresql+psycopg://$PG_USER@$PG:5432/$PG_DB" \
		-e PLATFORM_FRONTEND_ORIGINS="https://$PUBLIC_HOST" \
		-e PLATFORM_PUBLIC_BASE_URL="https://$PUBLIC_HOST" \
		-e PLATFORM_INSECURE_LOOPBACK_COOKIES=false \
		-e PLATFORM_MAINTENANCE=false \
		-e PLATFORM_SIGNING_KEY \
		-e PLATFORM_SIGNUP_CHALLENGE \
		-e PLATFORM_TURNSTILE_SECRET_KEY \
		-e PLATFORM_GOOGLE_CLIENT_ID \
		-e PLATFORM_GOOGLE_CLIENT_SECRET \
		-e PLATFORM_SMTP_HOST \
		-e PLATFORM_SMTP_PORT \
		-e PLATFORM_SMTP_USERNAME \
		-e PLATFORM_SMTP_PASSWORD \
		-e PLATFORM_SMTP_FROM \
		-e PLATFORM_DELETION_LEDGER_PATH=/var/lib/tutor/ledger/deletion-ledger.jsonl \
		-e PLATFORM_STAGED_OBJECTS_PATH=/var/lib/tutor/staged/staged-objects.jsonl \
		-e PLATFORM_AGENT_STATE_ROOT=/var/lib/tutor/home/agent \
		-e MYTUTOROS_HOME=/var/lib/tutor/home \
		-e PLATFORM_AGENT_ENABLED=false \
		-e PLATFORM_REDIS_URL="redis://$REDIS:6379/0" \
		--volume "$VOL_STATE:/var/lib/tutor/home" \
		--volume "$ledger_volume:/var/lib/tutor/ledger:ro" \
		--volume "$(prod_volume staged_objects):/var/lib/tutor/staged:ro" \
		"$APP_IMAGE" >/dev/null
}

log "1. Verify backup checksums"
(cd "$BACKUP_DIR" && sha256sum --check --quiet SHA256SUMS) || fail "checksum verification failed"
record "checksums" "PASS"

log "2. Create scratch network (internal only) and volumes ($RUN_ID)"
docker network create --internal "$NET" >/dev/null
docker volume create "$VOL_STATE" >/dev/null
docker volume create "$VOL_MINIO" >/dev/null
docker volume create "$VOL_LEDGER_EMPTY" >/dev/null
docker run --rm --user 0:0 --network none --entrypoint sh --volume "$VOL_LEDGER_EMPTY:/dst" "$APP_IMAGE" \
	-c ': > /dst/deletion-ledger.jsonl'

log "3a. Start scratch Redis for the login rate limiter (no host port, internal network only)"
docker run -d --name "$REDIS" --network "$NET" "$REDIS_IMAGE" >/dev/null
for _ in $(seq 1 30); do
	if docker exec "$REDIS" redis-cli ping 2>/dev/null | grep -q PONG; then break; fi
	sleep 1
done
docker exec "$REDIS" redis-cli ping 2>/dev/null | grep -q PONG || fail "scratch Redis did not become ready"

log "3. Start scratch PostgreSQL (no host port, internal network only)"
docker run -d --name "$PG" --network "$NET" \
	-e POSTGRES_DB="$PG_DB" -e POSTGRES_USER="$PG_USER" -e POSTGRES_HOST_AUTH_METHOD=trust \
	"$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do
	if docker exec "$PG" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1; then break; fi
	sleep 2
done
docker exec "$PG" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1 || fail "scratch PostgreSQL did not become ready"

log "4. Restore PostgreSQL"
age -d -i "$IDENTITY" "$BACKUP_DIR/postgres.dump.age" \
	| docker exec -i "$PG" pg_restore -U "$PG_USER" -d "$PG_DB" --no-owner --exit-on-error
record "postgresql restore" "PASS"

log "5. Restore MyTutorOS state and MinIO data into scratch volumes"
age -d -i "$IDENTITY" "$BACKUP_DIR/deeptutor-state.tar.age" \
	| docker run --rm -i --user 0:0 --network none --entrypoint tar --volume "$VOL_STATE:/dst" "$APP_IMAGE" -C /dst -xf -
age -d -i "$IDENTITY" "$BACKUP_DIR/minio-data.tar.age" \
	| docker run --rm -i --user 0:0 --network none --entrypoint tar --volume "$VOL_MINIO:/dst" "$APP_IMAGE" -C /dst -xf -
record "state and object data restore" "PASS"

log "6. Start restored API (live deletion ledger, read-only) and control API (empty ledger)"
start_restored_api "$API" "$(prod_volume deletion_ledger)"
if wait_api_healthy "$API"; then record "restored API readiness" "PASS"; else record "restored API readiness" "FAIL"; fi
start_restored_api "$API_CTRL" "$VOL_LEDGER_EMPTY"
if wait_api_healthy "$API_CTRL"; then record "control API readiness" "PASS"; else record "control API readiness" "FAIL"; fi

log "7. Check the deleted account row and the live ledger record"
row_count="$(docker exec "$PG" psql -U "$PG_USER" -d "$PG_DB" -tAc "select count(*) from platform_users where id = '$SUBJECT'" 2>/dev/null | tr -d '[:space:]' || true)"
if [ "$row_count" = "1" ]; then record "restored account row present" "PASS"; else record "restored account row present" "FAIL (count=$row_count)"; fi

if docker exec "$API" python -c "import sys; from mytutoros.platform.operations.ledger import DeletionLedger; sys.exit(0 if DeletionLedger('/var/lib/tutor/ledger/deletion-ledger.jsonl').contains('$SUBJECT') else 1)" >/dev/null 2>&1; then
	record "ledger suppresses deleted account" "PASS"
else
	record "ledger suppresses deleted account" "FAIL"
fi

log "8. Log-in probes: control API first (proves the password), then live API"
# Credentials are passed by name (-e NAME), never on the command line. The probe
# prints status codes only.
probe_py="$(cat <<'PY'
import http.client
import json
import os
import sys

ORIGIN = os.environ["RESTORE_ORIGIN"]
MODE = os.environ["RESTORE_PROBE_MODE"]


def call(method, path, headers=None, payload=None):
    conn = http.client.HTTPConnection("127.0.0.1", 8000, timeout=15)
    body = json.dumps(payload).encode() if payload is not None else None
    sent = {"Origin": ORIGIN, **(headers or {})}
    if body is not None:
        sent["Content-Type"] = "application/json"
    conn.request(method, path, body=body, headers=sent)
    resp = conn.getresponse()
    raw = resp.read()
    # Secure cookies are not sent over plain HTTP by urllib, so forward them by hand.
    cookies = [v.split(";", 1)[0] for k, v in resp.getheaders() if k.lower() == "set-cookie"]
    conn.close()
    return resp.status, raw, cookies


def attempt(email, password):
    _, raw, cookies = call("GET", "/api/v1/auth/session")
    csrf = json.loads(raw)["csrf_token"]
    status, raw, _ = call(
        "POST",
        "/api/v1/auth/login",
        {"Cookie": "; ".join(cookies), "X-CSRF-Token": csrf},
        {"email": email, "password": password},
    )
    try:
        code = json.loads(raw).get("code")
    except ValueError:
        code = None
    return status, code


keeper_status, _ = attempt(os.environ["RESTORE_KEEPER_EMAIL"], os.environ["RESTORE_KEEPER_PASSWORD"])
deleted_status, deleted_code = attempt(os.environ["RESTORE_DELETED_EMAIL"], os.environ["RESTORE_DELETED_PASSWORD"])
print(f"{MODE}: keeper login status={keeper_status}")
print(f"{MODE}: deleted login status={deleted_status} code={deleted_code}")
if MODE == "control":
    ok = keeper_status == 200 and deleted_status == 200
else:
    ok = keeper_status == 200 and deleted_status != 200 and deleted_code == "unauthenticated"
sys.exit(0 if ok else 1)
PY
)"
login_env=(-e RESTORE_ORIGIN -e RESTORE_DELETED_EMAIL -e RESTORE_DELETED_PASSWORD -e RESTORE_KEEPER_EMAIL -e RESTORE_KEEPER_PASSWORD)

if out="$(printf '%s\n' "$probe_py" | docker exec -i -e RESTORE_PROBE_MODE=control "${login_env[@]}" "$API_CTRL" python - 2>&1)"; then
	printf '%s\n' "$out"
	record "control API (empty ledger): deleted and keeper accounts log in" "PASS"
else
	printf '%s\n' "$out"
	record "control API (empty ledger): deleted and keeper accounts log in" "FAIL"
fi

if out="$(printf '%s\n' "$probe_py" | docker exec -i -e RESTORE_PROBE_MODE=live "${login_env[@]}" "$API" python - 2>&1)"; then
	printf '%s\n' "$out"
	record "live API: deleted account refused, keeper accepted" "PASS"
else
	printf '%s\n' "$out"
	record "live API: deleted account refused, keeper accepted" "FAIL"
fi

log "Summary"
printf '%s\n' "${results[@]}"
for item in "${results[@]}"; do
	case "$item" in *FAIL*) fail "restore rehearsal failed" ;; esac
done
log "Restore rehearsal passed"
