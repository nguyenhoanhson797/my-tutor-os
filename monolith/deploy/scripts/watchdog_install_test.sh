#!/usr/bin/env bash
# Tests for the tutor-watchdog units and install-watchdog.sh: the unit directives and
# the eight Environment lines of the live mtos-watchdog unit, the install paths and
# modes, the staged copy with its byte compare, --check, the one systemctl call the
# installer makes, and that each deploy script runs the installer after the stack is up.
# Nothing is installed on this machine. Every copy goes to a temp root,
# and systemctl is a logging stub on PATH, so there is no sudo, no real systemd and no
# write under /opt or /etc.
#
# Usage: bash monolith/deploy/scripts/watchdog_install_test.sh
# Exit 0 when every assertion passes, 1 otherwise.
#
# SC2034/SC2329 are disabled for the whole file: the globals and the stub functions
# are read by install-watchdog.sh, not from here.
# shellcheck disable=SC2034,SC2329

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY="$(cd "$HERE/.." && pwd)"
SERVICE="$DEPLOY/systemd/tutor-watchdog.service"
TIMER="$DEPLOY/systemd/tutor-watchdog.timer"
INSTALL="$HERE/install-watchdog.sh"

INSTALL_LIB_ONLY=1
# shellcheck source=install-watchdog.sh
# shellcheck disable=SC1091  # resolved from this file's directory
. "$INSTALL"
unset INSTALL_LIB_ONLY
# install-watchdog.sh turns on errexit; assertions are allowed to fail.
set +e

PASSES=0
FAILURES=0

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
ROOT="$TMP/root"
BIN="$TMP/bin"
CALLS="$TMP/systemctl.calls"
SCRIPT_DST="$ROOT/opt/mtos"
UNIT_DST="$ROOT/etc/systemd/system"
INSTALL_ARGS=(--dest "$SCRIPT_DST" --systemd-dir "$UNIT_DST")
mkdir -p "$BIN" "$SCRIPT_DST" "$UNIT_DST"

# A systemctl that only records its arguments and succeeds. The real one is never run.
cat >"$BIN/systemctl" <<EOF
#!/usr/bin/env bash
echo "\$*" >>"$CALLS"
EOF
chmod +x "$BIN/systemctl"

run_installer() { PATH="$BIN:$PATH" bash "$INSTALL" "$@"; }

# Names in a directory, dotfiles included, on one line, so a staging file that a
# failed install left behind would show up in the comparison.
names_in() {
	local f
	(
		export LC_ALL=C
		for f in "$1"/* "$1"/.[!.]*; do
			[ -e "$f" ] && printf '%s ' "${f##*/}"
		done
	)
	return 0
}

echo '# unit files under the repository names (the owner decides the names at cutover)'
assert_yes "the service unit is systemd/tutor-watchdog.service" test -f "$SERVICE"
assert_yes "the timer unit is systemd/tutor-watchdog.timer" test -f "$TIMER"
assert_no "no mtos-watchdog unit file is in the repository" test -e "$DEPLOY/systemd/mtos-watchdog.service"

echo '# service: every directive, in order, as the live mtos-watchdog unit runs it'
cat >"$TMP/service.expected" <<'EOF'
[Unit]
Description=MyTutorOS on-box watchdog (disk, containers, backup age)
Documentation=file:///opt/mtos/README-WATCHDOG.txt
Wants=docker.service
After=docker.service network-online.target
[Service]
Type=oneshot
User=mtos-oracle-deploy
Group=mtos-oracle-deploy
WorkingDirectory=/opt/mtos
StateDirectory=mtos-watchdog
StateDirectoryMode=0700
Environment=DEPLOY_DIR=/opt/mtos
Environment=DEPLOY_ENV_FILE=/opt/mtos/.env
Environment=WATCHDOG_COMPOSE_FILE=/opt/mtos/compose.market.yaml
Environment=WATCHDOG_STATE_DIR=/var/lib/mtos-watchdog
Environment="WATCHDOG_SERVICES=caddy api postgres redis"
Environment=WATCHDOG_DISK_PATH_BACKUP=/opt/mtos/backup
Environment=WATCHDOG_BACKUP_MAX_AGE_HOURS=26
Environment=WATCHDOG_ALERT_TO=support@mytutoros.com
TimeoutStartSec=300
Nice=10
SuccessExitStatus=1
ExecStart=/opt/mtos/watchdog.sh
EOF
assert_eq "$(grep -v -e '^#' -e '^$' "$SERVICE")" "$(cat "$TMP/service.expected")" \
	"service: the directives are exactly the live unit's, in the same order"
