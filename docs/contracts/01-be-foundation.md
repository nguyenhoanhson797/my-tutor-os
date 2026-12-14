# BE foundation contracts (mytutoros-api, Plan 1)

Reference for every later task and for the Agent plan. Values come from
private work record: `docs/superpowers/plans/2026-11-14-be-foundation.md` (Decisions, Global
Constraints, Tasks 5-15) and private work record: `docs/superpowers/specs/2026-11-14-three-repo-split-design.md`
(sections 8.1-8.3 and 10). Rulings R7, R8, R13, R14, R23, R33 and R35-R40 from the build ledger
are applied (they changed what the code does after review). Paths are under `/api/v1`
unless noted. Owner review is the P1 exit gate. Items marked "assumption" are not pinned by the
plan or spec; section 8 lists them.

Fixed design rules (plan Decision 5, spec 8.1, Global Constraints):

- No anonymous sessions and no CSRF: bearer tokens only. No refresh token.
- No route issues a token on signup. Unverified accounts may sign in.
- Emails: `strip().casefold()` everywhere; only `@` is checked.

Out of scope here (written with the plan that builds them): Agent API and SSE events,
MCP tool list, capability manifest, limits model beyond Plan 1, attack catalog.

The next BE slice's course, release, enrollment and outbox contract is
[Contract 03](03-be-courses-learning.md). The Slice-1 permission and error-code amendments
below describe Plan 2 behavior; they are not claims about the completed Plan 1 candidate.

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

A delegated token is live only while all of these hold (R37-R39): its delegation row is `active` and
unexpired, the row's user and workspace match the claims, the ability still exists and is enabled
(disabling an ability is a kill switch), and the user's current role still holds `agent.run`. A tool is
allowed only if it is in BOTH the signed `scope` claim and the ability's current `tool_scope`, so
narrowing an ability takes effect at once and widening never reaches tokens already issued.
`verify_delegated` takes the raw token and verifies the signature itself.
The `Actor` it returns carries the user's role permissions; MCP tools gate on tool scope and never treat
those permissions as the job's grant.

### 1.3 Service tokens (5 minutes, own key per service)

Each service signs with its own key. Keys come from the secret store; two `kid`s are
active during rotation. Lifetime at most 300 s from `iat`; `jti` required; `iat` required.

| Direction | `iss` | `sub` | `aud` | `scope` | Accepted on |
|---|---|---|---|---|---|
| BE to Agent | `mytutoros-api` | `svc:api` | `mytutoros-agent` | `agent:internal` | Agent `/agent/internal/*` (assumption, see section 8) |
| Agent to BE | `mytutoros-agent` | `svc:agent` | `mytutoros-api` | contains `api:internal` | `/api/v1/internal/*`, `POST /api/v1/auth/delegations`, and BE `/mcp` (`initialize` + `tools/list` pin/readiness check only; refused on `tools/call`) |

BE checks Agent-to-BE tokens against `agent_public_keys` (kid to PEM; each key must be RSA of at least
2048 bits or BE refuses to start). Header `alg` must be RS256 and the `kid` known before any signature
check. Required claims: `iss`, `sub`, `aud`, `exp`, `iat`, `jti`; `iat` at most 60 s in the future;
`exp - iat` at most 300 s; `scope` is a space-separated string containing the exact item `api:internal`.
A service token that carries `act` is refused. Failures are 401 `unauthenticated` with one generic detail
(R34, R36). There is no replay cache: a service token is a 5-minute bearer between two services over
TLS (recorded risk). Neither service can mint the other's user tokens. On `/internal/*` the Agent sends `Authorization: Bearer <service token>`.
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
| Delegated: the ability is disabled or missing | 401 |
| Bad `alg`, `iss`, `aud`, `kid`, missing claims, bad signature | 401 |
| Delegated: tool not in the signed `scope` or not in the ability's current `tool_scope` | 403 `forbidden` |
| Delegated: the user's role lacks `agent.run` | 403 `forbidden` |
| Database outage while resolving the actor | 503 `service_unavailable` (never a silent refusal) |
| `require()` permission check fails | 403 `forbidden` |

### 1.5 Slice-1 permission amendment (Plan 2)

`course.create` is a distinct permission granted to `creator`, `admin` and `owner`,
not `viewer` or `learner`. `POST /api/v1/courses` checks that permission. Existing
course edit/publish permissions remain unchanged.

`POST /api/v1/enrollments` requires `learning.write` as well as the pinned release's
`release.read` gate, so `viewer` cannot enroll. Reading accessible courses and
authorized same-workspace releases remains available through the corresponding read
permissions. Domain views use `workspace_id`, never the legacy `tenant_id`.

