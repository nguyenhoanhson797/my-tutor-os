#!/usr/bin/env bash
# Shared helpers for the production deploy scripts. Sourced, not executed.
#
# Never print env values from these helpers. Only key names appear in output.

set -euo pipefail

# Git Bash on Windows (local rehearsal only) rewrites Unix-looking arguments
# such as /data for native executables. This is a no-op on Linux.
export MSYS_NO_PATHCONV=1
export MSYS2_ARG_CONV_EXCL='*'

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$DEPLOY_DIR/.." && pwd)"
ENV_FILE="${DEPLOY_ENV_FILE:-$DEPLOY_DIR/.env}"
COMPOSE_FILE="$DEPLOY_DIR/compose.prod.yaml"
REHEARSAL_OVERLAY_FILE="$DEPLOY_DIR/compose.rehearsal.yaml"
PROJECT_NAME="my-tutor-os-prod"

# Git Bash on Windows: hand native Docker a Windows path (C:/...). No-op on Linux.
if command -v cygpath >/dev/null 2>&1; then
	ENV_FILE="$(cygpath -m "$ENV_FILE")"
	COMPOSE_FILE="$(cygpath -m "$COMPOSE_FILE")"
	REHEARSAL_OVERLAY_FILE="$(cygpath -m "$REHEARSAL_OVERLAY_FILE")"
fi

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

require_cmd() {
	command -v "$1" >/dev/null 2>&1 || fail "missing command on PATH: $1"
}

# Load deploy/.env into the environment. Values are exported, never printed.
load_env() {
	[ -f "$ENV_FILE" ] || fail "missing $ENV_FILE (copy deploy/.env.example, then run generate-secrets.sh)"
	if [ "${DEPLOY_SKIP_MODE_CHECK:-0}" = "1" ]; then
		# Windows (Git Bash) cannot report POSIX modes. Linux always checks.
		command -v cygpath >/dev/null 2>&1 || fail "DEPLOY_SKIP_MODE_CHECK=1 is allowed only in the Windows rehearsal"
		log "WARNING: skipping the mode 600 check (Windows rehearsal only)"
	else
		local mode
		mode="$(stat -c '%a' "$ENV_FILE")"
		[ "$mode" = "600" ] || fail "$ENV_FILE must be mode 600 (found $mode)"
	fi
	local line key value
	while IFS= read -r line || [ -n "$line" ]; do
		line="${line%$'\r'}"
		case "$line" in
		'' | \#*) continue ;;
		esac
		key="${line%%=*}"
		value="${line#*=}"
		[[ "$key" =~ ^[A-Z_][A-Z0-9_]*$ ]] || fail "invalid key in $ENV_FILE"
		export "$key=$value"
	done <"$ENV_FILE"
}

# PLATFORM_AGENT_ENABLED is hard-coded in compose.prod.yaml, not in the env file.
# Enabling it needs a reviewed compose change plus the runbook section 10 gates.
# Fails closed: the agent counts as off only when at least one non-comment line in
# compose.prod.yaml names PLATFORM_AGENT_ENABLED and every such line is the literal
# PLATFORM_AGENT_ENABLED: "false". Any other line (a passthrough, "true", a missing
# line, or an unreadable file) counts as on, so the enabled-path checks apply.
# Keep the compose line literal.
agent_enabled() {
	local named literal_off
	named="$(grep -Ec '^[^#]*PLATFORM_AGENT_ENABLED' "$COMPOSE_FILE" 2>/dev/null || true)"
	literal_off="$(grep -Ec '^[[:space:]]*PLATFORM_AGENT_ENABLED:[[:space:]]*"false"[[:space:]]*$' "$COMPOSE_FILE" 2>/dev/null || true)"
	named="${named:-0}"
	literal_off="${literal_off:-0}"
	if [ "$named" -ge 1 ] && [ "$named" -eq "$literal_off" ]; then
		return 1
	fi
	return 0
}

# The API and worker read these provider keys at startup. A placeholder fails closed
# (the agent stays unconfigured), so the placeholder check skips them while the agent is off.
is_agent_provider_key() {
	case "$1" in
	PLATFORM_LLM_BASE_URL | PLATFORM_LLM_MODEL | PLATFORM_LLM_API_KEY) return 0 ;;
	*) return 1 ;;
	esac
}

# Keys that must be non-empty before the agent can be enabled (runbook section 10, gates 1 and 3).
AGENT_REQUIRED_KEYS="PLATFORM_LLM_BASE_URL PLATFORM_LLM_MODEL PLATFORM_LLM_API_KEY PLATFORM_LLM_PRICE_IN_PER_MTOK PLATFORM_LLM_PRICE_OUT_PER_MTOK"

# Keys the template leaves empty for generate-secrets.sh to fill.
GENERATED_EMPTY_KEYS="POSTGRES_PASSWORD REDIS_PASSWORD"

# Refuse to deploy while template placeholders remain. Names only, no values.
# While the agent is off, the three provider keys are skipped. The price keys are always checked.
# While the agent is on, the required agent keys must also be present and non-empty.
check_no_placeholders() {
	local line key value bad=() agent_on=0 required seen=" "
	agent_enabled && agent_on=1
	while IFS= read -r line || [ -n "$line" ]; do
		case "$line" in
		'' | \#*) continue ;;
		esac
		key="${line%%=*}"
		value="${line#*=}"
		if [ "$agent_on" -eq 1 ] && [[ " $AGENT_REQUIRED_KEYS " == *" $key "* ]]; then
			seen+="$key "
			[ -n "$value" ] || bad+=("$key (empty)")
		fi
		if is_agent_provider_key "$key" && [ "$agent_on" -eq 0 ]; then
			continue
		fi
		if [[ "$value" == *REPLACE_WITH_* || "$value" == *example.invalid* ]]; then
			bad+=("$key")
		fi
		if [ -z "$value" ] && [[ " $GENERATED_EMPTY_KEYS " == *" $key "* ]]; then
			bad+=("$key (empty)")
		fi
	done <"$ENV_FILE"
	if [ "$agent_on" -eq 1 ]; then
		for required in $AGENT_REQUIRED_KEYS; do
			[[ "$seen" == *" $required "* ]] || bad+=("$required (missing)")
		done
	fi
	if [ "${#bad[@]}" -gt 0 ]; then
		fail "placeholder or unset values remain in $ENV_FILE for: ${bad[*]}"
	fi
}

# Production means public ACME TLS. CADDY_TLS=internal marks the local rehearsal.
is_production() {
	[ "${CADDY_TLS:-}" != "internal" ]
}

# Compose wrapper with the fixed file and env file. Project name comes from the file.
# The rehearsal overlay (CA bundle for the local Mailpit STARTTLS sink) loads only when
# REHEARSAL_TLS_BUNDLE is set, and never in production mode.
dc() {
	local overlay=()
	if [ -n "${REHEARSAL_TLS_BUNDLE:-}" ]; then
		is_production && fail "REHEARSAL_TLS_BUNDLE is set but CADDY_TLS is not internal; refusing to add the rehearsal overlay"
		overlay=(-f "$REHEARSAL_OVERLAY_FILE")
	fi
	docker compose -f "$COMPOSE_FILE" ${overlay[@]+"${overlay[@]}"} --env-file "$ENV_FILE" "$@"
}

# Volume names as Compose creates them: <project>_<volume>.
prod_volume() {
	printf '%s_%s' "$PROJECT_NAME" "$1"
}
