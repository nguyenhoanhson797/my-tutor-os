#!/usr/bin/env bash
# Post-cutover check for the Vietnam VPS: run it on the host after the switch.
#
# Checks, one PASS or FAIL line each:
#   - the env file and the compose and Caddy files are readable
#   - outbound connections are listed with their peer addresses (informational)
#   - every hostname in the env file, compose file and Caddyfile is on the local
#     allowlist below (no geolocation lookup; the list is the decision)
#   - mail goes through the Vietnamese SMTP host, from the Vietnamese sending
#     domain, and Brevo is gone
#   - PUBLIC_HOST and LANDING_HOST resolve to the Vietnamese VPS address
#   - sign-up is effectively invite_only with no challenge; Turnstile keys empty
#
# Reads the env file for values, never prints them. Prints only hostnames, IPs
# and peer addresses. Exits 1 when any check fails, 0 when all pass.
#
# Usage: deploy/vn/verify-no-foreign.sh [-h]
#   ENV_FILE=...      default /opt/mtos/monolith/deploy/.env
#   DEPLOY_DIR=...    default /opt/mtos/monolith/deploy

set -euo pipefail

# ---- Set these to the values in the runbook before a real run. -------------
VN_PUBLIC_IP="REPLACE_WITH_VPS_PUBLIC_IPV4"
VN_SMTP_HOST="REPLACE_WITH_VN_SMTP_HOST"
VN_MAIL_DOMAIN="REPLACE_WITH_VN_SENDING_DOMAIN"
# Foreign hosts the owner accepted, with a disclosure. Google sign-in stays
# (docs/deploy/vietnam-vps-migration.md, Phase 6). Anything else foreign fails.
DISCLOSED_HOSTS=(accounts.google.com oauth2.googleapis.com googleusercontent.com)
# ----------------------------------------------------------------------------

ENV_FILE="${ENV_FILE:-/opt/mtos/monolith/deploy/.env}"
DEPLOY_DIR="${DEPLOY_DIR:-/opt/mtos/monolith/deploy}"
COMPOSE_FILE="$DEPLOY_DIR/compose.market.yaml"
CADDY_FILE="$DEPLOY_DIR/Caddyfile"

FAILS=0
ALLOWED_HOSTS=()

usage() {
	cat <<'EOF'
Usage: deploy/vn/verify-no-foreign.sh [-h]

Run on the VPS after cutover. Set ENV_FILE and DEPLOY_DIR to override the
defaults. Set the VN_* values at the top of the script first.
EOF
}

pass() { printf 'PASS: %s\n' "$1"; }
fail() {
	printf 'FAIL: %s\n' "$1"
	FAILS=$((FAILS + 1))
}

is_placeholder() {
	[[ "$1" == *REPLACE_WITH_* ]]
}

# env_value KEY: the value of KEY in ENV_FILE, quotes and CR removed. Empty when unset.
env_value() {
	[ -r "$ENV_FILE" ] || return 0
	sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d "\"'\r"
}

check_files() {
	local f
	for f in "$ENV_FILE" "$COMPOSE_FILE" "$CADDY_FILE"; do
		if [ -r "$f" ]; then
			pass "readable: $f"
		else
			fail "not readable: $f"
		fi
	done
}

check_connections() {
	if ! command -v ss >/dev/null 2>&1; then
		fail "outbound connections: ss is not installed"
		return
	fi
	local peers
	if ! peers="$(ss -Htn state established 2>/dev/null)"; then
		fail "outbound connections: ss failed"
		return
	fi
	local count=0 line
	while IFS= read -r line; do
		[ -n "$line" ] || continue
		count=$((count + 1))
		printf '   outbound peer: %s\n' "$line"
	done < <(printf '%s\n' "$peers" | awk '$3 !~ /:(22|80|443)$/ && $4 !~ /^(127\.|\[::1\])/ {print $4}' | sort -u)
	pass "outbound connections listed ($count peers, see above)"
}

