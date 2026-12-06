#!/usr/bin/env bash
# Deploy one tagged release of My Tutor OS to this server.
#
# Usage: deploy/scripts/deploy.sh <git-tag>
#
# Order: preflight, checkout tag, build images, start data services,
# provision the one-time authorities, ensure the object bucket, stop writers,
# run migrations, start all services, smoke check.
#
# Rollback: run this script with the previous tag. Migrations run forward only.
# If a migration broke the previous release, restore from backup instead
# (deploy/scripts/restore-rehearsal.sh documents the procedure).
#
# DEPLOY_SKIP_CHECKOUT=1 skips the git step. Use it only in a local rehearsal
# where the working tree is not a tagged checkout.

set -Eeuo pipefail
# shellcheck source=deploy/scripts/common.sh
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

TAG="${1:-}"
[ -n "$TAG" ] || fail "usage: deploy.sh <git-tag>"
[[ "$TAG" =~ ^[A-Za-z0-9._/-]+$ ]] || fail "tag contains unsupported characters"

# Any command failure after this point may leave the stack partly updated.
on_failure() {
	local status=$?
	printf 'ERROR: deploy of %s failed (exit %s). The stack may be partly updated.\n' "$TAG" "$status" >&2
	printf 'Rollback: deploy/scripts/deploy.sh <previous-tag>\n' >&2
	printf 'Migrations are forward only. Read runbook section 7 before rolling back past a migration.\n' >&2
}
trap on_failure ERR

require_cmd docker
require_cmd curl

# One deploy at a time: two runs share the Compose project and the object-bucket
# step (runbook section 12.4). flock exists on Linux; the Windows rehearsal skips it.
if command -v flock >/dev/null 2>&1; then
	exec 9>"${TMPDIR:-/tmp}/my-tutor-os-deploy.lock"
	flock -n 9 || fail "another deploy.sh is running on this host; wait for it to finish"
fi

# The rest of this script needs `docker compose up --wait` (Compose 2.20 or later).
# Check before anything is stopped, so an old plugin cannot leave a half-deployed stack.
docker compose version >/dev/null 2>&1 || fail "the docker compose plugin is required (docker compose version)"
docker compose up --help 2>/dev/null | grep -q -- '--wait' \
	|| fail "docker compose >= 2.20 is required (up --wait); upgrade the compose plugin"

log "Preflight"
load_env
check_no_placeholders
# CADDY_TLS: empty (public ACME) or exactly "internal" (local rehearsal CA only).
# Compose turns on "tls internal" for any non-empty value, so refuse the rest here.
case "${CADDY_TLS:-}" in
'' | internal) ;;
*) fail "CADDY_TLS must be empty or exactly 'internal'" ;;
esac
if is_production; then
	# Open sign-up in production needs a real challenge. invite_only needs none:
	# the allowlist is the gate, and the cloud has no hosted browser form.
	if [ "${PLATFORM_SIGNUP_MODE:-invite_only}" = "open" ]; then
		[ "${PLATFORM_SIGNUP_CHALLENGE:-turnstile}" = "turnstile" ] \
			|| fail "open sign-up in production requires PLATFORM_SIGNUP_CHALLENGE=turnstile"
	fi
	# Only `free` is supported for a public single-VM deploy. `local` skips the HTTPS,
	# email, Turnstile and external-service checks, so it must never face the internet.
	[ "${PLATFORM_PROFILE:-}" = "free" ] \
		|| fail "production requires PLATFORM_PROFILE=free (found '${PLATFORM_PROFILE:-<unset>}')"
	[ "$TAG" != "local" ] || fail "tag 'local' is not allowed in production; deploy a release tag"
	# Email is not optional in production. A new account cannot verify its address,
	# recover a password, receive an invite or accept one without it, so a stack with no
	# SMTP sender is silently half-usable. Refuse before building anything.
	[ -n "${PLATFORM_SMTP_HOST:-}" ] \
		|| fail "production requires PLATFORM_SMTP_HOST; without email no account can verify or accept an invite"
	[ -n "${PLATFORM_SMTP_FROM:-}" ] \
		|| fail "production requires PLATFORM_SMTP_FROM; verification and invite mail need a sender address"
	case "${PLATFORM_SMTP_HOST}" in
	localhost | 127.0.0.1 | ::1)
		fail "production PLATFORM_SMTP_HOST must not be the loopback sink"
		;;
	esac
fi
export APP_TAG="$TAG"
dc config --quiet || fail "compose configuration is invalid"

