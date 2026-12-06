#!/usr/bin/env bash
# Tests for watchdog.sh: thresholds, df parsing, backup-age arithmetic, backup
# set selection, the mail-once rule and the message text. No Docker daemon, no
# mailer and no real backup remote are touched; those seams are redefined below.
#
# Usage: bash monolith/deploy/scripts/watchdog_test.sh
# Exit 0 when every assertion passes, 1 otherwise.
#
# SC2034/SC2329 are disabled for the whole file: the configuration globals and
# the stub functions below are read and called by watchdog.sh, not from here.
# shellcheck disable=SC2034,SC2329

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

WATCHDOG_LIB_ONLY=1
export WATCHDOG_LIB_ONLY
# shellcheck source=watchdog.sh
# shellcheck disable=SC1091  # resolved from this file's directory
. "$HERE/watchdog.sh"

# common.sh turns on errexit; assertions are allowed to fail.
set +e

FAILURES=0
PASSES=0

pass() {
	PASSES=$((PASSES + 1))
	printf 'ok - %s\n' "$1"
}

fail_test() {
	FAILURES=$((FAILURES + 1))
	printf 'not ok - %s: %s\n' "$1" "$2"
}

assert_eq() { # <actual> <expected> <name>
	if [ "$1" = "$2" ]; then
		pass "$3"
	else
		fail_test "$3" "expected [$2], got [$1]"
	fi
}

assert_yes() { # <name> <command...>
	local name="$1"
	shift
	if "$@" >/dev/null 2>&1; then
		pass "$name"
	else
		fail_test "$name" "expected success"
	fi
}

assert_no() { # <name> <command...>
	local name="$1"
	shift
	if "$@" >/dev/null 2>&1; then
		fail_test "$name" "expected failure"
	else
		pass "$name"
	fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Defaults the script's main sets; the checks read them.
WATCHDOG_DISK_WARN_PERCENT=80
WATCHDOG_BACKUP_MAX_AGE_HOURS=26
WATCHDOG_SERVICES="caddy api worker"
WATCHDOG_DRY_RUN=0

echo '# thresholds'
assert_no "79 percent is under an 80 percent limit" percent_at_or_above 79 80
assert_yes "80 percent is at an 80 percent limit" percent_at_or_above 80 80
assert_yes "100 percent is over an 80 percent limit" percent_at_or_above 100 80
assert_yes "0 percent is at a 0 percent limit" percent_at_or_above 0 0
assert_no "0 percent is under a 1 percent limit (forced-alert run)" percent_at_or_above 0 1

echo '# df parsing'
parse_df_line <<<'/dev/nvme0n1p1 102400000 81920000 20480000 80% /' &&
	assert_eq "$DISK_DEVICE" "/dev/nvme0n1p1" "df row: device" &&
	assert_eq "$DISK_PERCENT" "80" "df row: percentage without the sign"
parse_df_line <<<'overlay 1000 910 90 91% /var/lib/docker/overlay2/abc' &&
	assert_eq "$DISK_PERCENT" "91" "df row: 91 percent"
parse_df_line <<<'tmpfs 16384 1 16383 1% /run/user/1000' &&
	assert_eq "$DISK_PERCENT" "1" "df row: single digit"
assert_no "header row is not a data row" parse_df_line <<<'Filesystem 1024-blocks Used Available Capacity Mounted on'
assert_no "empty row is rejected" parse_df_line <<<''
assert_no "non-numeric capacity is rejected" parse_df_line <<<'/dev/sda1 100 50 50 full /'

# disk_snapshot against the real df on a real directory: the value must be a
# usable percentage. This exercises the df invocation, not a fixture.
if disk_snapshot "$TMP"; then
	case "$DISK_PERCENT" in
	'' | *[!0-9]*) fail_test "disk_snapshot on a real directory" "non-numeric [$DISK_PERCENT]" ;;
	*)
		if [ "$DISK_PERCENT" -le 100 ]; then
			pass "disk_snapshot reads a real percentage (${DISK_PERCENT}%)"
		else
			fail_test "disk_snapshot on a real directory" "percentage over 100"
		fi
		;;
	esac
else
	fail_test "disk_snapshot on a real directory" "df failed"
fi

echo '# nearest existing directory'
mkdir -p "$TMP/vol"
assert_eq "$(nearest_existing_dir "$TMP/vol")" "$TMP/vol" "existing directory is itself"
assert_eq "$(nearest_existing_dir "$TMP/vol/missing/deeper")" "$TMP/vol" "missing tail walks up to the mount"
assert_eq "$(nearest_existing_dir "/nonexistent-root-$$/x")" "/" "a missing tree falls back to the root mount"

