# Cloud MVP Implementation Plan

> **For agentic workers:** Work through the tasks in your workstream in order. Steps use checkbox (`- [ ]`) syntax for tracking. Do not run git commit, git push, or any git write. The owner decides when to commit.

**Goal:** Put the existing tutoring platform on one Linux server over HTTPS, with open sign-up by email/password or Google, verified-email gates, and private course invites by email.

**Architecture:** One Linux VPS runs Docker Compose. Caddy terminates HTTPS and routes to a Next.js production web app and a FastAPI product API. A worker container consumes the outbox. PostgreSQL, Redis, MinIO, and ClamAV stay on the internal network only. Upstream DeepTutor runs only inside the product API and worker, as a single-process capability host.

**Tech Stack:** Python 3.13 (upstream allows 3.11 to 3.14), FastAPI, SQLAlchemy 2.1.6, Alembic 1.18.4, psycopg 3.3.3, redis 6.4.0, authlib (Google OpenID Connect). Node 22 LTS, Next.js 16.4.1, React 19. PostgreSQL 16.6, Redis 7.4.2, MinIO RELEASE.2025-04-22T22-12-26Z (built from official source), ClamAV 1.4.3 (pinned digest), Caddy 2 (pinned digest), Mailpit 1.22.3 for local tests only.

**Spec:** `docs/superpowers/specs/2026-10-31-cloud-mvp-hosting-design.md` (approved 2026-10-31). Read it with this plan.

## Global Constraints

- Authorized product entry point is `deeptutor.platform.app:create_app`. Do not mount or expose upstream routers.
- The first registered upstream user is never made admin by the product. Upstream auth routes are not served.
- Product persistence is PostgreSQL only. No SQLite fallback for product data.
- Deletion ledger (`runtime/state/deletion-ledger.jsonl` and its production equivalent) stays outside backup restore boundaries.
- Backup retention is 30 days.
- No secret, provider key, password, or token appears in the repository, logs, or responses. Secrets live in `deploy/.env` (mode 600, git-ignored).
- Only ports 80 and 443 are published on the server. PostgreSQL, Redis, MinIO, ClamAV, API, web, and worker have no host ports.
- Production sets secure cookies. The insecure loopback cookie setting stays off in production.
- AI assistant stays disabled (`PLATFORM_AGENT_ENABLED=false`). No provider key is configured.
- Public catalog listing stays disabled (catalog flag off).
- Lint: zero errors required in web and Python. Warnings are tolerated and tracked, not fixed in this plan.
- Upstream engine: `uvicorn --workers 1` for the API process. Never more than one worker process.
- Commits: none in this plan.

## Technical decisions (CTO, 2026-10-31)

| Area | Decision |
| --- | --- |
| Host | Ubuntu 24.04 LTS, Docker Engine and Compose v2, ufw allowing 22 (key-only SSH), 80, 443 |
| HTTPS | Caddy 2 with automatic Let's Encrypt. `CADDY_TLS=internal` for local rehearsal only |
| Web | Next.js production build, `output: "standalone"`, Node 22 image |
| API and worker | One Python 3.13 image. API command runs uvicorn with one worker. Worker command runs `deeptutor.platform.worker` |
| Google sign-in | OpenID Connect authorization code flow with PKCE, state, and nonce. Library: `authlib`. Only Google identities with `email_verified=true` are accepted |
| Google linking | Same verified email as an existing password account: link only if that account is verified. Otherwise refuse with `account_link_required` |
| Verification | Existing `verification` identity token. Required before course creation, invite creation, invite acceptance, or upload |
| Rate limits | Redis fixed window. Sign-in 10 per 15 min per IP and per email. Sign-up 5 per hour per IP. Verification resend 3 per hour per account. Password reset 5 per hour per email. Invites 20 per day per creator. Auth limits fail closed when Redis is unavailable |
| Sign-up challenge | Cloudflare Turnstile server-side verification. `SIGNUP_CHALLENGE=turnstile` in production. Startup fails if the secret is missing |
| Invites | New table `platform_course_invites`. Token stored as digest. Expires 7 days. Accepting creates the existing `CourseGrant` with `scope='user'` and `target_id` = accepting user. Email must match the accepting account's verified email |
| Invite email | Sent by the worker from the existing outbox. Token never logged |
| Upstream calls in web | Removed from product screens. Any feature that needs them is hidden in the MVP |
| Email | SMTP through an environment-configured provider. Mailpit is local only |
| Storage | MinIO unmodified from the pinned release. Legal sign-off on AGPL is a go-live blocker. S3 adapter stays generic, so the store can be swapped by configuration |
| Scanning | ClamAV. Uploads stay quarantined when the scanner is unavailable |
| Backups | Nightly: `pg_dump -Fc`, MinIO data, DeepTutor state directory. Encrypted with `age`, copied with `rclone` to the owner-chosen destination. Pruned to 30 days |
| Deploy | Manual `deploy.sh` over SSH from a tagged git checkout. Build on server. Migrations run before the new containers start |
| Lint gate | Fix web lint errors (176) and Python ruff errors (100, format 63 files) before first deploy. Ruff pinned to 0.16.0 to match CI |

