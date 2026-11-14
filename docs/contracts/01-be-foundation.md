# BE foundation contracts (mytutoros-api, Plan 1)

Reference for every later task and for the Agent plan. Values come from
`docs/superpowers/plans/2026-11-14-be-foundation.md` (Decisions, Global
Constraints, Tasks 5-15) and `docs/superpowers/specs/2026-11-14-three-repo-split-design.md`
(sections 8.1-8.3 and 10). Rulings R7, R8, R13 and R14 are applied. Paths are under `/api/v1`
unless noted. Owner review is the P1 exit gate. Items marked "assumption" are not pinned by the
plan or spec; section 8 lists them.

Fixed design rules (plan Decision 5, spec 8.1, Global Constraints):

- No anonymous sessions and no CSRF: bearer tokens only. No refresh token.
- No route issues a token on signup. Unverified accounts may sign in.
- Emails: `strip().casefold()` everywhere; only `@` is checked.

Out of scope here (written with the plan that builds them): Agent API and SSE events,
MCP tool list, capability manifest, limits model beyond Plan 1, attack catalog.

---

## 1. Token claims

All tokens are RS256 JWTs. Verifiers pin `algorithms=["RS256"]`, check `iss`, `aud` and
`kid`, and require `exp`, `sub` and `jti`. HS256 is never accepted, including with the
public key as the secret.

### 1.1 User token

Issued by `POST /auth/token`, `POST /workspaces/switch` and `POST /auth/google/exchange`.

| Claim | Value |
|---|---|
| `iss` | `"mytutoros-api"` |
| `sub` | user id (UUID string) |
| `name` | display name |
| `wid` | active workspace id (UUID string) |
| `tv` | `users.token_version` at issue time |
| `jti` | UUID per token; the revocation key |
| `aud` | `["mytutoros-api", "mytutoros-agent"]` |
| `exp` | issue time + 30 min (1800 s) |

Response `expires_in` = 1800. Sent as `Authorization: Bearer <token>`.

### 1.2 Delegated job token

Issued only by `POST /auth/delegations` (section 4). Same claims as a user token except `aud`, plus:

| Claim | Value |
|---|---|
| `aud` | `["mytutoros-api"]` only (plan Task 13; overrides the user token's audience) |
| `act` | `{"sub": "svc:agent"}` |
| `scope` | the ability's `tool_scope` list (from BE's `agent_abilities` table, never from the request) |
| `iat` | issue time |
| `jti` | the `delegations.jti` row id |
| `exp` | `iat` + ability `max_minutes` x 60 |

A delegated token cannot request delegations and is refused on user routes (`act` present).

### 1.3 Service tokens (5 minutes, own key per service)

Each service signs with its own key. Keys come from the secret store; two `kid`s are
active during rotation. Lifetime at most 300 s from `iat`; `jti` required; `iat` required.

| Direction | `iss` | `sub` | `aud` | `scope` | Accepted on |
|---|---|---|---|---|---|
| BE to Agent | `mytutoros-api` | `svc:api` | `mytutoros-agent` | `agent:internal` | Agent `/agent/internal/*` (assumption, see section 8) |
| Agent to BE | `mytutoros-agent` | `svc:agent` | `mytutoros-api` | contains `api:internal` | `/api/v1/internal/*` and `POST /api/v1/auth/delegations` only |

BE checks Agent-to-BE tokens against `agent_public_keys` (kid to PEM). Neither service can
mint the other's user tokens. On `/internal/*` the Agent sends `Authorization: Bearer <service token>`.
On the delegation route it sends the service token in `X-Service-Authorization: Bearer <service token>`.

### 1.4 Refusals

Identity failures on a user or delegated token return 401 `unauthenticated` with
`WWW-Authenticate: Bearer`. Authorization failures (`require()` permission checks, and a
delegated tool outside `scope`) return 403 `forbidden`. The same checks run on every request, so a
revoked token stops working at once on BE.

