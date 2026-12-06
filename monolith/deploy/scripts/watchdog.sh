#!/usr/bin/env bash
# On-box watchdog for the My Tutor OS production host.
#
# Three checks, one timestamped log line each:
#   1. disk usage on the volume that holds the compose stack, and on the volume
#      that holds the backups, against WATCHDOG_DISK_WARN_PERCENT (default 80;
#      "at or above" alerts).
#   2. every service in WATCHDOG_SERVICES is running and healthy. A service with
#      no healthcheck only has to be running; "starting" is logged but is not an
#      alert, because Docker flips to unhealthy once the start period runs out.
#   3. the newest complete off-server backup set is not older than
#      WATCHDOG_BACKUP_MAX_AGE_HOURS (default 26; the backup timer runs 03:15 UTC,
#      so a silently dead backup is caught on the following evening). With no
#      off-server destination configured it alerts anyway, and says plainly that
#      a local copy exists and is not off this machine.
#
# Healthy: three OK lines in the journal, no mail, exit 0. On a problem: one mail
# through PLATFORM_SMTP_* (the same relay the product uses), exit 1. The same set
# of problems is mailed once, so a full disk does not mail every 15 minutes; a
# healthy run clears that state.
#
# Secrets are never printed. Only key names appear in output, and the SMTP
# password is passed to curl on stdin, not on its command line.
#
# Configuration lives in deploy/.env (or DEPLOY_ENV_FILE) next to the settings it
# reuses. A WATCHDOG_* value that is not in the file can be exported for a single
# run; a value that is in the file wins, because load_env is the one source.
#
# Usage: deploy/scripts/watchdog.sh [--help]

set -euo pipefail
# shellcheck source=common.sh
# shellcheck disable=SC1091  # resolved at run time from this file's directory
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

# --- output -----------------------------------------------------------------

usage() {
	cat <<'EOF'
On-box watchdog for the My Tutor OS production host.

Checks disk usage, container health and the age of the newest off-server backup.
Sends one mail through the product's PLATFORM_SMTP_* settings when a check fails,
and nothing when all checks pass. Exit 0 when healthy, 1 when it alerted (or
tried to and could not send).

Environment (all optional; put them in deploy/.env to make them permanent):

  WATCHDOG_DISK_WARN_PERCENT     alert at or above this used percentage (80)
  WATCHDOG_DISK_PATH_COMPOSE     volume to check for the stack (Docker root dir)
  WATCHDOG_COMPOSE_FILE          compose file to inspect (compose.prod.yaml)
  WATCHDOG_DISK_PATH_BACKUP      volume to check for backups (BACKUP_LOCAL_DIR)
  WATCHDOG_SERVICES              compose services that must be up
                                 (caddy api worker postgres redis minio clamav)
  WATCHDOG_BACKUP_MAX_AGE_HOURS  alert when the newest off-server set is older (26)
  WATCHDOG_RCLONE_REMOTE         off-server destination (BACKUP_RCLONE_REMOTE)
  WATCHDOG_LOCAL_BACKUP_DIR      where the local sets are, for the message when
                                 no off-server destination is configured
  WATCHDOG_ALERT_TO              mail recipient (PLATFORM_SMTP_FROM)
  WATCHDOG_STATE_DIR             where the last-alert hash is kept
                                 (/var/lib/tutor-watchdog)
  WATCHDOG_DRY_RUN               1 = build and print the mail, do not send it

Manual test:  WATCHDOG_DISK_WARN_PERCENT=1 ./scripts/watchdog.sh
Unit tests:   bash scripts/watchdog_test.sh
EOF
}

# --- pure logic (unit-tested, no disk, no mailer) ---------------------------

# Disk used percentage is at or above the configured limit.
percent_at_or_above() {
	local used="$1" limit="$2"
	[ "$used" -ge "$limit" ]
}

# Read one `df -P` data row on stdin. Sets DISK_DEVICE and DISK_PERCENT.
# The mount point is the last field and may contain spaces, so only fields 1
# and 5 are read.
parse_df_line() {
	local line
	IFS= read -r line || return 1
	line="${line#"${line%%[![:space:]]*}"}"
	[ -n "$line" ] || return 1
	DISK_DEVICE="${line%%[[:space:]]*}"
	DISK_PERCENT="$(printf '%s\n' "$line" | awk '{print $5}')"
	DISK_PERCENT="${DISK_PERCENT%\%}"
	case "$DISK_PERCENT" in
	'' | *[!0-9]*) return 1 ;;
	esac
	[ "$DISK_PERCENT" -le 100 ] || return 1
}

