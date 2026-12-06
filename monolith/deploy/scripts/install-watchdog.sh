#!/usr/bin/env bash
# Install the on-box watchdog on the production host: the watchdog script and the
# common.sh it sources, the README the unit's Documentation= names, and the
# tutor-watchdog service and timer. Every file is copied from this checkout, so a
# redeploy from main installs what main says.
#
# The service runs /opt/mtos/watchdog.sh with WorkingDirectory=/opt/mtos. The script
# sources common.sh from its own directory, so common.sh goes to /opt/mtos as well.
#
# Each copy is staged beside its destination and compared byte for byte with the
# repository file before anything in place is replaced, so a failed copy leaves the
# old file where it was. Then systemd re-reads its units (daemon-reload).
#
# This script enables and starts no timer. Which watchdog timer runs is an owner
# decision made at cutover: tutor-watchdog.timer and the hand-written mtos-watchdog.timer
# run the same checks every 15 minutes and share one last-alert file, so after the first
# mails a fault the second stays quiet for that same set. Only one should stay enabled;
# the owner disables mtos-watchdog.timer at cutover. The installer names that hazard when
# mtos-watchdog.timer is installed, and never acts on it.
#
# Run as root on the host: it writes /opt/mtos and /etc/systemd/system. Ownership is
# left as root's; the service still runs as mtos-oracle-deploy and nothing is chowned.
#
# Usage: see --help. The tests are watchdog_install_test.sh, which use temp
# directories only.

set -euo pipefail

UNIT=tutor-watchdog
DEST_DIR=/opt/mtos
SYSTEMD_DIR=/etc/systemd/system
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$HERE/.." && pwd)"
MODE=install
RUN_SYSTEMCTL=1
STAGED=()

usage() {
	cat <<'EOF'
Install the on-box watchdog (script, common.sh, README, tutor-watchdog service and timer)
from this checkout into the paths the host's units use.

  sudo monolith/deploy/scripts/install-watchdog.sh
  monolith/deploy/scripts/install-watchdog.sh --check

  --check            read only: report whether each installed copy is byte-identical
                     to the repository file; changes nothing
  --dest DIR         script directory (default /opt/mtos; must exist)
  --systemd-dir DIR  unit directory (default /etc/systemd/system; must exist)
  --no-systemctl     copy and compare only; skip daemon-reload (tests, dry runs)
  -h, --help         this text

Enables and starts no timer. Exit 0 when installed, or with --check when every copy
matches. Exit 1 on a failed step or a mismatch, 2 on bad arguments.
EOF
}

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
warn() { printf '[%s] WARNING: %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# One line per copy: repository file | destination | mode. The service executes the
# script, so it is 0755. common.sh is sourced and the units are read by systemd, so
# those are 0644. The README is the file the service's Documentation= names.
plan_entries() {
	printf '%s|%s|%s\n' \
		"scripts/watchdog.sh" "$DEST_DIR/watchdog.sh" 0755 \
		"scripts/common.sh" "$DEST_DIR/common.sh" 0644 \
		"scripts/README-WATCHDOG.txt" "$DEST_DIR/README-WATCHDOG.txt" 0644 \
		"systemd/$UNIT.service" "$SYSTEMD_DIR/$UNIT.service" 0644 \
		"systemd/$UNIT.timer" "$SYSTEMD_DIR/$UNIT.timer" 0644
}

parse_args() {
	while [ "$#" -gt 0 ]; do
		case "$1" in
		--check)
			MODE=check
			shift
			;;
		--dest)
			DEST_DIR="${2:?--dest needs a directory}"
			shift 2
			;;
		--systemd-dir)
			SYSTEMD_DIR="${2:?--systemd-dir needs a directory}"
			shift 2
			;;
		--no-systemctl)
			RUN_SYSTEMCTL=0
			shift
			;;
		-h | --help)
			usage
			exit 0
			;;
		*)
			printf 'unknown argument: %s\n' "$1" >&2
			usage >&2
			exit 2
			;;
		esac
	done
}

# Every repository file the plan names must exist before anything is copied.
check_sources() {
	local rel _dst _mode
	while IFS='|' read -r rel _dst _mode; do
		[ -f "$DEPLOY_DIR/$rel" ] || fail "repository file is missing: $DEPLOY_DIR/$rel"
	done < <(plan_entries)
}