| Condition | Result |
|---|---|
| User missing, `disabled`, or `deleted_at` set | 401 |
| `tv` differs from `users.token_version` | 401 |
| `jti` revoked (`mt:revoked:<jti>`) | 401 |
| Subject present in the deletion ledger (Task 14+) | 401 |
| No active membership in `wid` | 401 |
| Token carries `act` on a user route | 401 |
| Delegated: delegation row not `active`, expired, or user/workspace mismatch | 401 |
| Bad `alg`, `iss`, `aud`, `kid`, missing claims, bad signature | 401 |
| Delegated: tool not in `scope` | 403 `forbidden` |
| `require()` permission check fails | 403 `forbidden` |

---

## 2. JWKS

`GET /api/v1/.well-known/jwks.json`. Public; no auth.

```json
{"keys": [{"kid": "<kid>", "kty": "RSA", "alg": "RS256", "use": "sig", "n": "<base64url>", "e": "<base64url>"}]}
```

- Lists the current signing key and every key in `jwt_extra_public_keys` (rotation).
- Verifiers pick the key by the token header `kid`. An unknown `kid` is refused.
- Private key: `jwt_private_key` (PEM, RSA 2048+); `jwt_key_id` names the current `kid`.

---

## 3. Problem Details and error codes

### 3.1 Body

Content type `application/problem+json`. Every response carries `X-Request-ID`; the body
`request_id` equals that header.

```json
{"type": "about:blank", "title": "...", "status": 403, "detail": "...", "instance": "...",
 "request_id": "...", "code": "email_not_verified"}
```

- `code` is the machine code (plan Decision 4: today's `code` as an extension member; `type` stays
  `about:blank`). Clients branch on `code`, never on `detail` or `title`.
- `errors` (422 only): `[{"loc": [...], "msg": "..."}]`.
- `retry_after_seconds` and a `Retry-After` header (429 only).
- Unhandled exceptions return 500 `internal_error`; no traceback, only the exception class is logged.
- Responses to auth routes carry `Cache-Control: no-store`.
- SSE failures are `event: error` with the same body (spec 8.2); the Agent contracts cover that stream.
- With `MAINTENANCE=true`, every request returns 503 `service_unavailable`, including `health` and `ready`.

### 3.2 Code to status

| `code` | HTTP | Raised by |
|---|---|---|
| `unauthenticated` | 401 | token refusals (1.4); wrong or unknown login ("Invalid email or password"); missing or used Google exchange code |
| `forbidden` | 403 | `require()` permission check; delegated tool outside scope |
| `not_found` | 404 | unknown route; switch to a workspace without an active membership; delegation for a missing or disabled ability |
| `method_not_allowed` | 405 | Starlette 405 handler (not in the brief table; status set by handler) |
| `conflict` | 409 | `IntegrityError` handler |
| `idempotency_conflict` | 409 | reserved for later plans (`Idempotency-Key`); not emitted in Plan 1 |
| `revision_conflict` | 412 | reserved for later plans (`If-Match`); not emitted in Plan 1 |
| `validation_error` | 422 | request validation; password policy; invalid, expired, consumed or wrong-purpose identity token |
| `payload_too_large` | 413 | body over 2 MiB |
| `rate_limited` | 429 | any fixed-window limit (section 5) and the sign-in lock |
| `internal_error` | 500 | unhandled exception (status set by handler) |
| `service_unavailable` | 503 | Redis error (fail closed); maintenance mode; Google not configured (start and callback); `/ready` failure |
| `provider_unavailable` | 503 | reserved for provider outages (Agent plan); not emitted in Plan 1 |
| `challenge_failed` | 403 | Turnstile: empty token, network error or `success: false` |
| `email_not_verified` | 403 | `VerifiedActor` (for example `POST /workspaces`) |
| `google_email_unverified` | 403 | Google ID token with `email_verified` false |
| `account_link_required` | 409 | Google email matches an unverified password account |
| `invalid_state` | 400 | Google `state` cookie bad MAC or older than 600 s |
| any other code | 400 | default; add a row when a new code is introduced |

---

## 4. Route table

Public means no token. "Limit" references section 5.

### 4.1 Health and metadata