# The owner's own hosts (from the env file, so they follow the domain) plus the
# Vietnamese SMTP host from the script. The SMTP host is never taken from the env
# file: a foreign host there must fail the allowlist check, not extend it.
load_allowlist() {
	local public_host landing_host
	public_host="$(env_value PUBLIC_HOST)"
	landing_host="$(env_value LANDING_HOST)"
	[ -n "$public_host" ] && ALLOWED_HOSTS+=("$public_host")
	[ -n "$landing_host" ] && ALLOWED_HOSTS+=("$landing_host")
	if ! is_placeholder "$VN_SMTP_HOST"; then
		ALLOWED_HOSTS+=("$VN_SMTP_HOST")
	fi
	return 0
}

# Every hostname in the env file (*_HOST keys and http(s) URLs), the compose file
# and the Caddyfile. Userinfo and credentials are never matched. Caddyfile CSP
# lines are skipped: a CSP string names origins it permits, it does not contact
# them, so a permitted origin there is not a connection.
collect_hosts() {
	local f
	for f in "$ENV_FILE" "$COMPOSE_FILE" "$CADDY_FILE"; do
		[ -r "$f" ] || continue
		if [ "$f" = "$CADDY_FILE" ]; then
			grep -v 'Content-Security-Policy' "$f" | grep -Eo 'https?://[A-Za-z0-9.*-]+' | sed -E 's#^https?://##' || true
			continue
		fi
		grep -Eo 'https?://[A-Za-z0-9.*-]+' "$f" | sed -E 's#^https?://##' || true
		if [ "$f" = "$ENV_FILE" ]; then
			grep -E '^[A-Za-z_]*_HOST=' "$f" | sed -E 's/^[^=]*=//' | tr -d "\"'\r" || true
		fi
	done \
		| sed -E 's/^\*\.//' | tr '[:upper:]' '[:lower:]' \
		| grep -E '^[a-z0-9-]+(\.[a-z0-9-]+)+$' \
		| grep -Ev '^[0-9.]+$' \
		| sort -u || true
}

# 0 when HOST is an allowed own host or an accepted disclosed host (exact or subdomain).
host_allowed() {
	local host="$1" entry
	for entry in ${ALLOWED_HOSTS[@]+"${ALLOWED_HOSTS[@]}"} "${DISCLOSED_HOSTS[@]}"; do
		if [ "$host" = "$entry" ] || [ "${host%."$entry"}" != "$host" ]; then
			return 0
		fi
	done
	return 1
}

check_hosts() {
	local outside="" host
	while IFS= read -r host; do
		[ -n "$host" ] || continue
		host_allowed "$host" || outside="$outside $host"
	done < <(collect_hosts)
	if [ -z "$outside" ]; then
		pass "hosts in env, compose and Caddyfile are on the allowlist"
	else
		fail "hosts outside the allowlist:$outside"
	fi
}

check_mail() {
	local smtp_host smtp_from
	if is_placeholder "$VN_SMTP_HOST" || is_placeholder "$VN_MAIL_DOMAIN"; then
		fail "mail: VN_SMTP_HOST or VN_MAIL_DOMAIN is still a placeholder in the script"
		return
	fi
	smtp_host="$(env_value PLATFORM_SMTP_HOST)"
	if [ "$smtp_host" = "$VN_SMTP_HOST" ]; then
		pass "mail: PLATFORM_SMTP_HOST is the Vietnamese SMTP host"
	else
		fail "mail: PLATFORM_SMTP_HOST is not the Vietnamese SMTP host"
	fi
	smtp_from="$(env_value PLATFORM_SMTP_FROM)"
	if [[ "$smtp_from" == *"@$VN_MAIL_DOMAIN" || "$smtp_from" == *"@$VN_MAIL_DOMAIN>" ]]; then
		pass "mail: PLATFORM_SMTP_FROM uses the Vietnamese sending domain"
	else
		fail "mail: PLATFORM_SMTP_FROM does not use the Vietnamese sending domain"
	fi
	if grep -qi 'brevo' "$ENV_FILE" "$COMPOSE_FILE" 2>/dev/null; then
		fail "mail: Brevo is still referenced in the env file or compose file"
	else
		pass "mail: no Brevo reference in the env file or compose file"
	fi
}