Enrollment ownership always requires both the current workspace and the learner id;
workspace `owner` / `admin` cannot read or mutate another learner's private enrollment,
progress, attempts or notes. Contract 03 names the exact route permission matrix.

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
- Responses under `/auth/` and `/internal/` (success and error alike) carry `Cache-Control: no-store`.
- Request logs record the method and the matched route template, never the raw path or any query string.
  Production runs uvicorn with `--no-access-log`.
- SSE failures are `event: error` with the same body (spec 8.2); the Agent contracts cover that stream.
- With `MAINTENANCE=true`, every request returns 503 `service_unavailable`, including `health` and `ready`.

### 3.2 Code to status

| `code` | HTTP | Raised by |
|---|---|---|
| `unauthenticated` | 401 | token refusals (1.4); wrong or unknown login ("Invalid email or password"); missing or used Google exchange code |
| `forbidden` | 403 | `require()` permission check; delegated tool outside scope |
| `not_found` | 404 | unknown route; switch to a workspace without an active membership; delegation for a missing or disabled ability |
| `method_not_allowed` | 405 | Starlette 405 handler (not in the brief table; status set by handler) |
| `conflict` | 409 | `IntegrityError` handler; two Google sign-ins racing to create the same email account (the loser gets 409 and retries) |
| `idempotency_conflict` | 409 | Plan 2 learning-command or outbox key reused with a different payload digest; reserved, not emitted in Plan 1 |
| `revision_conflict` | 412 | Plan 2 `If-Match` differs from the draft revision (`details.revision`); reserved, not emitted in Plan 1 |
| `op_invalid` | 422 | Plan 2 draft operation failure (`details.index` and `details.reason`), with no partial persistence |
| `validation_error` | 422 | request validation; password policy; invalid, expired, consumed or wrong-purpose identity token; Plan 2 unavailable non-null asset reference on create, patch or ops |
| `payload_too_large` | 413 | body over 2 MiB |
| `rate_limited` | 429 | any fixed-window limit (section 5) and the sign-in lock |
| `internal_error` | 500 | unhandled exception (status set by handler) |
| `service_unavailable` | 503 | Redis error (fail closed); database connection error (generic detail, never the SQL); maintenance mode; Google not configured, unreachable or its keys unavailable (start and callback); `/ready` failure |
| `provider_unavailable` | 503 | reserved for provider outages (Agent plan); not emitted in Plan 1 |
| `challenge_failed` | 403 | Turnstile: empty token, network error or `success: false` |
| `email_not_verified` | 403 | `VerifiedActor` (for example `POST /workspaces`) |
| `google_email_unverified` | 403 | Google ID token with `email_verified` false |
| `account_link_required` | 409 | Google email matches an unverified password account; or the user is already linked to a different Google subject |
| `invalid_state` | 400 | Google `state` cookie missing, longer than 1024 characters, bad MAC or older than 600 s; Google `error` parameter or missing `code` |
| `http_error` | as raised | any other Starlette HTTP status that has no row above (for example 400 from a malformed request line); the status is kept and the body is still Problem Details |
| any other code | 400 | default; add a row when a new code is introduced |

---

## 4. Route table

Public means no token. "Limit" references section 5.

### 4.1 Health and metadata

| Method and path | Auth | Purpose | Success | Errors |
|---|---|---|---|---|
| `GET /api/v1/health` | public | liveness | 200 `{"status":"ok"}` | 503 maintenance |
| `GET /api/v1/ready` | public | readiness: `database` always, `redis` when rate limiting is enabled | 200 `{"status":"ready","checks":{...}}` | 503 `{"status":"not_ready","checks":{...}}`; each value is `ok` or `failed` (no exception text) |
| `GET /api/v1/.well-known/jwks.json` | public | verification keys (section 2) | 200 | |

Readiness rules (R43, R44): each required seam is bounded to 2 s or less (the database probe keeps its 1 s thread
deadline; the Redis client uses 2 s connect and read timeouts with no retry), so a full outage answers in a few
seconds. The last result is reused for 5 s so an anonymous caller cannot multiply work on the database or Redis.
Object storage, email, the scanner and the agent are not readiness gates: losing them degrades a feature, and
`/api/v1/health/integrations` reports them separately. `redis` appears only when the profile or
`PLATFORM_REDIS_URL` requires rate limiting.