echo '# backup stamp and age arithmetic'
assert_eq "$(stamp_to_epoch 19700101T000000Z)" "0" "epoch zero stamp"
assert_eq "$(stamp_to_epoch 20000101T000000Z)" "946684800" "2000-01-01T00:00:00Z"
assert_no "short stamp is unreadable" stamp_to_epoch 2026120
assert_no "stamp without Z is unreadable" stamp_to_epoch 20261204T031500

NOW=1800000000
assert_eq "$(age_hours $((NOW - 60)) "$NOW")" "0" "one minute old is 0 hours"
assert_eq "$(age_hours $((NOW - 3600)) "$NOW")" "1" "one hour old is 1 hour"
assert_eq "$(age_hours $((NOW - 86399)) "$NOW")" "23" "23h59m59s is 23 hours"
assert_eq "$(age_hours $((NOW + 600)) "$NOW")" "0" "a future stamp (clock skew) is 0"
assert_no "25h59m is not older than a 26h limit" older_than_hours $((NOW - 93540)) "$NOW" 26
assert_no "26h00m00s is not older than a 26h limit" older_than_hours $((NOW - 93600)) "$NOW" 26
assert_yes "26h00m01s is older than a 26h limit" older_than_hours $((NOW - 93601)) "$NOW" 26

echo '# newest off-server backup set'
rclone_lsf() {
	printf '%s\n' \
		'20261203T031500Z/SHA256SUMS' \
		'20261204T031500Z/SHA256SUMS' \
		'20261204T031500Z/postgres.dump.age' \
		'20261205T031500Z/postgres.dump.age' \
		'not-a-stamp/SHA256SUMS' \
		'20261206T999999Z/SHA256SUMS'
}
assert_eq "$(latest_offserver_backup_stamp 'test:remote')" "20261204T031500Z" \
	"newest set with SHA256SUMS wins; partial and malformed names are ignored"

rclone_lsf() { printf '%s\n' '20261204T031500Z/postgres.dump.age'; }
assert_no "a set without SHA256SUMS is an interrupted copy, not a backup" \
	latest_offserver_backup_stamp 'test:remote'

rclone_lsf() { printf '%s\n' ''; }
assert_no "an empty remote has no backup" latest_offserver_backup_stamp 'test:remote'

echo '# mail once per problem set'
STATE="$TMP/state/last-alert"
H="$(alert_hash 'disk compose: 91% used' 'service api: restarting')"
assert_yes "no state file: send" should_notify "$H" "$STATE"
mark_notified "$H" "$STATE"
assert_eq "$(cat "$STATE")" "$H" "state file holds the hash"
assert_no "same problem set: do not send again" should_notify "$H" "$STATE"
assert_yes "different problem set: send" should_notify "$(alert_hash 'disk compose: 91% used')" "$STATE"
clear_notified "$STATE"
assert_yes "healthy run cleared the state: send" should_notify "$H" "$STATE"
assert_yes "clearing nothing is not an error" clear_notified "$STATE"

echo '# compose file override'
COMPOSE_FILE="/opt/original/compose.prod.yaml"
assert_eq "$(apply_compose_override; printf '%s' "$COMPOSE_FILE")" "/opt/original/compose.prod.yaml" \
	"no override leaves the default compose file"
WATCHDOG_COMPOSE_FILE="$TMP/compose.market.yaml"
printf 'name: demo\n' >"$WATCHDOG_COMPOSE_FILE"
assert_eq "$(apply_compose_override; printf '%s' "$COMPOSE_FILE")" "$WATCHDOG_COMPOSE_FILE" \
	"a set override points the compose wrapper at that file"
WATCHDOG_COMPOSE_FILE="$TMP/missing.yaml"
# apply_compose_override calls fail(), which exits: run it in a subshell so the
# harness survives the expected failure.
refuse_missing_override() { (apply_compose_override); }
assert_no "a missing override file is refused instead of guessed" refuse_missing_override
WATCHDOG_COMPOSE_FILE=""

