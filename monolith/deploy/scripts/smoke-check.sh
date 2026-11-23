#!/usr/bin/env bash
# Read-only smoke check for a running My Tutor OS edge (Caddy and the product web app).
# Sends GET requests only, never follows redirects, and never sends credentials.
# Prints PASS or FAIL for each check and exits 1 if any check fails.
#
# Usage: deploy/scripts/smoke-check.sh <base-url>
#   e.g. deploy/scripts/smoke-check.sh https://localhost
# Set SMOKE_INSECURE=1 only for the local rehearsal CA (CADDY_TLS=internal). Never in production.
#
# Expected values come from deploy/Caddyfile (headers and routes) and from the
# product-only web policy in application/web/lib/proxy-policy.ts. Keep this file in
# step with both when either changes.

set -uo pipefail

usage() {
	printf 'usage: %s <base-url>\n' "$0" >&2
	exit 2
}

[ "$#" -eq 1 ] || usage
BASE="${1%/}"
case "$BASE" in
https://* | http://localhost* | http://127.0.0.1*) ;;
*)
	printf 'ERROR: base URL must start with https:// (plain http is allowed only for loopback)\n' >&2
	exit 2
	;;
esac

command -v curl >/dev/null 2>&1 || {
	printf 'ERROR: curl is required\n' >&2
	exit 2
}

CURL_ARGS=(--silent --show-error --max-time 20)
if [ "${SMOKE_INSECURE:-0}" = "1" ]; then
	CURL_ARGS+=(-k)
fi

PASSES=0
FAILURES=0

report() { # status name detail
	if [ "$1" = PASS ]; then
		PASSES=$((PASSES + 1))
	else
		FAILURES=$((FAILURES + 1))
	fi
	if [ -n "${3:-}" ]; then
		printf '%s  %s  (%s)\n' "$1" "$2" "$3"
	else
		printf '%s  %s\n' "$1" "$2"
	fi
}

status_of() { # url -> HTTP status code, 000 when the request fails
	local code
	code="$(curl "${CURL_ARGS[@]}" --output /dev/null --write-out '%{http_code}' --max-redirs 0 "$1" 2>/dev/null || true)"
	printf '%s' "${code:-000}"
}

headers_of() { # url -> response headers, CR stripped
	curl "${CURL_ARGS[@]}" --output /dev/null --dump-header - --max-redirs 0 "$1" 2>/dev/null | tr -d '\r' || true
}

header_value() { # headers name -> value of the header, empty when absent
	printf '%s\n' "$1" | awk -v want="$(printf '%s' "$2" | tr 'A-Z' 'a-z')" '
		{
			key = $0
			sub(/:.*/, "", key)
			if (tolower(key) == want) {
				sub(/^[^:]*:[ \t]*/, "")
				value = $0
			}
		}
		END { printf "%s", value }'
}

expect_status() { # name url expected-code
	local got
	got="$(status_of "$2")"
	if [ "$got" = "$3" ]; then
		report PASS "$1" "$got"
	else
		report FAIL "$1" "expected $3, got $got"
	fi
}

expect_redirect() { # name url expected-code expected-path
	local hdr code loc
	hdr="$(headers_of "$2")"
	code="$(printf '%s\n' "$hdr" | awk 'NR == 1 { print $2 }')"
	loc="$(header_value "$hdr" location)"
	if [ "$code" = "$3" ] && { [ "$loc" = "$4" ] || [ "$loc" = "$BASE$4" ]; }; then
		report PASS "$1" "$code -> $4"
	else
		report FAIL "$1" "expected $3 -> $4, got ${code:-none} -> ${loc:-none}"
	fi
}

expect_body() { # name url needle-regex
	local body
	body="$(curl "${CURL_ARGS[@]}" --max-redirs 0 "$2" 2>/dev/null || true)"
	if printf '%s' "$body" | grep -Eq "$3"; then
		report PASS "$1"
	else
		report FAIL "$1" "body does not match $3"
	fi
}