# Ask df about a path. Sets DISK_DEVICE and DISK_PERCENT.
disk_snapshot() {
	local row
	row="$(df -P -k "$1" 2>/dev/null | awk 'NR==2')" || return 1
	[ -n "$row" ] || return 1
	parse_df_line <<<"$row"
}

# Nearest existing ancestor of a path, so a backup volume that does not exist yet
# is still measured at the mount that will hold it.
nearest_existing_dir() {
	local path="$1"
	while [ -n "$path" ] && [ ! -d "$path" ]; do
		[ "$path" = "/" ] && break
		path="$(dirname "$path")"
	done
	[ -d "$path" ] || return 1
	printf '%s' "$path"
}

# Backup sets are named %Y%m%dT%H%M%SZ by backup.sh. Convert to epoch seconds.
# GNU date does not accept that basic form directly (it reads 20261204T031500Z as
# 2026-12-04 midnight), so the parts are spelled out explicitly.
stamp_to_epoch() {
	local stamp="$1"
	[[ "$stamp" =~ ^([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z$ ]] || return 1
	date -u -d \
		"${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-${BASH_REMATCH[3]}T${BASH_REMATCH[4]}:${BASH_REMATCH[5]}:${BASH_REMATCH[6]}Z" \
		+%s 2>/dev/null
}

# Whole hours between two epoch values. A stamp in the future (clock skew) is 0.
age_hours() {
	local then="$1" now="$2" delta
	delta=$((now - then))
	[ "$delta" -lt 0 ] && delta=0
	printf '%s' $((delta / 3600))
}

# Strictly older than the limit, so a 26 hour limit does not alert at 26h00m00s.
older_than_hours() {
	local then="$1" now="$2" limit="$3" delta
	delta=$((now - then))
	[ "$delta" -gt $((limit * 3600)) ]
}

# Off-server listing, one function so tests can replace it without rclone.
rclone_lsf() { rclone lsf "$@"; }

# Newest off-server backup set that holds a SHA256SUMS file. backup.sh writes
# SHA256SUMS before the copy, so a set without it is an interrupted copy and is
# not counted as a backup. Names sort chronologically; the first name that also
# parses as a real time is the newest set. A junk directory cannot win, and a
# directory whose time does not parse is skipped instead of alarming.
latest_offserver_backup_stamp() {
	local remote="$1" candidates stamp newest=""
	candidates="$(rclone_lsf --max-depth 2 --files-only --format "p" "$remote" 2>/dev/null |
		sed -n 's#^\([^/][^/]*\)/SHA256SUMS$#\1#p' |
		grep -E '^[0-9]{8}T[0-9]{6}Z$' |
		sort -r)" || return 1
	while IFS= read -r stamp; do
		[ -n "$stamp" ] || continue
		[ -n "$(stamp_to_epoch "$stamp")" ] || continue
		newest="$stamp"
		break
	done <<<"$candidates"
	[ -n "$newest" ] || return 1
	printf '%s' "$newest"
}

# One hash per problem set, for the "mail once" rule.
alert_hash() {
	printf '%s\n' "$@" | sha256sum | awk '{print $1}'
}

# 0 = send, 1 = this exact set of problems was already mailed.
should_notify() {
	local hash="$1" file="$2"
	[ -f "$file" ] || return 0
	[ "$(cat "$file" 2>/dev/null)" != "$hash" ]
}

mark_notified() {
	local hash="$1" file="$2"
	mkdir -p "$(dirname "$file")" 2>/dev/null || true
	if printf '%s\n' "$hash" >"$file" 2>/dev/null; then
		return 0
	fi
	log "watchdog: could not write $file; the next run will mail again"
	return 1
}

clear_notified() {
	local file="$1"
	[ -f "$file" ] || return 0
	rm -f "$file" 2>/dev/null || log "watchdog: could not remove $file"
}

# curl config values are double-quoted, so quotes and backslashes are escaped.
curl_quote() {
	printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

# "Name <addr>" becomes "addr" for the SMTP envelope. A bare address is unchanged.
mail_address_only() {
	local value="$1" addr
	addr="$(printf '%s' "$value" | sed -n 's/.*<\([^>]*\)>.*/\1/p')"
	if [ -n "$addr" ]; then
		printf '%s' "$addr"
	else
		printf '%s' "$value"
	fi
}

render_alert_subject() {
	local count="$1"
	printf '[my-tutor-os] watchdog: %s %s failed on %s' "$count" "$(check_noun "$count")" "$(hostname)"
}

check_noun() {
	if [ "$1" -eq 1 ]; then
		printf 'check'
	else
		printf 'checks'
	fi
}

# render_alert_body <time> <problem>...  (no secret is ever passed in)
render_alert_body() {
	local when="$1"
	shift
	cat <<EOF
The on-box watchdog found problems on $(hostname) at $when.

$(printf ' - %s\n' "$@")

Thresholds: disk ${WATCHDOG_DISK_WARN_PERCENT}% used, backup age limit
${WATCHDOG_BACKUP_MAX_AGE_HOURS}h, services watched: $WATCHDOG_SERVICES.

This mail is sent once per distinct problem set; a healthy run clears it.
Runbook: docs/operations/CLOUD_MVP_RUNBOOK.md, section 8.4.
EOF
}

# --- seams (replaced in tests) ----------------------------------------------

docker_available() { command -v docker >/dev/null 2>&1; }

# Container id for one service, in SERVICE_CONTAINER_ID. A compose failure (wrong
# working directory, an unreadable --env-file, a bad -f path) would otherwise look
# exactly like "no container", so the first stderr line is kept in
# SERVICE_CONTAINER_ERROR for check_services to report once.
service_container() {
	local out
	out="$(dc ps -q "$1" 2>/dev/null)"
	if [ -z "$out" ] && ! dc ps -q "$1" >/dev/null 2>&1; then
		SERVICE_CONTAINER_ERROR="$(dc ps -q "$1" 2>&1 >/dev/null | sed -n '1p')"
	fi
	SERVICE_CONTAINER_ID="$(printf '%s\n' "$out" | head -n 1)"
}

docker_state() {
	docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$1"
}

# A host may run a different compose file than compose.prod.yaml (the API-only
# market stack runs compose.market.yaml from the same directory). Set
# WATCHDOG_COMPOSE_FILE to point dc() at it; the default is common.sh's file, so
# a prod host needs no setting.
apply_compose_override() {
	[ -n "${WATCHDOG_COMPOSE_FILE:-}" ] || return 0
	[ -f "$WATCHDOG_COMPOSE_FILE" ] || fail "WATCHDOG_COMPOSE_FILE does not exist: $WATCHDOG_COMPOSE_FILE"
	# shellcheck disable=SC2034  # read by dc() in common.sh
	COMPOSE_FILE="$WATCHDOG_COMPOSE_FILE"
}

default_compose_path() {
	local root
	root="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null)"
	if [ -n "$root" ] && [ -d "$root" ]; then
		printf '%s' "$root"
	else
		printf '%s' "$DEPLOY_DIR"
	fi
}

# --- checks -----------------------------------------------------------------

# check_disk <label> <path> <limit percent>
# Appends to PROBLEMS and logs one line. A second path on a device already
# measured is skipped, so /var/lib/docker and / on one VM do not double count.
check_disk() {
	local label="$1" path="$2" limit="$3" dir
	if ! dir="$(nearest_existing_dir "$path")"; then
		PROBLEMS+=("disk $label: $path does not exist")
		log "disk $label: $path does not exist ALERT"
		return 1
	fi
	if ! disk_snapshot "$dir"; then
		PROBLEMS+=("disk $label: cannot read usage of $dir")
		log "disk $label: cannot read usage of $dir ALERT"
		return 1
	fi
	if [[ " $SEEN_DEVICES " == *" $DISK_DEVICE "* ]]; then
		log "disk $label: $dir is on $DISK_DEVICE, already measured OK (not counted twice)"
		return 0
	fi
	SEEN_DEVICES+="$DISK_DEVICE "
	if percent_at_or_above "$DISK_PERCENT" "$limit"; then
		PROBLEMS+=("disk $label: ${DISK_PERCENT}% used on $dir (limit ${limit}%)")
		log "disk $label: ${DISK_PERCENT}% used on $dir (limit ${limit}%) ALERT"
		return 1
	fi
	log "disk $label: ${DISK_PERCENT}% used on $dir (limit ${limit}%) OK"
	return 0
}

# Every watched service must be running; a service with a healthcheck must be
# healthy. "starting" is reported, not alerted.
check_services() {
	local services=() svc id state health bad=() starting=() count=0 up=0 joined
	SERVICE_CONTAINER_ERROR=""
	if ! docker_available; then
		PROBLEMS+=("services: docker is not on PATH")
		log "services: docker is not on PATH ALERT"
		return 1
	fi
	read -r -a services <<<"$WATCHDOG_SERVICES"
	for svc in "${services[@]}"; do
		count=$((count + 1))
		SERVICE_CONTAINER_ID=""
		service_container "$svc"
		id="$SERVICE_CONTAINER_ID"
		if [ -z "$id" ]; then
			bad+=("$svc: not running (no container)")
			continue
		fi
		read -r state health <<<"$(docker_state "$id")"
		if [ "$state" != "running" ]; then
			bad+=("$svc: $state")
			continue
		fi
		case "$health" in
		healthy | none) up=$((up + 1)) ;;
		starting)
			up=$((up + 1))
			starting+=("$svc")
			;;
		*)
			bad+=("$svc: running but $health")
			;;
		esac
	done
	# One compose error explains every empty answer; report it once instead of
	# listing each service as missing.
	if [ -n "$SERVICE_CONTAINER_ERROR" ]; then
		PROBLEMS+=("services: docker compose failed: $SERVICE_CONTAINER_ERROR")
		log "services: docker compose failed ($SERVICE_CONTAINER_ERROR) ALERT"
		return 1
	fi
	if [ "${#bad[@]}" -gt 0 ]; then
		for svc in "${bad[@]}"; do
			PROBLEMS+=("service $svc")
		done
		joined="$(printf '%s, ' "${bad[@]}")"
		log "services: ${#bad[@]} of $count not healthy (${joined%, }) ALERT"
		return 1
	fi
	if [ "${#starting[@]}" -gt 0 ]; then
		joined="$(printf '%s, ' "${starting[@]}")"
		log "services: $up of $count running and healthy (still starting: ${joined%, }) OK"
		return 0
	fi
	log "services: $up of $count running and healthy OK"
	return 0
}