echo '# check_disk wiring'
PROBLEMS=()
SEEN_DEVICES=" "
disk_snapshot() { DISK_DEVICE="fake0"; DISK_PERCENT=42; }
assert_yes "42 percent under 80 passes" check_disk compose "$TMP" 80
assert_eq "${#PROBLEMS[@]}" "0" "a passing disk adds no problem"
assert_yes "same device again is skipped, not counted" check_disk backups "$TMP" 80
disk_snapshot() { DISK_DEVICE="fake1"; DISK_PERCENT=91; }
assert_no "91 percent at 80 alerts" check_disk compose "$TMP" 80
assert_eq "${#PROBLEMS[@]}" "1" "the alert adds one problem"
case "${PROBLEMS[0]}" in
*'91% used'*'(limit 80%)'*) pass "the problem names the percentage and the limit" ;;
*) fail_test "the problem text" "unexpected: ${PROBLEMS[0]}" ;;
esac

echo '# check_services wiring'
PROBLEMS=()
docker_available() { return 0; }
service_container() {
	case "$1" in
	ghost) SERVICE_CONTAINER_ID="" ;;
	*) SERVICE_CONTAINER_ID="cid-$1" ;;
	esac
}
docker_state() {
	case "$1" in
	cid-api) printf 'restarting none\n' ;;
	cid-worker) printf 'running unhealthy\n' ;;
	cid-caddy) printf 'running healthy\n' ;;
	cid-postgres) printf 'running none\n' ;;
	cid-redis) printf 'running starting\n' ;;
	*) printf 'exited none\n' ;;
	esac
}
WATCHDOG_SERVICES="caddy api worker postgres redis"
assert_no "a restarting, an unhealthy and a starting service" check_services
assert_eq "${#PROBLEMS[@]}" "2" "only the restarting and unhealthy services are problems (starting is not)"
case "${PROBLEMS[*]}" in
*'api: restarting'*) pass "the restarting service is named" ;;
*) fail_test "restarting service" "missing from: ${PROBLEMS[*]}" ;;
esac
case "${PROBLEMS[*]}" in
*'worker: running but unhealthy'*) pass "the unhealthy service is named" ;;
*) fail_test "unhealthy service" "missing from: ${PROBLEMS[*]}" ;;
esac

PROBLEMS=()
WATCHDOG_SERVICES="caddy postgres redis"
assert_yes "all running; one still starting is not an alert" check_services
assert_eq "${#PROBLEMS[@]}" "0" "no problems when only a service is starting"

PROBLEMS=()
WATCHDOG_SERVICES="caddy ghost"
assert_no "a service with no container alerts" check_services
case "${PROBLEMS[*]}" in
*'ghost: not running'*) pass "the missing container is named" ;;
*) fail_test "missing container" "unexpected: ${PROBLEMS[*]}" ;;
esac

echo '# a local copy is never called off-server'
LOCAL_DIR="$TMP/backups"
mkdir -p "$LOCAL_DIR"
printf 'dump\n' >"$LOCAL_DIR/db-20261203T031702Z.dump"
printf 'dump\n' >"$LOCAL_DIR/db-20261204T031702Z.dump"
printf 'notes\n' >"$LOCAL_DIR/README"
assert_eq "$(latest_local_backup_stamp "$LOCAL_DIR")" "20261204T031702Z" \
	"the newest db-<stamp>.dump is found; a file without a stamp is ignored"
mkdir -p "$LOCAL_DIR/20261205T031702Z"
printf 'x\n' >"$LOCAL_DIR/20261205T031702Z/SHA256SUMS"
assert_eq "$(latest_local_backup_stamp "$LOCAL_DIR")" "20261205T031702Z" \
	"the backup.sh directory layout is found too"
assert_no "a directory with no dated entry has no local copy" latest_local_backup_stamp "$TMP/nothing-here"

PROBLEMS=()
WATCHDOG_RCLONE_REMOTE=""
BACKUP_RCLONE_REMOTE=""
WATCHDOG_LOCAL_BACKUP_DIR="$LOCAL_DIR"
WATCHDOG_DISK_PATH_BACKUP="$LOCAL_DIR"
assert_no "no off-server destination still alerts" check_backup_age
case "${PROBLEMS[0]}" in
*'no off-server destination configured'*'a local copy exists'*)
	pass "the alert says no off-server destination and that a local copy exists"
	;;
*) fail_test "no-off-server alert text" "unexpected: ${PROBLEMS[0]}" ;;
esac
case "${PROBLEMS[0]}" in
*'off-server copy exists'*) fail_test "never claims an off-server copy" "unexpected: ${PROBLEMS[0]}" ;;
*) pass "it never claims an off-server copy" ;;
esac