| Method and path | Auth | Purpose | Success | Errors |
|---|---|---|---|---|
| `GET /api/v1/health` | public | liveness | 200 `{"status":"ok"}` | 503 maintenance |
| `GET /api/v1/ready` | public | readiness: `database`, `redis`, `storage`, `ledger` | 200 `{"status":"ready","checks":{...}}` | 503 with checks `ok` or `failed` (no exception text) |
| `GET /api/v1/.well-known/jwks.json` | public | verification keys (section 2) | 200 | |

`/docs`, `/redoc` and `/openapi.json` are off when `ENVIRONMENT=production`.

### 4.2 Auth

| Method and path | Auth | Body | Success | Errors and limits |
|---|---|---|---|---|
| `POST /api/v1/auth/signup` | public | `{email <=320, password <=1024, display_name 1-120, challenge_token <=2048 or null}` (`extra=forbid`) | 201 `{"status":"check_email"}` (same for new and existing email) | 429 `signup-ip`; 403 `challenge_failed`; 422 |
| `POST /api/v1/auth/verification/confirm` | public | `{token <=128}` | 200 `{"status":"verified"}` (status code not pinned in plan; 200 assumed) | 422 `validation_error` |
| `POST /api/v1/auth/token` | public | OAuth2 form: `username` (email), `password <=1024` | 200 `{"access_token","token_type":"bearer","expires_in":1800}` | 401 `unauthenticated`; 429 `login-ip`; 429 while the email is locked |
| `GET /api/v1/auth/session` | user token | none | 200 `{"user":{id,email,display_name,email_verified},"workspace":{id,name,kind,role},"memberships":[{workspace_id,name,kind,role}],"permissions":[...]}` | 401 |
| `POST /api/v1/auth/logout` | user token | none | 204; revokes the `jti` until `exp` | 401 |
| `POST /api/v1/auth/logout-all` | user token | none | 204; bumps `tv` (every earlier token refused) | 401 |
| `POST /api/v1/auth/verification/request` | user token | none | 202 `{"status":"accepted"}` | 429 `verify:<user_id>` |
| `POST /api/v1/auth/recovery/request` | public | `{email <=320}` | 202 `{"status":"accepted"}` for every address | 429 `recovery:<sha256>` (also for unknown addresses) |
| `POST /api/v1/auth/recovery/confirm` | public | `{token <=128, password 12-1024}` | 200 `{"status":"accepted"}`; sets password, `email_verified=true`, bumps `tv` | 422 (password checked before token use) |
| `GET /api/v1/auth/google/start` | public | none | 302 to Google (`state`, `nonce`, `code_challenge`, `code_challenge_method=S256`); cookie `mt_google` | 503 when Google is not configured |
| `GET /api/v1/auth/google/callback?code&state` | public | none | 302 to `PUBLIC_BASE_URL/auth/google/complete?code=<one-time>` | 400 `invalid_state`; 401; 403 `google_email_unverified`; 409 `account_link_required`; 503 when Google is not configured |
| `POST /api/v1/auth/google/exchange` | public | `{code <=128}` | 200 token for the user's default workspace (shape assumed equal to `/auth/token`) | 401 (missing, expired or used code) |
| `POST /api/v1/auth/delegations` | user token + `X-Service-Authorization` | `{ability <=60, job_id, thread_id <=100}` (`extra=forbid`; `scope` or `minutes` gives 422) | 200 `{"access_token","token_type","expires_in"}` (status code not pinned; 200 assumed) | 401 (either token missing; delegated token used as user token); 404 ability missing or disabled; 429 `delegate:<user_id>` |

Cookie `mt_google`: HttpOnly, Secure unless loopback dev, SameSite=Lax, Path `/api/v1/auth/google`, 600 s.

Sign-in rules: no route issues a token on signup (`POST /auth/signup` returns only the status).
Unverified accounts may sign in; `email_not_verified` (403) is raised only by `VerifiedActor` routes.

### 4.3 Workspaces