resolves_to() {
	local got=""
	got="$(getent ahostsv4 "$1" 2>/dev/null | awk '{print $1}' | sort -u | paste -sd, - || true)"
	[ "$got" = "$2" ]
}

check_dns() {
	if is_placeholder "$VN_PUBLIC_IP"; then
		fail "dns: VN_PUBLIC_IP is still a placeholder in the script"
		return
	fi
	local public_host landing_host
	public_host="$(env_value PUBLIC_HOST)"
	landing_host="$(env_value LANDING_HOST)"
	if [ -n "$public_host" ] && resolves_to "$public_host" "$VN_PUBLIC_IP"; then
		pass "dns: PUBLIC_HOST resolves to the Vietnamese VPS address"
	else
		fail "dns: PUBLIC_HOST does not resolve to $VN_PUBLIC_IP from this host"
	fi
	if [ -n "$landing_host" ] && resolves_to "$landing_host" "$VN_PUBLIC_IP" \
		&& resolves_to "www.$landing_host" "$VN_PUBLIC_IP"; then
		pass "dns: LANDING_HOST and www resolve to the Vietnamese VPS address"
	else
		fail "dns: LANDING_HOST or www does not resolve to $VN_PUBLIC_IP from this host"
	fi
}

# Effective sign-up settings. Compose supplies the same defaults when a key is
# unset (PLATFORM_SIGNUP_MODE=invite_only, PLATFORM_SIGNUP_CHALLENGE=off), so an
# empty value resolves to those. deploy.sh requires a challenge only for open
# sign-up; invite_only needs none, and the allowlist is the gate.
check_signup() {
	local mode challenge site_key secret
	mode="$(env_value PLATFORM_SIGNUP_MODE)"
	mode="${mode:-invite_only}"
	if [ "$mode" = "invite_only" ]; then
		pass "signup: PLATFORM_SIGNUP_MODE is invite_only"
	else
		fail "signup: PLATFORM_SIGNUP_MODE is '$mode', must be invite_only"
	fi
	challenge="$(env_value PLATFORM_SIGNUP_CHALLENGE)"
	challenge="${challenge:-off}"
	if [ "$challenge" != "turnstile" ]; then
		pass "signup: PLATFORM_SIGNUP_CHALLENGE is not turnstile (effective: $challenge)"
	else
		fail "signup: PLATFORM_SIGNUP_CHALLENGE is turnstile"
	fi
	site_key="$(env_value NEXT_PUBLIC_TURNSTILE_SITE_KEY)"
	if [ -z "$site_key" ]; then
		pass "signup: NEXT_PUBLIC_TURNSTILE_SITE_KEY is empty"
	else
		fail "signup: NEXT_PUBLIC_TURNSTILE_SITE_KEY is set"
	fi
	secret="$(env_value PLATFORM_TURNSTILE_SECRET_KEY)"
	if [ -z "$secret" ]; then
		pass "signup: PLATFORM_TURNSTILE_SECRET_KEY is empty"
	else
		fail "signup: PLATFORM_TURNSTILE_SECRET_KEY is set"
	fi
}

main() {
	while [ "$#" -gt 0 ]; do
		case "$1" in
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

	check_files
	if [ "$FAILS" -gt 0 ]; then
		printf 'RESULT: %s check(s) failed; the env-based checks need a readable env file\n' "$FAILS"
		exit 1
	fi
	load_allowlist
	check_connections
	check_hosts
	check_mail
	check_dns
	check_signup

	if [ "$FAILS" -gt 0 ]; then
		printf 'RESULT: %s check(s) failed\n' "$FAILS"
		exit 1
	fi
	printf 'RESULT: all checks passed\n'
}

main "$@"
