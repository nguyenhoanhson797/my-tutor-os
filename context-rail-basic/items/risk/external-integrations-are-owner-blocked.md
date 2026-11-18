---
primitive: item
preset: risk
title: External integrations are owner-blocked
status: todo
tags:
- risk
- phase-2
- launch-blocker
- external
created: '2026-11-09T15:01:18Z'
updated: '2026-11-09T15:01:18Z'
part_of:
- '[[hosted-operations]]'
severity: high
---
Trigger: PLATFORM_GOOGLE_CLIENT_ID/SECRET, SMTP, Turnstile and the public host are not configured; PLATFORM_PROFILE=free will refuse startup until they are real.

Impact: no real Google login, verification email, open signup or public HTTPS beta.

Mitigation: choose GCP free trial or Oracle Always Free ARM, register the OAuth callback, fill deploy/.env on the host, prove SMTP/Turnstile in staging, and never paste secrets into chat.

Owner: owner supplies accounts and host access; CTO verifies the public flow.