| Method and path | Auth | Body | Success | Errors |
|---|---|---|---|---|
| `GET /api/v1/workspaces` | user token | none | 200 `{"items":[{id,name,kind,role}],"next_cursor":null}` (active memberships only) | 401 |
| `POST /api/v1/workspaces` | verified user token | `{name 1-120, kind:"organization"}` | 201 `{id,name,kind,role:"owner"}` | 403 `email_not_verified`; 401 |
| `POST /api/v1/workspaces/switch` | user token | `{workspace_id}` | 200 `{"access_token","token_type","expires_in"}` for that workspace (status not pinned; 200 assumed) | 404 `not_found` (no active membership); 401 |

### 4.4 Internal (service token only)

| Method and path | Auth | Body | Success | Errors |
|---|---|---|---|---|
| `POST /api/v1/internal/introspect` | Agent service token (`Authorization: Bearer`) | `{token}` | 200 `{"active":true,"sub","wid","exp"}` or `{"active":false}` | 401 bad service token |
| `POST /api/v1/internal/delegations/{jti}/finish` | Agent service token | `{status: "finished" \| "failed" \| "cancelled"}` | 204; idempotent | 401; 422 |

Introspection rules (R7, R8):

- User token: `decode_token(audience="mytutoros-agent")` then the actor checks (section 1.4).
- Delegated token (has `act`): decode with `audience="mytutoros-api"`; require `act.sub == "svc:agent"`;
  require an active, unexpired delegation row matching user and workspace; then the actor checks.
- Anything else, including any failed check: `{"active": false}` with 200.
- A delegated token reports active only while its delegation is `active`.

---

## 5. Limits

Window counters are Redis keys under the prefix `mt:rl:`. A limit that cannot be read
(Redis error or timeout) fails closed: 503 `service_unavailable`. Login is never unlimited.

| Name | Key | Limit | Window | On exceed |
|---|---|---|---|---|
| Login per IP | `login-ip:<ip>` | 10 attempts; every attempt counts, including successes | 900 s | 429 `rate_limited`, `Retry-After` |
| Email lock | `signin-lock:<digest>` | after 10 wrong passwords, delay per `lock_delay(n)` (below); success clears | delay | 429 while locked |
| Signup per IP | `signup-ip:<ip>` | 5 | 3600 s | 429; checked before the challenge |
| Verification resend | `verify:<user_id>` | 3 | 3600 s | 429 |
| Recovery | `recovery:<sha256(normalized email)>` | 5, for every address | 3600 s | 429 |
| Delegations | `delegate:<user_id>` | 60 | 3600 s | 429 |

Email normalization for every key and lookup: `strip().casefold()`; only `@` is checked.

`email_digest` (R14) = `sha256(normalize_email(email).encode()).hexdigest()`. The sign-in lock key
`signin-lock:<digest>` uses it, and so does the recovery key `recovery:<sha256(normalized email)>`
(the same digest).

Lock ladder, `lock_delay(n)` = 0 if n <= 10, else `min(30, 2 ** (n - 11))`:

| Wrong passwords (n) | 10 | 11 | 12 | 13 | 14 | 15 | 16 and above |
|---|---|---|---|---|---|---|---|
| Lock seconds | 0 | 1 | 2 | 4 | 8 | 16 | 30 (cap) |

Other values:

| Item | Value |
|---|---|
| Password length | 12 to 1024 characters, counted by `len` (non-ASCII counts once per character) |
| Request body | over 2 MiB (2,097,152 bytes) gives 413 `payload_too_large` |
| Identity token (verification, recovery) | `token_urlsafe(48)`; sha256 digest stored; 30 min; single use; purpose-bound |
| Google `state` | HMAC-SHA256; 600 s |
| Google exchange code | `token_urlsafe` (generator assumed, not pinned; see section 8); 60 s; single use; Redis `mt:gcode:<sha256(code)>` = `user_id`; read with GETDEL |
| Revoked `jti` | Redis `mt:revoked:<jti>`; TTL until the token's `exp` |
| Redis operation timeout | 2 s (readiness PING: 2 s) |
| Turnstile `siteverify` timeout | 10 s |
| Delegation ceiling | ability `max_minutes` (> 0), from `agent_abilities` |

---

## 6. Ledger event object

The deletion ledger is append-only objects in a versioned bucket (`ledger_bucket`,
default `mytutoros-ledger`). Production refuses to start unless the bucket is readable
and its versioning is `Enabled`.