# A local path in the remote slot is the same trap: rclone reads it, so without
# the guard the check would report OK on a host whose only copy is on itself.
PROBLEMS=()
WATCHDOG_RCLONE_REMOTE="$LOCAL_DIR"
BACKUP_RCLONE_REMOTE="$LOCAL_DIR"
WATCHDOG_LOCAL_BACKUP_DIR="$LOCAL_DIR"
assert_no "a local path in the remote slot still alerts" check_backup_age
case "${PROBLEMS[0]}" in
*'no off-server destination configured'*'a local copy exists'*)
	pass "a local path is reported as no off-server destination"
	;;
*) fail_test "local path in the remote slot" "unexpected: ${PROBLEMS[0]}" ;;
esac
WATCHDOG_RCLONE_REMOTE=""
BACKUP_RCLONE_REMOTE=""

# The same state at two different ages must hash the same, or the mail-once rule
# turns into an hourly mail as the local copy ages.
rm -f "$LOCAL_DIR"/db-2026*.dump "$LOCAL_DIR"/README
rm -rf "$LOCAL_DIR/20261205T031702Z"
fresh_stamp="$(date -u -d "@$(( $(date -u +%s) - 3600 ))" +%Y%m%dT%H%M%SZ)"
printf 'dump\n' >"$LOCAL_DIR/db-$fresh_stamp.dump"
PROBLEMS=()
check_backup_age >/dev/null 2>&1
HOUR_OLD_HASH="$(alert_hash "${PROBLEMS[@]}")"
old_stamp="$(date -u -d "@$(( $(date -u +%s) - 18000 ))" +%Y%m%dT%H%M%SZ)"
rm -f "$LOCAL_DIR"/db-*.dump
printf 'dump\n' >"$LOCAL_DIR/db-$old_stamp.dump"
PROBLEMS=()
check_backup_age >/dev/null 2>&1
FIVE_HOUR_OLD_HASH="$(alert_hash "${PROBLEMS[@]}")"
assert_eq "$FIVE_HOUR_OLD_HASH" "$HOUR_OLD_HASH" \
	"a local copy that merely ages is not a new alert (one mail per state change)"

WATCHDOG_LOCAL_BACKUP_DIR=""
WATCHDOG_DISK_PATH_BACKUP=""

echo '# a compose failure is one problem, not one per service'
PROBLEMS=()
service_container() {
	SERVICE_CONTAINER_ID=""
	SERVICE_CONTAINER_ERROR="no such file or directory: /opt/mtos/.env"
}
WATCHDOG_SERVICES="caddy api postgres redis"
assert_no "a compose error alerts" check_services
assert_eq "${#PROBLEMS[@]}" "1" "four empty answers become one problem"
case "${PROBLEMS[0]}" in
*'docker compose failed'*'no such file or directory'*) pass "the compose error itself is reported" ;;
*) fail_test "compose error text" "unexpected: ${PROBLEMS[0]}" ;;
esac

echo '# alert text'
PLATFORM_SMTP_PASSWORD='s3cr3t-not-in-the-mail'
BODY="$(render_alert_body '2026-12-04 05:30:00Z' 'disk compose: 91% used on /var/lib/docker (limit 80%)')"
case "$BODY" in
*s3cr3t*) fail_test "the mail body carries no secret" "password appeared in the body" ;;
*) pass "the mail body carries no secret" ;;
esac
case "$BODY" in
*'91% used on /var/lib/docker'*) pass "the mail body lists each problem" ;;
*) fail_test "problem list in body" "problem line missing" ;;
esac
case "$(render_alert_subject 1)" in
*'1 check failed on '*) pass "the subject says one check, not one check(s)" ;;
*) fail_test "subject for one problem" "unexpected: $(render_alert_subject 1)" ;;
esac
case "$(render_alert_subject 2)" in
*'2 checks failed on '*) pass "the subject carries the count and the host" ;;
*) fail_test "subject" "unexpected: $(render_alert_subject 2)" ;;
esac
assert_eq "$(mail_address_only 'My Tutor OS <no-reply@example.com>')" "no-reply@example.com" \
	"an envelope address is unwrapped from a display name"
assert_eq "$(mail_address_only 'no-reply@example.com')" "no-reply@example.com" \
	"a bare address is unchanged"
assert_eq "$(curl_quote 'a"b\c')" 'a\"b\\c' "curl config quoting escapes quotes and backslashes"

echo
if [ "$FAILURES" -eq 0 ]; then
	printf '%s passed\n' "$PASSES"
	exit 0
fi
printf '%s passed, %s failed\n' "$PASSES" "$FAILURES"
exit 1