## Owner-blocked items (not decided here)

Go-live needs these from the owner. Development uses placeholders:

1. Domain name.
2. SMTP provider account and credentials.
3. Google OAuth client (client ID and secret).
4. Cloudflare Turnstile site and secret keys (new blocker from this plan).
5. Server provider and size (at least 8 GB RAM).
6. MinIO AGPL legal sign-off.
7. Off-server backup destination and credentials.
8. Who holds SSH access.

## Review Focus

1. Google sign-in with an email that matches an unverified password account. Expected: refused with `account_link_required`, no link, no session.
2. Invite accepted by a signed-in account whose verified email differs from the invited email. Expected: 403, no grant.
3. Expired, reused, or revoked invite or verification token. Expected: 410, no grant, no state change.
4. Sign-in attempts from one IP across many emails. Expected: 429 after the per-IP limit, with the email not revealed.
5. Upload while ClamAV is unreachable. Expected: object stays quarantined, not published, not downloadable.

Each line has a test in the owning task below.

---

## Workstream B: Backend (owner: backend worker)

Owns: `application/deeptutor/platform/identity/`, `application/deeptutor/platform/sharing/`, `application/deeptutor/platform/courses/`, `application/deeptutor/platform/assets/`, `application/deeptutor/platform/events/`, `application/deeptutor/platform/worker.py`, new `application/deeptutor/platform/ratelimit.py`, new `application/deeptutor/platform/challenge.py`, `application/platform_migrations/versions/0010_*.py` and `0011_*.py`, `application/requirements/platform.txt`, `application/requirements/platform-dev.txt`, and the Python lint fixes under `application/deeptutor/platform/`.

### Task B1: Rate limiter

**Files:**
- Create: `application/deeptutor/platform/ratelimit.py`
- Test: `application/tests/platform/test_ratelimit.py`

**Interfaces:**
- Produces: `class RateDecision` with `allowed: bool`, `retry_after: int`. `class RateLimiter` with `__init__(self, redis_client)` and `hit(self, key: str, limit: int, window_seconds: int) -> RateDecision`. Raises `PlatformError("rate_limited", ...)` through a helper `enforce(limiter, key, limit, window_seconds)` used by routers.

- [ ] **Step 1: Write failing tests**
  - `test_fourth_hit_in_window_is_denied`: limit 3, four hits, fourth `allowed is False`, `retry_after > 0`.
  - `test_window_resets`: after the window expires, next hit is allowed.
  - `test_redis_unavailable_fails_closed`: a client raising `redis.RedisError` yields `allowed is False` when `fail_closed=True`.
- [ ] **Step 2: Run tests, verify they fail** (`pytest application/tests/platform/test_ratelimit.py -v`).
- [ ] **Step 3: Implement** with `INCR` plus `EXPIRE` on first hit, key prefix `mt:rl:`.
- [ ] **Step 4: Run tests, verify they pass.**

### Task B2: Verification gate