if [ "${DEPLOY_SKIP_CHECKOUT:-0}" != "1" ]; then
	require_cmd git
	log "Checkout tag $TAG"
	if [ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]; then
		fail "working tree has uncommitted changes; refusing to deploy"
	fi
	git -C "$REPO_ROOT" rev-parse -q --verify "refs/tags/$TAG" >/dev/null || fail "tag not found: $TAG"
	git -C "$REPO_ROOT" checkout --detach "refs/tags/$TAG"
fi

log "Build images for $TAG"
# DEPLOY_BUILD_SERVICES narrows the build list. Use it only in a rehearsal when
# one image is already built and known good.
read -r -a build_services <<<"${DEPLOY_BUILD_SERVICES:-api minio}"
dc build "${build_services[@]}"

log "Start data services"
dc up -d --wait --wait-timeout 600 postgres redis minio clamav

log "Provision one-time authorities (exclusive create, never overwritten)"
dc run --rm --no-deps --entrypoint python api -c "
import os
from pathlib import Path
for name, raw in [
    ('deletion ledger', os.environ['PLATFORM_DELETION_LEDGER_PATH']),
    ('staged-object registry', os.environ['PLATFORM_STAGED_OBJECTS_PATH']),
]:
    path = Path(raw)
    if path.exists():
        print(name + ': present')
        continue
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('x', encoding='utf-8') as stream:
        stream.flush()
        os.fsync(stream.fileno())
    print(name + ': created')
"

log "Ensure object bucket exists"
dc run --rm --no-deps --entrypoint python api -c "
import os
import boto3
client = boto3.client(
    's3',
    endpoint_url=os.environ['PLATFORM_S3_ENDPOINT_URL'],
    aws_access_key_id=os.environ['PLATFORM_S3_ACCESS_KEY'],
    aws_secret_access_key=os.environ['PLATFORM_S3_SECRET_KEY'],
    region_name=os.environ['PLATFORM_S3_REGION'],
)
bucket = os.environ['PLATFORM_S3_BUCKET']
names = [item['Name'] for item in client.list_buckets()['Buckets']]
if bucket not in names:
    try:
        client.create_bucket(Bucket=bucket)
        print('bucket: created')
    except client.exceptions.BucketAlreadyOwnedByYou:
        print('bucket: present')
else:
    print('bucket: present')
"

log "Stop writers before migrations"
dc stop api worker

log "Run migrations (alembic upgrade head)"
dc run --rm --no-deps --entrypoint alembic api -c alembic.ini upgrade head

log "Start all services"
dc up -d --wait --wait-timeout 600

log "Install the on-box watchdog units (does not enable a timer)"
WATCHDOG_INSTALL=()
if [ "$(id -u)" -ne 0 ]; then
	WATCHDOG_INSTALL=(sudo -n)
fi
if ! ${WATCHDOG_INSTALL[@]+"${WATCHDOG_INSTALL[@]}"} "$DEPLOY_DIR/scripts/install-watchdog.sh"; then
	log "WARNING: install-watchdog.sh failed; the stack is up. Run it by hand as root (runbook 8.4)."
fi

log "Smoke check through Caddy"
CURL_TLS_FLAG=()
if [ "${CADDY_TLS:-}" = "internal" ]; then
	CURL_TLS_FLAG=(-k)
fi
BODY_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE"' EXIT
ready_code="$(curl -sS "${CURL_TLS_FLAG[@]}" --output "$BODY_FILE" -w '%{http_code}' --max-time 20 "https://$PUBLIC_HOST/api/v1/ready")"
integrations_code="$(curl -sS "${CURL_TLS_FLAG[@]}" --output "$BODY_FILE" -w '%{http_code}' --max-time 20 "https://$PUBLIC_HOST/api/v1/health/integrations")"
root_code="$(curl -sS "${CURL_TLS_FLAG[@]}" --output "$BODY_FILE" -w '%{http_code}' --max-time 20 "https://$PUBLIC_HOST/")"
signin_code="$(curl -sS "${CURL_TLS_FLAG[@]}" --output "$BODY_FILE" -w '%{http_code}' --max-time 20 "https://$PUBLIC_HOST/signin")"
log "GET /api/v1/ready -> $ready_code"
log "GET /api/v1/health/integrations -> $integrations_code"
log "GET / -> $root_code (API notice)"
log "GET /signin -> $signin_code (no hosted web)"
[ "$ready_code" = "200" ] || fail "readiness check failed"
[ "$integrations_code" = "200" ] || fail "integration readiness check failed"
[ "$root_code" = "200" ] || fail "API notice check failed"
[ "$signin_code" = "404" ] || fail "hosted web page is still being served"

log "Deploy of $TAG finished"