expect_header() { # name headers header-name expected-value
	local got
	got="$(header_value "$2" "$3")"
	if [ "$got" = "$4" ]; then
		report PASS "$1: $3"
	else
		report FAIL "$1: $3" "expected '$4', got '${got:-absent}'"
	fi
}

expect_no_header() { # name headers header-name
	local got
	got="$(header_value "$2" "$3")"
	if [ -z "$got" ]; then
		report PASS "$1: $3 absent"
	else
		report FAIL "$1: $3 absent" "present with value '$got'"
	fi
}

echo "Smoke check: $BASE"

echo "== Product pages return 200"
for path in /learn /explore /signin /signup /verify-email /invites/smoke-check-token; do
	expect_status "page $path" "$BASE$path" 200
done

echo "== Redirects (not followed)"
expect_redirect "redirect /" "$BASE/" 307 /learn
expect_redirect "redirect /login" "$BASE/login" 307 /signin
expect_redirect "redirect /register" "$BASE/register" 307 /signup

echo "== Product API under /api/v1"
expect_status "api /api/v1/auth/session" "$BASE/api/v1/auth/session" 200
expect_body "api /api/v1/health" "$BASE/api/v1/health" '"status" *: *"ok"'

echo "== Upstream API paths refused at Caddy (404)"
for path in /api /api/settings /api/settings/ui /api/settings/draft /api/system/status \
	/api/capabilities/settings /api/memory/settings /api/knowledge-bases/list /api/chat \
	/api/auth/profile/learner-profile; do
	expect_status "upstream $path" "$BASE$path" 404
done

echo "== WebSocket and file routes (404)"
for path in /ws /ws/chat /files/smoke-check; do
	expect_status "route $path" "$BASE$path" 404
done

echo "== Spec C2 upstream feature pages (404 in product mode)"
for path in /partners /co-writer /knowledge-bases /memory /space /kanban /mcp /cli-apps /whisper /agents; do
	expect_status "C2 $path" "$BASE$path" 404
done

echo "== Other upstream pages (404 in product mode)"
for path in /settings /chat /calendar /notebooks /personalization /profile /session-handoff \
	/learning /avatar-preview /preview /handoff; do
	expect_status "upstream page $path" "$BASE$path" 404
done

echo "== Security headers (values from deploy/Caddyfile)"
# Must equal the Caddyfile Content-Security-Policy character for character.
CSP="default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.googleusercontent.com; font-src 'self' data:; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; media-src 'self' data: blob:; worker-src 'self' blob:; manifest-src 'self'; upgrade-insecure-requests"
page_headers="$(headers_of "$BASE/learn")"
expect_header "page /learn" "$page_headers" Strict-Transport-Security "max-age=31536000"
expect_header "page /learn" "$page_headers" X-Content-Type-Options "nosniff"
expect_header "page /learn" "$page_headers" Referrer-Policy "strict-origin-when-cross-origin"
expect_header "page /learn" "$page_headers" Content-Security-Policy "$CSP"
expect_header "page /learn" "$page_headers" X-Frame-Options "DENY"
expect_no_header "page /learn" "$page_headers" Server

refused_headers="$(headers_of "$BASE/api/settings")"
expect_header "refused /api/settings" "$refused_headers" Strict-Transport-Security "max-age=31536000"
expect_header "refused /api/settings" "$refused_headers" X-Content-Type-Options "nosniff"
expect_header "refused /api/settings" "$refused_headers" Referrer-Policy "strict-origin-when-cross-origin"
expect_header "refused /api/settings" "$refused_headers" Content-Security-Policy "$CSP"
expect_header "refused /api/settings" "$refused_headers" X-Frame-Options "DENY"
expect_no_header "refused /api/settings" "$refused_headers" Server

api_headers="$(headers_of "$BASE/api/v1/health")"
expect_header "api /api/v1/health" "$api_headers" Content-Security-Policy "$CSP"
expect_header "api /api/v1/health" "$api_headers" X-Frame-Options "DENY"
expect_no_header "api /api/v1/health" "$api_headers" Server

echo
printf 'Summary: %d passed, %d failed\n' "$PASSES" "$FAILURES"
[ "$FAILURES" -eq 0 ]