**Files:**
- Modify: `application/deeptutor/platform/dependencies.py` (add `require_verified`)
- Modify: `application/deeptutor/platform/courses/router.py`, `application/deeptutor/platform/assets/router.py`
- Test: `application/tests/platform/test_verification_gate.py`

**Interfaces:**
- Produces: `require_verified(actor) -> Actor`. Raises `PlatformError("email_not_verified", ..., status=403)` when `actor.email_verified` is false. Actor must carry `email_verified`; add it to the actor model if absent.

- [ ] **Step 1: Write failing tests** for course create, asset upload, and invite create (added in B5) each returning 403 `email_not_verified` for an unverified user.
- [ ] **Step 2: Run, verify failure.**
- [ ] **Step 3: Apply the dependency** to those routes.
- [ ] **Step 4: Run, verify pass.**

### Task B3: Migration 0010 and Google identity model

**Files:**
- Create: `application/platform_migrations/versions/0010_google_identity.py`
- Modify: `application/deeptutor/platform/identity/models.py`
- Test: `application/tests/platform/test_migrations_0010.py`

**Interfaces:**
- Produces: table `platform_external_identities` with columns `id UUID PK`, `user_id UUID FK platform_users.id`, `provider VARCHAR(20)`, `subject VARCHAR(255)`, `email_at_link VARCHAR(320)`, `created_at timestamptz`. Unique `(provider, subject)`. Model class `ExternalIdentity`.

- [ ] **Step 1: Write failing test**: upgrade to 0010 creates the table with the unique constraint; downgrade to 0009 drops it.
- [ ] **Step 2: Run, verify failure.**
- [ ] **Step 3: Write migration and model.**
- [ ] **Step 4: Run upgrade, downgrade, upgrade against the test database. Verify pass.**

### Task B4: Google sign-in

**Files:**
- Create: `application/deeptutor/platform/identity/google.py`
- Modify: `application/deeptutor/platform/identity/router.py` (add two routes)
- Modify: `application/requirements/platform.txt` (add `authlib==<pinned>`)
- Test: `application/tests/platform/test_google_login.py`

**Interfaces:**
- Routes: `GET /api/v1/auth/google/start` (302 to Google; sets a signed, 10-minute, HttpOnly, SameSite=Lax cookie holding state, nonce, and PKCE verifier). `GET /api/v1/auth/google/callback?code&state` (exchanges code, validates id_token signature via Google JWKS, checks `iss`, `aud`, `nonce`, `exp`, `email_verified`).
- Config: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_BASE_URL`. Discovery: `https://accounts.google.com/.well-known/openid-configuration`.
- Link rules: no existing identity and no user with that email: create user with `email_verified=True` and a membership with a new tenant. Existing user with same email: link only if `email_verified` is true there, otherwise raise `PlatformError("account_link_required", status=409)`. Existing identity: sign in.

- [ ] **Step 1: Write failing tests** with a stubbed token exchange and JWKS: new user created verified; unverified password account with same email → 409 `account_link_required` and no session; verified password account → linked; tampered `state` → 400; Google `email_verified=false` → 403.
- [ ] **Step 2: Run, verify failure.**
- [ ] **Step 3: Implement** routes and helpers.
- [ ] **Step 4: Run, verify pass.**

### Task B5: Turnstile sign-up challenge

**Files:**
- Create: `application/deeptutor/platform/challenge.py`
- Modify: `application/deeptutor/platform/identity/router.py` (sign-up calls challenge when enabled)
- Test: `application/tests/platform/test_challenge.py`

**Interfaces:**
- Produces: `async verify_turnstile(token: str, remote_ip: str, settings) -> bool` posting to `https://challenges.cloudflare.com/turnstile/v0/siteverify`. Config: `SIGNUP_CHALLENGE` (`off` or `turnstile`), `TURNSTILE_SECRET_KEY`. Startup check: `turnstile` with empty secret raises `ConfigError` at app creation.

- [ ] **Step 1: Write failing tests** with mocked HTTP: success accepted; failure → 403 `challenge_failed`; missing secret with `turnstile` → app creation raises.
- [ ] **Step 2: Run, verify failure.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, verify pass.**