Key:

```text
ledger/events/<UTC yyyymmddTHHMMSSffffffZ>-<uuid4>.json
e.g. ledger/events/20261114T093015123456Z-3f2c9a1e-8b7d-4c6e-9f10-2a4b5c6d7e8f.json
```

Body (one object per append; never overwritten):

```json
{"subject_id": "<uuid>", "at": "2026-11-14T09:30:15.123456Z", "stores": ["postgresql"]}
```

- `at` is UTC ISO 8601 with microseconds and a `Z` suffix: `YYYY-MM-DDTHH:MM:SS.ffffffZ` (R13),
  e.g. `datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")`.
- `stores` is a subset of `["postgresql", "agent", "s3", "caches"]`. Any other value is refused (`ValueError`).
- Readers fold events per `subject_id`: `stores` = union over events; `deleted_at` = the earliest `at`.
- Refresh lists with `StartAfter` = the last key seen (key order is time order). `contains()` refreshes
  when the cached set is older than `ledger_refresh_seconds` (60 s). A failed refresh keeps the last
  known set and logs a warning.
- Replay after a restore: run every reconciler for every subject, then append `postgresql`.
  CLI: `python -m app.ledger_cli replay` refuses unless `MAINTENANCE=true`; prints `{"replayed": N}`.

---

## 7. What the Agent must do

1. **Verify locally with JWKS.** Fetch `GET /api/v1/.well-known/jwks.json`, cache keys by `kid`,
   and check the RS256 signature, `iss == "mytutoros-api"`, `exp`, and a known `kid`.
   - No `act` claim (user token): `aud` must contain `"mytutoros-agent"`.
   - Has `act` (delegated token): `aud` must equal `["mytutoros-api"]` and `act.sub == "svc:agent"`.
2. **Introspect user tokens.** Call `POST /api/v1/internal/introspect` with body
   `{"token": "<token>"}` and header `Authorization: Bearer <Agent service token>` (section 1.3).
   The body takes a user or a delegated token. Treat anything but `"active": true` as refused.
   The Agent introspects user tokens on every request, cached 60 s per `jti` (item 3).
3. **Cache introspection 60 s per `jti`.** A revoked user token then stops working on the Agent
   within 60 seconds. Caching inactive results as well is an assumption (section 8).
4. **Delegated tokens are verified by BE itself.** BE checks `tv`, delegation status and `scope` on
   every MCP call (plan Task 13, `verify_delegated`). The Agent need not introspect a delegated token
   for each call. Introspection accepts delegated tokens too (R7), so the Agent may use it if needed.
5. **Never put tokens in URLs or query strings**, and never log them. Tokens never reach the model.
6. **Sign service tokens** with its own key (kid listed in BE `agent_public_keys`), at most 300 s,
   with `iat`, `jti`, `scope` containing `api:internal`. Rotate with two active kids.
7. **Finish delegations.** When a job ends, call `POST /api/v1/internal/delegations/{jti}/finish`
   with `finished`, `failed` or `cancelled`. BE refuses the delegated token from then on.
8. **Branch on `code`** in Problem Details, never on `detail`.

---

## 8. Open points for owner review

Assumptions in this document (not pinned by the plan or spec):

- Success status codes (200 assumed): verification confirm, workspace switch, delegations.
- Google exchange response shape: assumed equal to `/auth/token`.
- Sign-in lock refusal code: `rate_limited` (429) assumed.
- Google exchange code generator: `token_urlsafe` assumed; the plan says only "one-time code, 60 s,
  stored hashed".
- Caching inactive introspection results (section 7, item 3): the plan says cache per `jti`; caching
  the `active: false` answer is an assumption.
- BE-to-Agent service token accepted routes: the Agent internal routes of spec 8.4 are assumed; the
  spec does not pin them (section 1.3).

Other open points:

- Redis key prefix for `signin-lock:<digest>`, `mt:revoked:<jti>` and `mt:gcode:<sha256>` is
  written as in the plan; only window counters are stated to use `mt:rl:`.
- Introspection accepts delegated tokens (R7); the Agent-side audience rule for them is section 7, item 1.
