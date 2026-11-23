# Rollback exercise - the monolith fallback, 2026-11-20

Scope: prove that the tagged monolith can still serve users if the three-service cutover
fails. No push, tag or deployment. This file records what was run and what it proved.

## What the documented rollback claimed, and what is true

The program notes said the fallback is the monolith's own web stack because the extracted FE
expects bearer `/api/v1/auth/token` while the monolith exposes cookie `/api/auth/login`.

Two corrections after exercising it:

1. **`/api/auth/login` does not exist behind the edge.** The monolith edge only forwards
   `/api/v1/*` to the API; every other `/api/*` path is refused with `404` by design
   (`monolith/deploy/Caddyfile`). The documented path answers `404`, not `401`.
2. **The real auth surface is `/api/v1/auth/*` with a cookie, not a bearer token.** The
   running API exposes `session`, `signup`, `login`, `logout`, `google/*`,
   `verification/*` and `recovery/*`. There is no token endpoint, so the extracted FE cannot
   authenticate against the fallback at all - the fallback is the monolith's *own* web app,
   as the notes concluded, but for a different reason than the notes gave.

## What was exercised

Stack already running from `monolith-final` (containers up 8 days):

| Check | Result |
|---|---|
| `GET https://localhost/` | `307` -> `https://localhost/learn/today` |
| `GET https://localhost/api/v1/health` | `200` `{"status":"ok"}` |
| `GET https://localhost/signin` | `200` |
| Signup / verification / cookie login | `201` -> mailpit token -> `200 verified` -> `200 login` (cookie) |
| `GET /api/v1/auth/session` with cookie | `200` with user, personal tenant, `owner` membership |
| `GET /learn/today` with cookie | `200` |
| Account cleanup | `POST /api/v1/account/delete` -> `200 {"status":"purged"}` |

The throwaway account was `rollback-probe@example.invalid` (user
`2ccbcaef-ac67-418a-9a68-f221dbe0e434`), created through the public signup, verified through
the local mailpit instance, and purged through the product's own account-deletion path so the
deletion ledger stays consistent. Backup retention note: 30 days.

## What this proves and what it does not

- Proves: the monolith web stack starts, serves product pages, and completes the full
  cookie-auth journey (signup, verify, login, authenticated session, authenticated page).
- Proves: the fallback does **not** accept the extracted FE's bearer contract, so rollback is
  a switch back to the monolith UI, not a repoint of the new FE.
- Does **not** prove: backup/restore, or deletion-ledger replay on the real local MinIO.
  Those remain open release items.
- Does **not** prove: the fallback works while the new services hold the same ports. The
  rehearsal above ran with the monolith stack alone on 80/443 and the new BE on 8010.

## Commands that reproduce it

```powershell
# session + csrf (csrf is per session record, sent as X-CSRF-Token)
curl.exe -k -s -c rb.txt https://localhost/api/v1/auth/session
# signup (201, then a verification token arrives in mailpit on 127.0.0.1:58025)
curl.exe -k -s -b rb.txt -c rb.txt -X POST https://localhost/api/v1/auth/signup `
  -H "Content-Type: application/json" -H "Origin: https://localhost" `
  -H "X-CSRF-Token: <csrf>" `
  -d '{"email":"...","password":"...","display_name":"..."}'
# confirm, then login, then read the session back with the cookie jar
curl.exe -k -s -b rb.txt -c rb.txt -X POST https://localhost/api/v1/auth/verification/confirm ...
curl.exe -k -s -b rb.txt -c rb.txt -X POST https://localhost/api/v1/auth/login ...
curl.exe -k -s -b rb.txt https://localhost/api/v1/auth/session
```

## Follow-up for the owner

- Update the rollback note wherever it still says `/api/auth/login`; the edge refuses it.
- Decide whether the fallback run above is sufficient evidence for the release gate, or
  whether it must also be run with the new services stopped and the monolith on its ports.