### Task B6: Migration 0011 and course invites

**Files:**
- Create: `application/platform_migrations/versions/0011_course_invites.py`
- Create: `application/deeptutor/platform/sharing/invites.py`
- Modify: `application/deeptutor/platform/sharing/router.py` (add routes)
- Modify: `application/deeptutor/platform/sharing/models.py` (add `CourseInvite`)
- Test: `application/tests/platform/test_course_invites.py`

**Interfaces:**
- Table `platform_course_invites`: `id UUID PK`, `course_id FK platform_courses.id`, `source_tenant_id FK platform_tenants.id`, `created_by FK platform_users.id`, `invited_email VARCHAR(320)`, `token_digest VARCHAR(64) UNIQUE`, `actions JSONB`, `expires_at timestamptz`, `accepted_by UUID FK platform_users.id NULL`, `accepted_at timestamptz NULL`, `revoked_at timestamptz NULL`, `created_at timestamptz`.
- Routes: `POST /api/v1/courses/{course_id}/invites` body `{email, actions}`, returns 202, requires `require_verified`, rate limit 20 per day per creator (`B1`). Emits outbox event `invite.created`. `POST /api/v1/invites/{token}/accept` requires session and `require_verified`, requires `actor.email == invited_email` (case-folded), creates `CourseGrant(scope='user', target_id=actor.user_id, token_digest=None)`, sets `accepted_at`.
- Failure codes: wrong email 403 `invite_email_mismatch`, expired/accepted/revoked 410 `invite_unavailable`.

- [ ] **Step 1: Write failing tests**: create invite (verified creator) returns 202; accept with matching verified email creates a grant readable by the invitee; wrong email → 403; reuse → 410; expired → 410; unverified creator → 403.
- [ ] **Step 2: Run, verify failure.**
- [ ] **Step 3: Implement migration, model, service, and routes.**
- [ ] **Step 4: Run tests and migration up, down, up. Verify pass.**

### Task B7: Invite email from outbox

**Files:**
- Modify: `application/deeptutor/platform/worker.py` (handle `invite.created`)
- Modify: `application/deeptutor/platform/events/outbox.py` if the event type needs registering
- Test: `application/tests/platform/test_invite_email.py`

**Interfaces:**
- Handler `send_invite_email(event_payload) -> None` builds the accept link `{PUBLIC_BASE_URL}/invites/{token}` and sends through SMTP settings `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`. The token is included in the link only, never logged.

- [ ] **Step 1: Write failing test** against Mailpit (test-only): one message delivered to the invited address; log output contains no token.
- [ ] **Step 2: Run, verify failure.**
- [ ] **Step 3: Implement handler.**
- [ ] **Step 4: Run, verify pass.**

### Task B8: Asset quarantine when scanner is down

**Files:**
- Modify: `application/deeptutor/platform/assets/service.py` (only if the current behavior does not already match)
- Test: `application/tests/platform/test_asset_quarantine.py`

- [ ] **Step 1: Write failing test**: with the scanner unreachable, upload is stored in quarantine state, `download` returns 403 or 404, and no public or user-visible URL is produced.
- [ ] **Step 2: Run, verify failure or confirm existing behavior passes.** If it already passes, record that in the test file header and move on.
- [ ] **Step 3: Fix if needed.**
- [ ] **Step 4: Run, verify pass.**

### Task B9: Python lint gate

**Files:** Modify files under `application/deeptutor/platform/` reported by ruff.

- [ ] **Step 1: Install ruff 0.16.0** into the project virtual environment (matches CI).
- [ ] **Step 2: Run** `ruff check application/deeptutor/platform` and `ruff format --check application/deeptutor/platform`. Record counts.
- [ ] **Step 3: Fix all errors** (I001 import order, E702, F401). Run `ruff format` on platform files.
- [ ] **Step 4: Verify** `ruff check` and `ruff format --check` exit 0 for `application/deeptutor/platform`. Run `lint-imports` and `python scripts/check_architecture.py` and record exit codes.

---

## Workstream W: Web (owner: web worker)

Owns: `application/web/**`. Does not touch `application/deeptutor/**` or `deploy/**`.

