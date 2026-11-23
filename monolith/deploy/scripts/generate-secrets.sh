#!/usr/bin/env bash
# Create deploy/.env from the template and fill generated secrets.
#
# Only values still equal to REPLACE_WITH_GENERATED_SECRET or
# REPLACE_WITH_GENERATED_USER, and an empty POSTGRES_PASSWORD or REDIS_PASSWORD,
# are changed. Existing values are never replaced,
# so the script is safe to run again. Owner-supplied values (SMTP, Google,
# Turnstile, backups) are left as placeholders for the owner to fill.
#
# Nothing generated is printed. Output reports counts and key names only.
#
# Usage: deploy/scripts/generate-secrets.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${DEPLOY_ENV_FILE:-$DEPLOY_DIR/.env}"
TEMPLATE="$DEPLOY_DIR/.env.example"

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || fail "openssl is required"

umask 077

if [ ! -f "$ENV_FILE" ]; then
	[ -f "$TEMPLATE" ] || fail "missing template $TEMPLATE"
	cp "$TEMPLATE" "$ENV_FILE"
	printf 'Created %s from the template.\n' "$ENV_FILE"
fi
chmod 600 "$ENV_FILE" 2>/dev/null || true

TMP_FILE="$(mktemp "$DEPLOY_DIR/.env.XXXXXX")"
trap 'rm -f "$TMP_FILE"' EXIT

generated=()
while IFS= read -r line || [ -n "$line" ]; do
	key="${line%%=*}"
	value="${line#*=}"
	case "$line" in
	*=REPLACE_WITH_GENERATED_SECRET)
		printf '%s=%s\n' "$key" "$(openssl rand -hex 32)" >>"$TMP_FILE"
		generated+=("$key")
		;;
	*=REPLACE_WITH_GENERATED_USER)
		printf '%s=%s\n' "$key" "tutor-$(openssl rand -hex 6)" >>"$TMP_FILE"
		generated+=("$key")
		;;
	POSTGRES_PASSWORD= | REDIS_PASSWORD=)
		printf '%s=%s\n' "$key" "$(openssl rand -hex 32)" >>"$TMP_FILE"
		generated+=("$key")
		;;
	*)
		printf '%s\n' "$line" >>"$TMP_FILE"
		;;
	esac
done <"$ENV_FILE"

if [ "${#generated[@]}" -gt 0 ]; then
	chmod 600 "$TMP_FILE"
	mv -f "$TMP_FILE" "$ENV_FILE"
	trap - EXIT
	chmod 600 "$ENV_FILE"
fi

printf 'Generated %d value(s): %s\n' "${#generated[@]}" "${generated[*]:-none}"
printf 'Still to fill by the owner (names only): '
grep -E '=REPLACE_WITH_' "$ENV_FILE" | cut -d= -f1 | paste -sd ' ' - || true
printf 'Mode of %s: ' "$ENV_FILE"
stat -c '%a' "$ENV_FILE" 2>/dev/null || printf 'unknown (non-POSIX stat)\n'