assert_eq "$(grep -c '^Environment=' "$SERVICE")" "8" \
	"service: exactly eight Environment= lines"
assert_yes "service: ExecStart runs the script the installer writes" \
	grep -qxF "ExecStart=$DEST_DIR/watchdog.sh" "$SERVICE"
assert_yes "service: WorkingDirectory is the directory the installer writes to" \
	grep -qxF "WorkingDirectory=$DEST_DIR" "$SERVICE"

echo '# timer: schedule and directives, exact'
cat >"$TMP/timer.expected" <<'EOF'
[Unit]
Description=Run the MyTutorOS on-box watchdog every 15 minutes
[Timer]
OnCalendar=*:0/15
Persistent=true
RandomizedDelaySec=60
[Install]
WantedBy=timers.target
EOF
assert_eq "$(grep -v -e '^#' -e '^$' "$TIMER")" "$(cat "$TMP/timer.expected")" \
	"timer: schedule and directives are exactly the live timer's, in the same order"

echo '# install plan: where each copy goes, and its mode'
assert_eq "$(plan_entries)" "$(printf '%s\n' \
	'scripts/watchdog.sh|/opt/mtos/watchdog.sh|0755' \
	'scripts/common.sh|/opt/mtos/common.sh|0644' \
	'scripts/README-WATCHDOG.txt|/opt/mtos/README-WATCHDOG.txt|0644' \
	'systemd/tutor-watchdog.service|/etc/systemd/system/tutor-watchdog.service|0644' \
	'systemd/tutor-watchdog.timer|/etc/systemd/system/tutor-watchdog.timer|0644')" \
	"the default copies go to /opt/mtos and /etc/systemd/system, with these modes"
assert_yes "the plan ships README-WATCHDOG.txt to /opt/mtos" \
	grep -qxF 'scripts/README-WATCHDOG.txt|/opt/mtos/README-WATCHDOG.txt|0644' <(plan_entries)
assert_yes "the plan's README path matches the unit's Documentation= (file:///opt/mtos/README-WATCHDOG.txt)" \
	grep -qxF "Documentation=file://$DEST_DIR/README-WATCHDOG.txt" "$SERVICE"

echo '# staged install into a temp root, systemctl not called'
run_installer "${INSTALL_ARGS[@]}" --no-systemctl >"$TMP/install1.out" 2>&1
assert_eq "$?" "0" "install with --no-systemctl exits 0"
assert_yes "watchdog.sh is byte-identical to the repository copy" \
	cmp -s "$DEPLOY/scripts/watchdog.sh" "$SCRIPT_DST/watchdog.sh"
assert_yes "common.sh is byte-identical to the repository copy" \
	cmp -s "$DEPLOY/scripts/common.sh" "$SCRIPT_DST/common.sh"
assert_yes "README-WATCHDOG.txt is byte-identical to the repository copy" \
	cmp -s "$DEPLOY/scripts/README-WATCHDOG.txt" "$SCRIPT_DST/README-WATCHDOG.txt"
assert_yes "the service unit is byte-identical to the repository copy" \
	cmp -s "$SERVICE" "$UNIT_DST/tutor-watchdog.service"
assert_yes "the timer unit is byte-identical to the repository copy" \
	cmp -s "$TIMER" "$UNIT_DST/tutor-watchdog.timer"
assert_yes "watchdog.sh is executable" test -x "$SCRIPT_DST/watchdog.sh"
assert_no "the units are not executable" test -x "$UNIT_DST/tutor-watchdog.service"
assert_eq "$(names_in "$SCRIPT_DST")" "README-WATCHDOG.txt common.sh watchdog.sh " \
	"the script directory holds the three copies and no staging file"
assert_eq "$(names_in "$UNIT_DST")" "tutor-watchdog.service tutor-watchdog.timer " \
	"the unit directory holds the two units and no staging file"
assert_no "--no-systemctl made no systemctl call" test -e "$CALLS"

echo '# systemd: daemon-reload is the only call; no timer is enabled, started or restarted'
run_installer "${INSTALL_ARGS[@]}" >"$TMP/install2.out" 2>&1
assert_eq "$?" "0" "a reinstall with systemctl exits 0"
assert_eq "$(cat "$CALLS")" "daemon-reload" \
	"the only systemctl call is daemon-reload"