`/docs`, `/redoc` and `/openapi.json` are off when `ENVIRONMENT=production`. CORS applies in every environment:
origins are exactly `frontend_origins`, no credentials, and the allowed request headers are `Authorization`,
`Content-Type`, `Idempotency-Key`, `If-Match` and `X-Request-ID`. A browser never sends `X-Service-Authorization`, so
CORS does not allow it.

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
| `GET /api/v1/auth/google/callback?code&state` | public | none | 302 to `PUBLIC_BASE_URL/auth/google/complete?code=<one-time>`; sets cookie `mt_google_bind` | 400 `invalid_state`; 401 (including disabled or deleted users); 403 `google_email_unverified`; 409 `account_link_required`; 429 `google-ip`; 503 when Google is not configured, unreachable or its keys are unavailable |
| `POST /api/v1/auth/google/exchange` | public | `{code <=128}` and the `mt_google_bind` cookie | 200 token for the user's default workspace (shape assumed equal to `/auth/token`) | 401 (missing, expired or used code; missing or wrong bind cookie; user no longer active); 429 `login-ip` |
| `POST /api/v1/auth/delegations` | user token + `X-Service-Authorization` | `{ability 1-60 chars matching ^[A-Za-z0-9._-]+$, job_id (UUID), thread_id 1-100 chars matching ^[A-Za-z0-9._:-]+$}` (`extra=forbid`; `scope` or `minutes` gives 422) | 200 `{"access_token","token_type","expires_in"}` (status code not pinned; 200 assumed) | 401 (either token missing; delegated token used as user token); 403 (role lacks `agent.run`); 404 ability missing or disabled; 429 `delegate:<user_id>` |

Cookie `mt_google`: HttpOnly, Secure unless `ENVIRONMENT` is `development` or `test`, SameSite=Lax, Path `/api/v1/auth/google/callback` (or the prefixed callback path when `PUBLIC_BASE_URL` carries one), 600 s.
Cookie `mt_google_bind` (set by the callback, cleared by the exchange): 32 random bytes, HttpOnly, Secure as above,
SameSite=Lax, Path `/api/v1/auth/google`, 60 s. Redis keeps `sha256(bind)` next to the user id under the code key, so
a code stolen from a URL cannot be redeemed from another browser (R33). The FE `/auth/google/complete` page must send
`Referrer-Policy: no-referrer` and clear the query string right after the exchange.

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
| `POST /api/v1/internal/introspect` | Agent service token (`Authorization: Bearer`) | `{token <=8192}` (`extra=forbid`; longer gives 422) | 200 `{"active":true,"sub","wid","exp"}` or exactly `{"active":false}` | 401 bad service token; 503 on a database or Redis outage (never `active:false`) |
| `POST /api/v1/internal/delegations/{jti}/finish` | Agent service token | `{status: "finished" \| "failed" \| "cancelled"}` | 204; idempotent: the first terminal status wins, later calls change nothing; an unknown `jti` also gives 204 | 401; 422 |

The public edge proxy refuses `/api/v1/internal/*` (hub Caddy imports the snippet `monolith/deploy/edge/refuse-internal.caddy`
from the API repo, which matches both `/api/v1/internal` and `/api/v1/internal/*`); the Agent reaches these routes on
the private network only. As a second layer, BE itself answers 404 `not_found` (the same body as an unknown route,
before the service-token check) to any request on these routes that carries a header a proxy adds
(`X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto`, `Forwarded`, `X-Real-IP`), unless the setting
`internal_allow_forwarded` is true (default false). The Agent calls BE directly, without those headers.

Introspection rules (R7, R8, R38, R39):

- User token: `decode_token(audience="mytutoros-agent")` then the actor checks (section 1.4, including the deletion ledger).
- Delegated token (has `act`): decode with `audience="mytutoros-api"`; require `act.sub == "svc:agent"`;
  require an active, unexpired delegation row matching user and workspace, an enabled ability, and a user
  role that still holds `agent.run`; then the actor checks.
- Anything else, including any failed check: exactly `{"active": false}` with 200. No reason is given.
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
| Google callback | `google-ip:<ip>` | 20, hit before the state check and any call to Google | 900 s | 429 |

The Google exchange route shares the `login-ip:<ip>` bucket with sign-in.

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
- Refresh lists with `StartAfter` = the last key seen (key order is time order). Because two API instances
  with skewed clocks can write a key older than one already seen, a full re-list also runs every
  `ledger_full_refresh_seconds` (default 900 s). Folding is idempotent, so re-folding is safe. A request
  that finds the cache older than `ledger_refresh_seconds` (60 s) lets one thread refresh; other requests
  keep reading the current set and never wait for S3. A failed refresh keeps the last known set, logs a
  warning with the exception class only, and retries after 5 s. Malformed or foreign objects under
  `ledger/events/` are skipped with a warning.
- Startup: production requires the S3 settings (non-blank) and refuses to start unless the ledger bucket is
  readable, versioned and its first full read succeeds. Development and test without S3 settings run with no ledger.
- A subject found in the ledger is refused on every token path (user routes, introspection of user and
  delegated tokens, delegation issue, `verify_delegated`) before any side effect.