### Task W1: Upstream call audit

**Files:**
- Create: `docs/implementation/UPSTREAM_CALLS.md`
- Modify: `application/web/lib/proxy-policy.ts` (only to block the listed prefixes for product routes)
- Test: `application/web/tests/product-upstream-calls.test.ts`

Audit every web reference to upstream paths, including `book-api.ts`, `mastery-ws.ts`, `TurnRuntimeClient.ts`, `PartnerChat.tsx`, `use-book-stream.ts`, `quiz-judge.ts`, `useKnowledgeProgress.ts`, and `features/chat/transport`. For each: caller, product screen, decision (`remove` or `reroute to platform API`).

- [ ] **Step 1: Write the audit table** into `UPSTREAM_CALLS.md`.
- [ ] **Step 2: Write failing test** asserting no product page or product component imports a blocked upstream path.
- [ ] **Step 3: Remove or reroute** the calls; hide features that need upstream routes in the MVP.
- [ ] **Step 4: Run** `npm test` in `application/web` (via `runtime/Invoke-Npm.ps1`), verify pass.

### Task W2: Sign-in, sign-up, Google button, verify-email page

**Files:**
- Create or modify under `application/web/features/platform/auth/`
- Test: component tests under `application/web/tests/platform/auth.test.tsx`

**Interfaces:**
- Google button links to `/api/v1/auth/google/start`. Sign-up shows the Turnstile widget when `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set and sends the token with the request.
- Verify-email page reads `?token=` and calls `POST /api/v1/auth/verification/confirm`.
- Errors shown: `account_link_required`, `challenge_failed`, `rate_limited` (with retry time), `email_not_verified`.

- [ ] **Step 1: Write failing component tests** for each error code message and the Google link target.
- [ ] **Step 2: Run, verify failure.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, verify pass.**

### Task W3: Invite UI

**Files:**
- Create under `application/web/features/platform/sharing/invites/` and `application/web/app/invites/[token]/page.tsx`
- Test: `application/web/tests/platform/invites.test.tsx`

**Interfaces:**
- Course settings: email field plus "Invite" calling `POST /api/v1/courses/{id}/invites`.
- Accept page calls `POST /api/v1/invites/{token}/accept`. Shows `invite_email_mismatch` and `invite_unavailable` messages.

- [ ] **Step 1: Write failing tests** for invite submit and each accept error.
- [ ] **Step 2: Run, verify failure.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, verify pass.**

### Task W4: Production build

**Files:** Modify `application/web/next.config.*` to set `output: "standalone"`.

- [ ] **Step 1: Set output mode.**
- [ ] **Step 2: Run** `npm run build` via `runtime/Invoke-Npm.ps1`. Verify exit 0 and `.next/standalone` exists.

### Task W5: Web lint gate

**Files:** Modify files under `application/web/` reported by `npm run lint` errors.

- [ ] **Step 1: Run** `npm run lint` and record the error count (currently 176).
- [ ] **Step 2: Fix all errors** (react-hooks set-state-in-effect, refs during render, memoization, use-before-declaration, impure render calls, component created during render). Do not disable rules.
- [ ] **Step 3: Verify** `npm run lint` exits 0 with zero errors. Warnings are allowed and recorded in the log.
- [ ] **Step 4: Run** `npm run typecheck` and `npm test`. Verify exit 0.

---

## Workstream D: Deploy (owner: deploy worker)

Owns: `deploy/**`, `docs/operations/CLOUD_MVP_RUNBOOK.md`. Does not change product code. Requests changes from backend or web owners through the orchestrator.

### Task D1: Product images

**Files:**
- Create: `deploy/Dockerfile.api` (Python 3.13 slim, pinned digest, installs `requirements/full.txt`, `requirements/platform.txt`, `pip install -e . --no-deps`; default command `uvicorn deeptutor.platform.app:create_app --factory --host 0.0.0.0 --port 8000 --workers 1`)
- Create: `deploy/Dockerfile.web` (Node 22 slim, pinned digest, `npm ci --legacy-peer-deps`, `npm run build`, runs `node .next/standalone/server.js` on port 3000)
- Test: build both images.

- [ ] **Step 1: Build** `docker build -f deploy/Dockerfile.api application` and `-f deploy/Dockerfile.web application/web`. Verify exit 0.
- [ ] **Step 2: Run** each container with a dummy env and confirm the process starts.

### Task D2: Production Compose

**Files:**
- Create: `deploy/compose.prod.yaml`
- Create: `deploy/.env.example` (placeholder values only)

Services: `caddy`, `web`, `api`, `worker`, `postgres`, `redis`, `minio`, `clamav`. Only `caddy` publishes ports 80 and 443. Every service has a healthcheck and `restart: unless-stopped`. Named volumes for postgres, redis, minio, clamav, and the DeepTutor state directory.

- [ ] **Step 1: Validate** `docker compose -f deploy/compose.prod.yaml --env-file deploy/.env.example config --quiet` exit 0.
- [ ] **Step 2: Verify** no backing service publishes a host port (check the rendered config with `--quiet` off, and do not print secrets).

### Task D3: Caddy

**Files:**
- Create: `deploy/Caddyfile`

Routes `/api/*` to `api:8000` and everything else to `web:3000`. Sets HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors` CSP. Uses `tls internal` when `CADDY_TLS=internal`.

- [ ] **Step 1: Validate** with `caddy validate` in the Caddy image. Exit 0.

### Task D4: Deploy, backup, and restore scripts

**Files:**
- Create: `deploy/scripts/deploy.sh`, `deploy/scripts/backup.sh`, `deploy/scripts/restore-rehearsal.sh`

- `deploy.sh <tag>`: checkout tag, build images, run `alembic upgrade head` in a one-off api container, `docker compose up -d --wait`, smoke check `GET /api/v1/health`.
- `backup.sh`: `pg_dump -Fc`, MinIO data copy, DeepTutor state tar, encrypt with `age`, copy with `rclone`, prune files older than 30 days.
- `restore-rehearsal.sh`: restore the latest backup into a scratch stack, run the smoke check, and confirm a deleted-account marker from the deletion ledger is still suppressed.

- [ ] **Step 1: Run** `backup.sh` against the local prod stack with synthetic data. Exit 0.
- [ ] **Step 2: Run** `restore-rehearsal.sh` on the same backup. Record exit code and the suppression check result.

### Task D5: Local production rehearsal

- [ ] **Step 1: Bring up** the stack with `CADDY_TLS=internal` and `PUBLIC_HOST=localhost`.
- [ ] **Step 2: Verify** `curl -k https://localhost/api/v1/health` returns 200 and the web root returns 200. Record both.

### Task D6: Runbook

**Files:** Create `docs/operations/CLOUD_MVP_RUNBOOK.md`

Covers Ubuntu 24.04 setup, ufw rules, SSH key-only, unattended security updates, secret file creation, first deploy, rollback to the previous tag, backup timer, and the restore rehearsal. Records owner-blocked items as placeholders only.

---

## Integration gate (orchestrator)

Run only after all workstream tasks report done.

- [ ] Web: `npm run lint` (0 errors), `npm run typecheck`, `npm test`, `npm run build`.
- [ ] Python: `ruff check` and `ruff format --check` for `application/deeptutor/platform`, `lint-imports`, `scripts/check_architecture.py`, platform pytest suites on the real PostgreSQL test database.
- [ ] Migrations: upgrade head, full downgrade, upgrade head on a throwaway database through 0011.
- [ ] Compose: `deploy/compose.prod.yaml` renders with the example env.
- [ ] Journey with models off, on the local production rehearsal: sign up, verify, create course, invite a second account, accept, take a quiz, reload.
- [ ] Backup and restore rehearsal on synthetic data, with the deletion suppression check.
- [ ] Independent security review of the auth, invite, and upload paths, before the public URL is shared.
- [ ] Owner-blocked items resolved, then the first deploy to the VPS with smoke checks recorded.

Each check's command, exit code, and failures go to `docs/implementation/VALIDATION.md` and `PROGRESS.md`.