: >"$CALLS"
printf '[Timer]\nOnCalendar=hourly\n' >"$UNIT_DST/tutor-watchdog.timer"
run_installer "${INSTALL_ARGS[@]}" >"$TMP/install3.out" 2>&1
assert_eq "$?" "0" "a reinstall over an edited timer exits 0"
assert_eq "$(cat "$CALLS")" "daemon-reload" \
	"an edited timer is replaced, and still not enabled, started or restarted"
assert_yes "the edited timer was replaced with the repository copy" \
	cmp -s "$TIMER" "$UNIT_DST/tutor-watchdog.timer"

echo '# --check: compares, changes nothing'
: >"$CALLS"
run_installer --check "${INSTALL_ARGS[@]}" >"$TMP/check1.out" 2>&1
assert_eq "$?" "0" "--check passes on the installed copies"
assert_no "--check made no systemctl call" test -s "$CALLS"
printf '# edited on the host\n' >>"$SCRIPT_DST/watchdog.sh"
run_installer --check "${INSTALL_ARGS[@]}" >"$TMP/check2.out" 2>&1
assert_eq "$?" "1" "--check fails when the installed script was edited"
assert_yes "the report names the edited copy" \
	grep -q 'DIFFERS: .*watchdog\.sh is missing or not byte-identical' "$TMP/check2.out"
run_installer "${INSTALL_ARGS[@]}" --no-systemctl >"$TMP/install4.out" 2>&1
assert_yes "a reinstall puts the repository copy back" \
	cmp -s "$DEPLOY/scripts/watchdog.sh" "$SCRIPT_DST/watchdog.sh"

echo '# refusals: nothing is created or replaced'
run_installer --dest "$TMP/absent" --systemd-dir "$UNIT_DST" --no-systemctl >"$TMP/absent.out" 2>&1
assert_eq "$?" "1" "a missing destination directory is refused"
assert_no "and no directory is created for it" test -e "$TMP/absent"
run_installer --bogus >/dev/null 2>&1
assert_eq "$?" "2" "an unknown argument exits 2"
run_installer --help >"$TMP/help.out" 2>&1
assert_eq "$?" "0" "--help exits 0"
assert_yes "--help names the read-only check" grep -q -- '--check' "$TMP/help.out"

echo '# a running mtos-watchdog.timer is named as a two-watchdog hazard, not acted on'
printf '[Timer]\n' >"$UNIT_DST/mtos-watchdog.timer"
run_installer --check "${INSTALL_ARGS[@]}" >"$TMP/mtos.out" 2>&1
assert_yes "the installed mtos-watchdog.timer is named in a warning" \
	grep -q 'mtos-watchdog.timer is installed. Enabling tutor-watchdog.timer beside it runs two watchdogs' "$TMP/mtos.out"
assert_yes "the mtos-watchdog.timer file is left in place" test -f "$UNIT_DST/mtos-watchdog.timer"
assert_no "and no systemctl call was made for it" test -s "$CALLS"
rm -f "$UNIT_DST/mtos-watchdog.timer"

echo '# deploy path: each deploy script runs the installer after the stack is up; nothing enables a timer'
DEPLOY_SH="$HERE/deploy.sh"
UP_MARKET_SH="$HERE/up-market.sh"
line_of() { grep -n -- "$2" "$1" | sed -n '1s/:.*//p'; }
assert_yes "deploy.sh calls install-watchdog.sh" grep -q 'scripts/install-watchdog.sh' "$DEPLOY_SH"
assert_yes "up-market.sh calls install-watchdog.sh" grep -q 'scripts/install-watchdog.sh' "$UP_MARKET_SH"
assert_yes "deploy.sh runs the installer after its final up" \
	test "$(line_of "$DEPLOY_SH" 'scripts/install-watchdog.sh')" -gt "$(line_of "$DEPLOY_SH" 'dc up -d --wait --wait-timeout 600$')"
assert_yes "up-market.sh runs the installer after its final up" \
	test "$(line_of "$UP_MARKET_SH" 'scripts/install-watchdog.sh')" -gt "$(line_of "$UP_MARKET_SH" 'up -d --wait --wait-timeout 600$')"
assert_no "no script enables, starts, restarts, stops or disables a unit (the installer and both deploy scripts)" \
	grep -qE '^[^#]*systemctl (enable|start|restart|stop|disable)' "$DEPLOY_SH" "$UP_MARKET_SH" "$INSTALL"

echo
if [ "$FAILURES" -eq 0 ]; then
	printf '%s passed\n' "$PASSES"
	exit 0
fi
printf '%s passed, %s failed\n' "$PASSES" "$FAILURES"
exit 1