# Install mode needs both directories to exist already. Nothing is created, so a
# typo in --dest cannot grow a new directory tree under /opt.
check_destinations() {
	[ -d "$DEST_DIR" ] || fail "$DEST_DIR does not exist; nothing was copied"
	[ -d "$SYSTEMD_DIR" ] || fail "$SYSTEMD_DIR does not exist; nothing was copied"
}

# mtos-watchdog.timer is the hand-written unit the host runs today. Copying the
# tutor-watchdog files beside it starts nothing; enabling both timers runs two
# watchdogs, so the warning names that and leaves the choice to the owner.
warn_running_timer() {
	if [ -e "$SYSTEMD_DIR/mtos-watchdog.timer" ]; then
		warn "$SYSTEMD_DIR/mtos-watchdog.timer is installed. Enabling $UNIT.timer beside it runs two watchdogs on the same checks, sharing one last-alert file. Only one should stay enabled. The owner disables mtos-watchdog.timer at cutover; this script does not make that choice."
	fi
}

# --check: compare every installed copy with its repository file. Read only.
compare_all() {
	local rel dst _mode bad=0
	while IFS='|' read -r rel dst _mode; do
		if [ -f "$dst" ] && cmp -s "$DEPLOY_DIR/$rel" "$dst"; then
			log "ok: $dst is byte-identical to $rel"
		else
			log "DIFFERS: $dst is missing or not byte-identical to $rel"
			bad=1
		fi
	done < <(plan_entries)
	return "$bad"
}

discard_staged() {
	local pair
	for pair in ${STAGED[@]+"${STAGED[@]}"}; do
		rm -f "${pair%%|*}"
	done
	STAGED=()
}

# Copy each file to a temp name in its destination directory, set its mode, and
# compare the temp file with the repository file. Nothing in place changes here.
stage_all() {
	local rel dst mode tmp
	while IFS='|' read -r rel dst mode; do
		if ! tmp="$(mktemp "$(dirname "$dst")/.$(basename "$dst").XXXXXX")"; then
			discard_staged
			fail "cannot stage a copy beside $dst (run with sudo?); nothing was replaced"
		fi
		STAGED+=("$tmp|$dst")
		if ! cp "$DEPLOY_DIR/$rel" "$tmp" || ! chmod "$mode" "$tmp" || ! cmp -s "$DEPLOY_DIR/$rel" "$tmp"; then
			discard_staged
			fail "staged copy of $rel does not match the repository file; nothing was replaced"
		fi
		log "staged: $rel for $dst"
	done < <(plan_entries)
}

# Move the verified copies into place. Each move is a rename inside one directory,
# so it replaces the old file in a single step.
commit_all() {
	local pair tmp dst
	for pair in ${STAGED[@]+"${STAGED[@]}"}; do
		tmp="${pair%%|*}"
		dst="${pair#*|}"
		if ! mv -f "$tmp" "$dst"; then
			discard_staged
			fail "could not move the copy into $dst; files moved before it are already replaced, so run the installer again"
		fi
		log "installed: $dst"
	done
	STAGED=()
}

# daemon-reload re-reads the unit files. It starts, stops and enables nothing.
reload_systemd() {
	command -v systemctl >/dev/null 2>&1 \
		|| fail "systemctl is not on PATH; the copies are installed, so run systemctl daemon-reload by hand"
	systemctl daemon-reload || fail "systemctl daemon-reload failed; the copies are installed"
	log "systemd: daemon-reload done; no timer was enabled, started or restarted"
}

main() {
	parse_args "$@"
	check_sources
	warn_running_timer
	if [ "$MODE" = check ]; then
		if compare_all; then
			log "all installed copies match the repository"
			exit 0
		fi
		log "installed copies differ from the repository; run the installer to replace them"
		exit 1
	fi
	check_destinations
	stage_all
	commit_all
	compare_all || fail "a copy does not match the repository after the move"
	if [ "$RUN_SYSTEMCTL" = 1 ]; then
		reload_systemd
	else
		log "systemd: not touched (--no-systemctl)"
	fi
	log "watchdog copies installed from $DEPLOY_DIR; enabling a timer is the owner's cutover step"
}

# Sourced by watchdog_install_test.sh to exercise plan_entries without a copy.
if [ "${INSTALL_LIB_ONLY:-0}" != "1" ]; then
	main "$@"
fi