# Newest local backup set, from entry names that carry a basic-ISO stamp. Both
# layouts work: backup.sh's <STAMP>/SHA256SUMS directories and the API-only
# host's db-<STAMP>.dump files. No rclone needed, so this still reports when
# rclone is missing.
latest_local_backup_stamp() {
	local dir="$1" name stamp newest=""
	[ -d "$dir" ] || return 1
	while IFS= read -r name; do
		[ -n "$name" ] || continue
		stamp="$(printf '%s\n' "$name" | grep -oE '[0-9]{8}T[0-9]{6}Z' | head -n 1)" || continue
		[ -n "$stamp" ] || continue
		[ -n "$(stamp_to_epoch "$stamp")" ] || continue
		if [ -z "$newest" ] || [[ "$stamp" > "$newest" ]]; then
			newest="$stamp"
		fi
	done <<<"$(ls -1A "$dir" 2>/dev/null)"
	[ -n "$newest" ] || return 1
	printf '%s' "$newest"
}

check_backup_age() {
	local remote stamp when_epoch now hours
	local local_dir local_stamp local_age local_note
	remote="${WATCHDOG_RCLONE_REMOTE:-${BACKUP_RCLONE_REMOTE:-}}"
	# A plain local path is not an off-server destination. rclone reads one, so
	# without this the age check would pass on the only machine the backup is meant
	# to survive. Treat it as unset and take the honest branch below, which names
	# the local copy and its age in the journal.
	case "$remote" in
		/* | ./* | ../*) remote="" ;;
	esac
	if [ -z "$remote" ]; then
		# Nothing off this machine is configured. Say what is true: a local copy may
		# exist, and calling it off-server would be the lie this check exists to
		# prevent. The problem text deliberately excludes the age and the stamp, so
		# the mail-once rule fires on a state change (copy appears or disappears),
		# not once an hour as the age grows. The journal line carries the detail.
		local_dir="${WATCHDOG_LOCAL_BACKUP_DIR:-${BACKUP_LOCAL_DIR:-${WATCHDOG_DISK_PATH_BACKUP:-/var/backups/my-tutor-os}}}"
		if local_stamp="$(latest_local_backup_stamp "$local_dir")"; then
			local_age="$(age_hours "$(stamp_to_epoch "$local_stamp")" "$(date -u +%s)")"
			local_note="a local copy exists under $local_dir"
			log "backup: no off-server destination configured; local copy $local_stamp is ${local_age}h old under $local_dir ALERT"
		else
			local_note="no local copy under $local_dir"
			log "backup: no off-server destination configured; no local copy found under $local_dir ALERT"
		fi
		PROBLEMS+=("backup: no off-server destination configured; $local_note")
		return 1
	fi
	if ! command -v rclone >/dev/null 2>&1; then
		PROBLEMS+=("backup: rclone is not on PATH, cannot see $remote")
		log "backup: rclone is not on PATH ALERT"
		return 1
	fi
	if ! stamp="$(latest_offserver_backup_stamp "$remote")"; then
		PROBLEMS+=("backup: no complete set (with SHA256SUMS) under $remote")
		log "backup: no complete set under $remote ALERT"
		return 1
	fi
	if ! when_epoch="$(stamp_to_epoch "$stamp")"; then
		PROBLEMS+=("backup: unreadable set name $stamp under $remote")
		log "backup: unreadable set name $stamp ALERT"
		return 1
	fi
	now="$(date -u +%s)"
	hours="$(age_hours "$when_epoch" "$now")"
	if older_than_hours "$when_epoch" "$now" "$WATCHDOG_BACKUP_MAX_AGE_HOURS"; then
		PROBLEMS+=("backup: newest off-server set $stamp is ${hours}h old (limit ${WATCHDOG_BACKUP_MAX_AGE_HOURS}h)")
		log "backup: newest set $stamp is ${hours}h old (limit ${WATCHDOG_BACKUP_MAX_AGE_HOURS}h) ALERT"
		return 1
	fi
	log "backup: newest set $stamp is ${hours}h old (limit ${WATCHDOG_BACKUP_MAX_AGE_HOURS}h) OK"
	return 0
}

# --- mail -------------------------------------------------------------------

# deliver_mail <subject> <body>
# One curl call into the existing SMTP relay. WATCHDOG_DRY_RUN=1 prints the exact
# message instead, which is how this is tested without a mail credential.
deliver_mail() {
	local subject="$1" body="$2"
	local host port from to user pass scheme msg rc=0 tls=()
	host="${PLATFORM_SMTP_HOST:-}"
	port="${PLATFORM_SMTP_PORT:-587}"
	from="${PLATFORM_SMTP_FROM:-}"
	to="${WATCHDOG_ALERT_TO:-$from}"
	user="${PLATFORM_SMTP_USERNAME:-}"
	pass="${PLATFORM_SMTP_PASSWORD:-}"

	if [ -z "$host" ]; then
		log "mail: PLATFORM_SMTP_HOST is empty; alert not sent"
		return 1
	fi
	if [ -z "$from" ]; then
		log "mail: PLATFORM_SMTP_FROM is empty; alert not sent"
		return 1
	fi
	if [ -z "$to" ]; then
		log "mail: WATCHDOG_ALERT_TO and PLATFORM_SMTP_FROM are empty; alert not sent"
		return 1
	fi

	msg="$(mktemp)"
	# Git Bash on Windows: hand the native curl a Windows path, as common.sh does
	# for the compose files. No-op on Linux.
	if command -v cygpath >/dev/null 2>&1; then
		msg="$(cygpath -m "$msg")"
	fi
	chmod 600 "$msg"
	{
		printf 'Date: %s\n' "$(LC_ALL=C date -R)"
		printf 'From: %s\n' "$from"
		printf 'To: %s\n' "$to"
		printf 'Subject: %s\n' "$subject"
		printf 'MIME-Version: 1.0\n'
		printf 'Content-Type: text/plain; charset=utf-8\n'
		printf 'Content-Transfer-Encoding: 8bit\n'
		printf '\n%s\n' "$body"
	} >"$msg"

	if [ "$WATCHDOG_DRY_RUN" = "1" ]; then
		log "mail: dry run, not sending; the message follows"
		cat "$msg"
		rm -f "$msg"
		return 0
	fi
	if ! command -v curl >/dev/null 2>&1; then
		log "mail: curl is not on PATH; alert not sent"
		rm -f "$msg"
		return 1
	fi

	scheme="smtp"
	if [ "$port" = "465" ]; then
		scheme="smtps"
	else
		tls=(--ssl-reqd)
	fi
	log "mail: sending through $host:$port ($scheme)"
	{
		if [ -n "$user" ]; then
			printf 'user = "%s:%s"\n' "$(curl_quote "$user")" "$(curl_quote "$pass")"
		fi
	} | curl --silent --show-error --max-time 30 ${tls[@]+"${tls[@]}"} \
		--url "$scheme://$host:$port" \
		--mail-from "$(mail_address_only "$from")" \
		--mail-rcpt "$(mail_address_only "$to")" \
		--upload-file "$msg" \
		--config - || rc=$?
	rm -f "$msg"
	if [ "$rc" -ne 0 ]; then
		log "mail: curl exited $rc; alert not delivered"
		return 1
	fi
	return 0
}

# --- main -------------------------------------------------------------------

main() {
	case "${1:-}" in
	-h | --help)
		usage
		exit 0
		;;
	'') ;;
	*)
		printf 'unknown argument: %s\n' "$1" >&2
		usage >&2
		exit 2
		;;
	esac

	require_cmd df
	require_cmd awk
	require_cmd sed
	require_cmd mktemp
	require_cmd sha256sum
	require_cmd date
	require_cmd hostname

	load_env
	# A watchdog must keep checking after the first failure, and must always reach
	# the summary and the mail, so errexit is off from here on.
	set +e

	WATCHDOG_DISK_WARN_PERCENT="${WATCHDOG_DISK_WARN_PERCENT:-80}"
	WATCHDOG_BACKUP_MAX_AGE_HOURS="${WATCHDOG_BACKUP_MAX_AGE_HOURS:-26}"
	WATCHDOG_SERVICES="${WATCHDOG_SERVICES:-caddy api worker postgres redis minio clamav}"
	WATCHDOG_STATE_DIR="${WATCHDOG_STATE_DIR:-/var/lib/tutor-watchdog}"
	WATCHDOG_DRY_RUN="${WATCHDOG_DRY_RUN:-0}"
	WATCHDOG_RCLONE_REMOTE="${WATCHDOG_RCLONE_REMOTE:-}"

	if ! [[ "$WATCHDOG_DISK_WARN_PERCENT" =~ ^[0-9]+$ ]] ||
		[ "$WATCHDOG_DISK_WARN_PERCENT" -lt 1 ] || [ "$WATCHDOG_DISK_WARN_PERCENT" -gt 100 ]; then
		fail "WATCHDOG_DISK_WARN_PERCENT must be a whole number from 1 to 100"
	fi
	if ! [[ "$WATCHDOG_BACKUP_MAX_AGE_HOURS" =~ ^[0-9]+$ ]] || [ "$WATCHDOG_BACKUP_MAX_AGE_HOURS" -lt 1 ]; then
		fail "WATCHDOG_BACKUP_MAX_AGE_HOURS must be a whole number of hours, 1 or more"
	fi
	case "$WATCHDOG_DRY_RUN" in
	0 | 1) ;;
	*) fail "WATCHDOG_DRY_RUN must be 0 or 1" ;;
	esac

	local compose_path backup_path state_file failed=0 count subject body hash
	compose_path="${WATCHDOG_DISK_PATH_COMPOSE:-$(default_compose_path)}"
	backup_path="${WATCHDOG_DISK_PATH_BACKUP:-${BACKUP_LOCAL_DIR:-/var/backups}}"
	state_file="$WATCHDOG_STATE_DIR/last-alert"
	PROBLEMS=()
	SEEN_DEVICES=" "

	apply_compose_override
	check_disk "compose" "$compose_path" "$WATCHDOG_DISK_WARN_PERCENT" || failed=1
	check_disk "backups" "$backup_path" "$WATCHDOG_DISK_WARN_PERCENT" || failed=1
	check_services || failed=1
	check_backup_age || failed=1

	if [ "$failed" -eq 0 ]; then
		clear_notified "$state_file"
		log "watchdog: all checks passed"
		exit 0
	fi

	count="${#PROBLEMS[@]}"
	subject="$(render_alert_subject "$count")"
	body="$(render_alert_body "$(date -u '+%Y-%m-%d %H:%M:%SZ')" "${PROBLEMS[@]}")"
	hash="$(alert_hash "${PROBLEMS[@]}")"

	if ! should_notify "$hash" "$state_file"; then
		log "watchdog: $count $(check_noun "$count") failed; the same alert was already sent, not mailing again"
		exit 1
	fi
	if deliver_mail "$subject" "$body"; then
		if [ "$WATCHDOG_DRY_RUN" = "1" ]; then
			log "watchdog: $count $(check_noun "$count") failed; dry run, state not updated"
		else
			mark_notified "$hash" "$state_file"
			log "watchdog: $count $(check_noun "$count") failed; alert sent to ${WATCHDOG_ALERT_TO:-$PLATFORM_SMTP_FROM}"
		fi
	else
		log "watchdog: $count $(check_noun "$count") failed; alert NOT sent (see the mail: line)"
	fi
	exit 1
}

# Sourced by watchdog_test.sh to exercise the functions without a run.
if [ "${WATCHDOG_LIB_ONLY:-0}" != "1" ]; then
	main "$@"
fi