- Replay after a restore: run every registered reconciler for every subject in the ledger (a restored database
  has lost earlier work, so the `postgresql` marker is not a skip signal), each subject in its own
  transaction, then append `postgresql` for the subjects that fully succeeded. The identity reconciler is
  idempotent: no-op when the user row is missing, sets `deleted_at` only if still empty, bumps `tv`, revokes
  memberships, deletes identity tokens and external identities, cancels active delegations; audit rows are
  never touched.
  CLI: `python -m app.ledger_cli replay` refuses unless `MAINTENANCE=true` (exit 2, one line on stderr). On
  success it prints `{"replayed": N}` (exit 0). If any subject failed it prints
  `{"replayed": N, "failed": ["<uuid>", ...]}` and exits 1 so an operator re-runs it.
- Release checklist: the API's credentials for the ledger bucket allow `PutObject`, `GetObject` and
  `ListBucket` only, never `DeleteObject` or version deletion; turn on object lock when the provider supports it.

---

## 7. What the Agent must do

1. **Verify locally with JWKS.** Fetch `GET /api/v1/.well-known/jwks.json`, cache keys by `kid`,
   and check the RS256 signature, `iss == "mytutoros-api"`, `exp`, and a known `kid`.
   - No `act` claim (user token): `aud` must contain `"mytutoros-agent"`.
   - Has `act` (delegated token): `aud` must equal `["mytutoros-api"]` and `act.sub == "svc:agent"`.
2. **Introspect user tokens.** Call `POST /api/v1/internal/introspect` with body
   `{"token": "<token>"}` and header `Authorization: Bearer <Agent service token>` (section 1.3).
   Treat anything but `"active": true` as refused.
   The Agent introspects user tokens on every request, cached 60 s per `jti` (item 3).
3. **Cache introspection 60 s per `jti`.** A revoked user token then stops working on the Agent
   within 60 seconds. Caching inactive results as well is an assumption (section 8).
4. **Delegated tokens are verified by BE itself.** BE checks `tv`, delegation status, ability state, the
   `agent.run` permission and `scope` on every MCP call (plan Task 13, `verify_delegated`). The Agent does
   not introspect delegated tokens. BE's introspection route still answers for them (R7), but the Agent
   never sends one.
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

- Redis key inventory as built (every key has a TTL): window counters and the sign-in lock live under `mt:rl:`
  (`mt:rl:login-ip:<ip>` 900 s, `mt:rl:signup-ip:<ip>` 3600 s, `mt:rl:verify:<user_id>` 3600 s,
  `mt:rl:recovery:<sha256>` 3600 s, `mt:rl:delegate:<user_id>` 3600 s, `mt:rl:google-ip:<ip>` 900 s,
  `mt:rl:signin-fail:<digest>` 900 s (the failure counter), `mt:rl:signin-lock:<digest>` for `lock_delay(n)` seconds);
  `mt:revoked:<jti>` lives until the token's `exp`; `mt:gcode:<sha256>` lives 60 s and is read with GETDEL.
- Introspection accepts delegated tokens (R7); the Agent-side audience rule for them is section 7, item 1.

## 9. Recorded residual risks (accepted for Plan 1)

Not defects to fix in Plan 1; listed so the owner and the red-teamer see them.

- Service tokens have no replay cache (300 s window, TLS between services).
- Introspection answer time can reveal which check failed to the trusted caller (latency oracle).
- Signup and recovery request timing differ slightly for known addresses until mail moves to the queue;
  no per-address signup mail limit yet.
- The sign-in lock check and the password check are not one atomic step; in-flight requests can pass the
  lock check, bounded by the `login-ip` limit.
- Malformed sign-in forms (422) do not count toward the failure counters (no guessing gain).
- Single-token logout does not end a delegation; `logout-all` does (it bumps `tv`).
- A tool call already in flight can finish after a delegation ends.
- The Google state cookie is signed, not encrypted; a sibling subdomain could toss cookies (cookie tossing).
- Revocation durability needs Redis `noeviction` in production (release checklist).
- Production database role must not hold TRUNCATE, DELETE or UPDATE on `audit_events` (release checklist).
- Production startup refuses to run when Redis is unreachable, or when Redis reports a `maxmemory-policy` other than
  `noeviction`. A managed Redis that refuses `CONFIG` gets one warning, so the policy must be checked by hand then.
- The API's credentials for the ledger bucket allow `PutObject`, `GetObject` and `ListBucket` only (section 6).
- Production settings refuse to load with: a wildcard or non-`https://` entry in `frontend_origins`; a
  `public_base_url` that is not `https://`; an `s3_endpoint_url` that is not `https://` (unless
  `s3_allow_insecure_http=true`, for a MinIO on a private network); blank S3 keys; weak or missing signing keys;
  signup challenge off.
- uvicorn runs with `--no-access-log` in production so query strings never reach a log (R32).
