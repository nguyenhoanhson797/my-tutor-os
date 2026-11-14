# Plan 1: Contracts and BE foundation (mytutoros-api) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new `mytutoros-api` repo on the course stack with RS256 bearer auth, accounts, workspaces, Google sign-in, delegations, introspection for the Agent, an append-only audit table and the deletion ledger on a versioned bucket, tested on Postgres, Redis and MinIO.

**Architecture:** Session 09 layout (`app/main.py`, `core/`, `routers/`, `services/`, `dependencies.py`) with synchronous SQLAlchemy 2.1 on Postgres, Redis for rate limits and token revocation, and S3 (MinIO locally) for the ledger. Only BE issues user identity; the Agent verifies BE tokens with the published JWKS and asks BE to introspect them.

**Tech Stack:** Python 3.12, uv, FastAPI 0.162, SQLAlchemy 2.1.6, psycopg 3.3.3, Alembic 1.18.4, redis 6.4.0, boto3 1.43.123, PyJWT[crypto] 2.15.1, pwdlib[argon2] 0.3.1, httpx 0.28.1, pytest 9.1.1, ruff 0.16.0, Docker Compose for Postgres/Redis/MinIO.

**Spec:** `docs/superpowers/specs/2026-11-14-three-repo-split-design.md` (sections 3, 7, 8.1-8.3, 10, 11.2, 13, 15, 16 phases P1-P2).

**Repo:** `C:\Users\LENOVO\Desktop\mytutoros-api` (sibling of the hub). The owner creates the GitHub remote in P0; this plan never pushes.

**Behavior source:** today's product API in `my-tutor-os\application\mytutoros\platform` (`P` below) and its tests in `my-tutor-os\application\tests\platform` (`T` below). "Port" means keep the rule and the numbers, rewrite the code in this repo's layout.

## Decisions this plan makes beyond the spec

1. **Introspection instead of a token-version route.** The Agent calls `POST /api/v1/internal/introspect` (RFC 7662 shape) with the user's token; BE runs the same checks as `current_actor` and returns `{active, sub, wid, exp}`. It covers `tv`, logout, deletion, ledger and membership in one call.
2. **Logout with bearer tokens.** `POST /auth/logout` puts the token's `jti` in Redis until `exp`. New `POST /auth/logout-all` bumps `tv`.
3. **Google sign-in ends with a one-time code.** The callback redirects to `PUBLIC_BASE_URL/auth/google/complete?code=…`; FE exchanges it at `POST /auth/google/exchange` for a token. Code: 60 s, single use, stored hashed in Redis. Tokens never travel in URLs.
4. **Errors keep today's machine codes.** Problem Details carry an extension member `code` (today's `code`, e.g. `email_not_verified`) and, on 429, `retry_after_seconds` plus a `Retry-After` header. `type` stays `about:blank` as in the course.
5. **No anonymous sessions and no CSRF.** Bearer tokens remove both; the anonymous-session limit goes away.
6. **`POST /workspaces` requires a verified email**, as `POST /organizations` does today (today's `/workspaces` skips the check).
7. **Ledger format.** Each append writes one immutable JSON object `ledger/events/<UTC yyyymmddTHHMMSSffffffZ>-<uuid4>.json` = `{subject_id, at, stores}` to a versioned bucket. Readers fold events per subject (union of stores, first `at` = `deleted_at`) and refresh incrementally with `StartAfter` on the last key.
8. **Sync SQLAlchemy**, plain `def` routes (FastAPI runs them in a thread pool), as today's code.
9. **Google ID tokens verified with PyJWT** (`PyJWKClient`), not authlib.
10. **Settings names without the `PLATFORM_` prefix**, course style.

## Global Constraints

- Python `==3.12.*`; uv; exact pins; committed `uv.lock`; `.python-version`; `[tool.uv] package = false`; `[tool.fastapi] entrypoint = "app.main:app"`.
- Pins: `fastapi[standard]==0.162.0`, `uvicorn==0.54.0`, `pydantic-settings==2.16.2`, `pyjwt[crypto]==2.15.1`, `pwdlib[argon2]==0.3.1`, `httpx==0.28.1`, `SQLAlchemy==2.1.6`, `psycopg[binary]==3.3.3`, `alembic==1.18.4`, `redis==6.4.0`, `boto3==1.43.123`; dev: `pytest==9.1.1`, `ruff==0.16.0`.
- Logging: `logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(name)s | %(message)s")`; `httpx` at WARNING; never log tokens, keys, passwords, identity tokens or message text.
- Errors: `application/problem+json` `{type, title, status, detail, instance, request_id, code[, errors][, retry_after_seconds]}`; header `X-Request-ID` on every response.
- Tokens: RS256 only, `algorithms=["RS256"]` pinned, `iss`, `aud` and `kid` checked. User token: `iss "mytutoros-api"`, `sub`, `name`, `wid`, `tv`, `jti`, `aud ["mytutoros-api", "mytutoros-agent"]`, `exp` 30 min. Service tokens 5 min with `jti`.
- No route issues a token on signup. Unverified accounts may sign in.
- Passwords: Argon2 (`PasswordHash.recommended()`), 12 to 1024 characters (`len`), dummy-hash verify for unknown emails.
- Emails: `strip().casefold()` everywhere; only `@` is checked.
- Limits (Redis fixed window, fail closed with 503): login `login-ip:<ip>` 10 per 15 min counting every attempt; per-email lock after 10 wrong passwords with delays 1, 2, 4, 8, 16, 30 s (cap 30); signup `signup-ip:<ip>` 5/h checked before the challenge; verification resend `verify:<user_id>` 3/h; recovery `recovery:<sha256(email)>` 5/h for every address; delegations `delegate:<user_id>` 60/h. Key prefix `mt:rl:`.
- Identity tokens: `token_urlsafe(48)`, sha256 digest stored, 30 min, single use, purpose-bound (`verification` | `recovery`).
- Health: `GET /api/v1/health` → `{"status":"ok"}`; `GET /api/v1/ready` → 200 or 503 with checks for database, redis, storage, ledger.
- `/docs`, `/redoc` and `/openapi.json` are off when `ENVIRONMENT=production`.
- `MAINTENANCE=true` → every request returns 503 `service_unavailable`.
- Request bodies over 2 MiB → 413 `payload_too_large`.
- Ruff line length 120. Pytest markers `security`, `integration`, `live`; `--strict-markers`.
- Lean testing: port the named security tests; add a test only for a named failure.

## Review Focus

1. **Email variants** (`" Alice@Example.COM "`) must hit the same account in signup, login, the per-email lock, recovery and Google linking. Test in Tasks 7, 8, 9, 11.
2. **Two signups racing on one email** must both get the enumeration-safe 201, never 409. Test in Task 7.
3. **Redis down** must make every limited route return 503 and `/ready` report `redis: failed`; login must never fall back to "no limit". Test in Tasks 6 and 15.
4. **Password edges:** 11 characters → 422, 12 and 1024 → accepted, 1025 → 422, non-ASCII counted by `len`. Test in Task 5.
5. **Algorithm confusion:** a token with `alg: none`, or HS256 signed with the public key as secret, is refused. Test in Task 5.

---

## File structure (`mytutoros-api`)

```text
pyproject.toml  uv.lock  .python-version  .env.example  .gitignore  README.md  compose.yaml  alembic.ini
.vscode/settings.json
.github/workflows/ci.yml
compose/initdb/01-test-db.sql            creates mytutoros_api_test
app/
  main.py                                app factory create_app(), lifespan, middleware, routers
  openapi.py                             python -m app.openapi > openapi.json
  core/config.py                         Settings, get_settings()
  core/errors.py                         ApiError, problem(), handlers
  core/middleware.py                     request id, maintenance, body limit
  core/db.py                             Base, make_engine(), session dependency
  core/security.py                       passwords, user/delegated token issue + verify, JWKS
  core/service_tokens.py                 verify Agent service tokens
  core/ratelimit.py                      RateLimiter, lock ladder, token denylist
  core/clientip.py                       client_ip()
  core/permissions.py                    roles → permissions, require()
  models/identity.py                     User, Workspace, Membership, IdentityToken, ExternalIdentity
  models/audit.py                        AuditEvent
  models/agent.py                        AgentAbility, Delegation
  schemas/auth.py  schemas/workspaces.py schemas/internal.py
  services/identity.py                   accounts, authentication, identity tokens, token versions
  services/mail.py                       Mailer protocol, SmtpMailer, MemoryMailer
  services/challenge.py                  Turnstile
  services/audit.py                      record()
  services/google.py                     state seal, PKCE, id_token verify, sign-in/link
  services/delegations.py                issue, finish, verify_delegated
  services/ledger.py                     Ledger (bucket events), reconcilers, replay
  dependencies.py                        SessionDep, CurrentActor, VerifiedActor, ServiceCaller
  routers/health.py  routers/auth.py  routers/google.py  routers/workspaces.py  routers/internal.py
  ledger_cli.py                          python -m app.ledger_cli replay
migrations/env.py  migrations/versions/0001_foundation.py
tests/conftest.py  tests/test_*.py
```

---

### Task 1: Contracts document (hub)

**Files:**
- Create: `C:\Users\LENOVO\Desktop\my-tutor-os\docs\contracts\01-be-foundation.md`

**Interfaces:**
- Produces: the reference every later task and the Agent plan cite: token claim tables, Problem Details shape with `code`, route table for auth, workspaces, internal and health, limits table, ledger object format.
- Not here: the rest of P1 (Agent API, SSE and jobs events, MCP tool list, capability manifest, limits model, attack catalog skeleton). Each is written as the first task of the plan that builds it (Agent foundation; BE jobs, limits and MCP), and the owner reviews it before that plan runs.

- [ ] **Step 1: Write the document** with these sections, values copied from Global Constraints and "Decisions" above: (1) user, delegated and service token claims; (2) JWKS at `GET /api/v1/.well-known/jwks.json`; (3) Problem Details and the code → status table (`unauthenticated` 401, `forbidden` 403, `not_found` 404, `conflict` 409, `idempotency_conflict` 409, `revision_conflict` 412, `validation_error` 422, `payload_too_large` 413, `rate_limited` 429, `service_unavailable` 503, `provider_unavailable` 503, `challenge_failed` 403, `email_not_verified` 403, `google_email_unverified` 403, `account_link_required` 409, `invalid_state` 400, other codes 400); (4) the route table from Tasks 7-15; (5) limits; (6) ledger event object; (7) what the Agent must do: verify with JWKS, then introspect (cache 60 s per `jti`).
- [ ] **Step 2: Commit in the hub**

```bash
git -C C:\Users\LENOVO\Desktop\my-tutor-os add docs/contracts/01-be-foundation.md
git -C C:\Users\LENOVO\Desktop\my-tutor-os commit -m "docs: add the BE foundation contracts"
```

---

### Task 2: Repo scaffold, settings, liveness, CI

**Files:**
- Create: `pyproject.toml`, `.python-version` (`3.12`), `.gitignore`, `.env.example`, `.vscode/settings.json`, `compose.yaml`, `compose/initdb/01-test-db.sql`, `README.md`, `app/__init__.py`, `app/main.py`, `app/core/config.py`, `app/routers/health.py`, `.github/workflows/ci.yml`
- Test: `tests/test_health.py`

**Interfaces:**
- Produces: `create_app(settings: Settings | None = None) -> FastAPI`; module-level `app = create_app()`; `Settings` fields (all later tasks add theirs here and to `.env.example`): `environment: Literal["development","test","production"] = "development"`, `database_url: str = Field(min_length=1)`, `redis_url: str = Field(min_length=1)`, `frontend_origins: list[str] = ["http://localhost:3000"]`, `public_base_url: str = "http://localhost:3000"`, `maintenance: bool = False`; `get_settings() -> Settings` with `@lru_cache`.

- [ ] **Step 1: Create the repo and tooling.** `git init`; `pyproject.toml` with the Global Constraints pins, `[tool.uv] package = false`, `[tool.fastapi] entrypoint = "app.main:app"`, `[dependency-groups] dev = ["pytest==9.1.1", "ruff==0.16.0"]`, `[tool.ruff] line-length = 120`, `[tool.pytest.ini_options] addopts = "--strict-markers"`, markers `security`, `integration`, `live`. `compose.yaml`: Postgres 17, Redis 7 and MinIO with the image tags used in `my-tutor-os/deploy/compose.prod.yaml`, ports 5432, 6379, 9000, healthchecks; `compose/initdb/01-test-db.sql` creates `mytutoros_api_test`. Run `uv lock` and `uv sync`.

- [ ] **Step 2: Write the failing test**

```python
def test_health_returns_ok(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
```

with `tests/conftest.py` providing `make_settings(**overrides) -> Settings` (test defaults: `environment="test"`, `database_url` = the `mytutoros_api_test` URL, `redis_url="redis://localhost:6379/15"`) and a `client` fixture = `TestClient(create_app(make_settings()))`. Every later task that adds a required setting adds its test default to `make_settings`, so earlier tests keep passing.

- [ ] **Step 3: Run it to verify it fails**

Run: `uv run pytest tests/test_health.py -v`
Expected: FAIL (`ModuleNotFoundError: app.main` or 404).

- [ ] **Step 4: Implement** `create_app` (course logging setup, lifespan that stores `settings` on `app.state`, `include_router(health.router, prefix="/api/v1")`) and `routers/health.py` `GET /health`.

- [ ] **Step 5: Run it to verify it passes**

Run: `uv run pytest tests/test_health.py -v` → PASS. Run `uv run ruff check .` → no findings.

- [ ] **Step 6: CI.** `.github/workflows/ci.yml`: on push/PR; job with service containers postgres:17, redis:7, minio; steps `astral-sh/setup-uv`, `uv sync --frozen`, `uv run ruff check .`, `uv run pytest -m "not live"`. No secrets. README: purpose, `docker compose up -d --wait`, `uv sync`, `uv run fastapi dev`, `uv run pytest`.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "chore: scaffold mytutoros-api on the course stack with liveness and CI"
```

---

### Task 3: Problem Details, request id, maintenance, body limit

**Files:**
- Create: `app/core/errors.py`, `app/core/middleware.py`
- Modify: `app/main.py`
- Test: `tests/test_errors.py`

**Interfaces:**
- Produces: `class ApiError(Exception)` with `__init__(self, code: str, detail: str | None = None, *, status: int | None = None, headers: dict[str, str] | None = None, **extra)` and attributes `code`, `status` (from `STATUS_BY_CODE` unless given), `detail`, `headers`, `extra` (merged into the body); `STATUS_BY_CODE: dict[str, int]` (Task 1 table); `problem(status: int, code: str, detail: str, instance: str, request_id: str, **extra) -> dict`; `add_error_handlers(app: FastAPI) -> None`; `request.state.request_id: str`; one INFO log line per request: `<request_id> <method> <path> -> <status> <ms> ms` (path only, no query string).

- [ ] **Step 1: Write the failing tests**

```python
def test_api_error_is_problem_details_with_code(client_with_route):
    r = client_with_route.get("/boom/email_not_verified")
    assert r.status_code == 403
    assert r.headers["content-type"] == "application/problem+json"
    body = r.json()
    assert body["type"] == "about:blank" and body["code"] == "email_not_verified" and body["status"] == 403
    assert body["request_id"] == r.headers["X-Request-ID"]

def test_validation_error_lists_errors(client_with_route):
    r = client_with_route.post("/echo", json={"unexpected": 1})
    assert r.status_code == 422 and r.json()["code"] == "validation_error" and r.json()["errors"]

def test_unknown_route_is_problem_404(client):
    assert client.get("/api/v1/nope").json()["code"] == "not_found"

def test_unhandled_error_hides_detail(client_with_route):
    r = client_with_route.get("/crash")
    assert r.status_code == 500 and "Traceback" not in r.text and r.json()["code"] == "internal_error"

def test_maintenance_returns_503_everywhere(maintenance_client):
    r = maintenance_client.get("/api/v1/health")
    assert r.status_code == 503 and r.json()["code"] == "service_unavailable"

def test_body_over_2_mib_is_413(client_with_route):
    r = client_with_route.post("/echo", content=b"x" * (2 * 1024 * 1024 + 1), headers={"content-type": "application/json"})
    assert r.status_code == 413 and r.json()["code"] == "payload_too_large"
```

`client_with_route` adds test-only routes `/boom/{code}` (raises `ApiError(code)`), `/echo` (body model with `extra="forbid"`), `/crash` (raises `RuntimeError`).

- [ ] **Step 2: Run to verify they fail**: `uv run pytest tests/test_errors.py -v` → FAIL.
- [ ] **Step 3: Implement.** Handlers for `ApiError`, Starlette `HTTPException` (404 → `not_found`, 405 → `method_not_allowed`), `RequestValidationError` (`errors: [{loc, msg}]`), `IntegrityError` → 409 `conflict`, and `Exception` → 500 `internal_error` with the class name logged only. Pure ASGI middleware, outermost first: request id (uuid4, header `X-Request-ID`), maintenance (503), body limit (2 MiB, counts streamed bytes). Response header `X-Content-Type-Options: nosniff` on every response.
- [ ] **Step 4: Run to verify they pass**: same command → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add RFC 9457 errors with codes, request ids, maintenance mode and body limit"`

---

### Task 4: Database, models and migration 0001

**Files:**
- Create: `app/core/db.py`, `app/models/__init__.py`, `app/models/identity.py`, `app/models/audit.py`, `app/models/agent.py`, `alembic.ini`, `migrations/env.py`, `migrations/versions/0001_foundation.py`
- Modify: `tests/conftest.py`
- Test: `tests/test_migrations.py`

**Interfaces:**
- Produces: `class Base(DeclarativeBase)`; `make_engine(url: str) -> Engine` (`pool_pre_ping=True`); `session_factory(engine) -> sessionmaker[Session]` (`expire_on_commit=False`); dependency `get_session(request) -> Iterator[Session]` (commit on success, rollback on error); `SessionDep = Annotated[Session, Depends(get_session)]`.
- Tables (UUID PKs, `timestamptz` with `server_default now()`):
  - `users`: `id`, `email` varchar(320) unique, `display_name` varchar(120), `password_hash` varchar(256), `email_verified` bool default false, `is_operator` bool default false, `disabled` bool default false, `deleted_at` null, `token_version` int not null default 0, `created_at`.
  - `workspaces`: `id`, `name` varchar(120), `kind` varchar(20) check in (`personal`, `organization`), `created_at`.
  - `memberships`: `id`, `workspace_id` FK, `user_id` FK, `role` varchar(20) check in (`owner`,`admin`,`creator`,`learner`,`viewer`), `created_at`, `revoked_at` null; unique (`workspace_id`, `user_id`); index on `user_id`.
  - `identity_tokens`: `id`, `user_id` FK (index), `purpose` check in (`verification`,`recovery`), `token_digest` char(64) unique, `expires_at`, `consumed_at` null, `created_at`.
  - `external_identities`: `id`, `user_id` FK (index), `provider` varchar(20), `subject` varchar(255), `email_at_link` varchar(320), `created_at`; unique (`provider`, `subject`).
  - `audit_events`: `id` bigint identity, `at`, `actor_id` uuid null, `workspace_id` uuid null, `action` varchar(80), `target` varchar(200) null, `outcome` varchar(20), `request_id` varchar(64) null, `details` jsonb default `{}`; trigger `audit_events_append_only` raising on UPDATE and DELETE.
  - `agent_abilities`: `name` varchar(60) PK, `tool_scope` text[] not null, `max_minutes` int not null check > 0, `enabled` bool default true.
  - `delegations`: `jti` uuid PK, `user_id` FK, `workspace_id` FK, `ability` FK → `agent_abilities.name`, `job_id` uuid, `thread_id` varchar(100), `status` check in (`active`,`finished`,`failed`,`cancelled`), `issued_at`, `expires_at`, `ended_at` null; index (`user_id`, `issued_at`).
- `0001_foundation.py` writes this DDL explicitly with `op.create_table` (never `Model.__table__.create`, so the migration never drifts with model code).

- [ ] **Step 1: Write the failing tests** (marker `integration`)

```python
@pytest.mark.integration
def test_upgrade_downgrade_upgrade(alembic_runner):
    alembic_runner("upgrade", "head"); alembic_runner("downgrade", "base"); alembic_runner("upgrade", "head")

@pytest.mark.integration
def test_audit_rows_cannot_change(db):
    db.execute(text("insert into audit_events(action, outcome) values ('x', 'ok')"))
    with pytest.raises(DBAPIError):
        db.execute(text("update audit_events set outcome = 'changed'"))

@pytest.mark.integration
def test_models_match_migration(engine):
    diff = compare_metadata(MigrationContext.configure(engine.connect()), Base.metadata)
    assert diff == []
```

- [ ] **Step 2: Run to verify they fail**: `docker compose up -d --wait; uv run pytest tests/test_migrations.py -v` → FAIL.
- [ ] **Step 3: Implement** models, `db.py`, Alembic env reading `DATABASE_URL`, and `0001_foundation.py`. `conftest.py`: session-scoped `engine` on `mytutoros_api_test` after `upgrade head`; function-scoped autouse cleanup `TRUNCATE` of all tables except `alembic_version` with `RESTART IDENTITY CASCADE`; `db` fixture yields a Session.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add foundation tables and migration 0001 with an append-only audit table"`

---

### Task 5: Passwords, user tokens and JWKS

**Files:**
- Create: `app/core/security.py`
- Modify: `app/core/config.py`, `.env.example`, `app/routers/health.py` (adds `GET /api/v1/.well-known/jwks.json`, public)
- Test: `tests/test_security.py` (no DB)

**Interfaces:**
- Settings: `jwt_private_key: SecretStr` (PEM, RSA 2048+), `jwt_key_id: str = Field(min_length=1)`, `jwt_extra_public_keys: dict[str, str] = {}` (kid → PEM, for rotation), `access_token_minutes: int = 30`.
- Produces:
  - `hash_password(password: str) -> str`; `verify_password(password: str, password_hash: str) -> bool` (False for malformed hashes and for `"!deleted"`); `DUMMY_HASH: str`; `check_password_policy(password: str) -> None` raising `ApiError("validation_error", "Password must be 12 to 1024 characters")`.
  - `issue_user_token(*, user_id: UUID, name: str, workspace_id: UUID, token_version: int) -> tuple[str, int, UUID]` (token, expires_in seconds, jti).
  - `decode_token(token: str, *, audience: str) -> dict` raising `ApiError("unauthenticated")` for any failure; accepts only RS256, `iss == "mytutoros-api"`, a known `kid` (own key or `jwt_extra_public_keys`), and requires `exp`, `sub`, `jti`.
  - `jwks() -> dict` (`{"keys": [...]}` with `kid`, `kty`, `alg: "RS256"`, `use: "sig"`, `n`, `e` for every public key).

- [ ] **Step 1: Write the failing tests**

```python
@pytest.mark.parametrize("pw,ok", [("a" * 11, False), ("a" * 12, True), ("é" * 12, True), ("a" * 1024, True), ("a" * 1025, False)])
def test_password_policy_boundaries(pw, ok): ...

def test_hash_is_argon2_and_verifies():
    h = hash_password("correct horse battery")
    assert h.startswith("$argon2") and verify_password("correct horse battery", h) and not verify_password("wrong password!", h)

def test_deleted_marker_never_verifies():
    assert verify_password("anything at all", "!deleted") is False

def test_user_token_round_trip(keys):
    token, expires_in, jti = issue_user_token(user_id=U, name="Ann", workspace_id=W, token_version=3)
    claims = decode_token(token, audience="mytutoros-api")
    assert (claims["sub"], claims["wid"], claims["tv"], claims["jti"], expires_in) == (str(U), str(W), 3, str(jti), 1800)
    assert decode_token(token, audience="mytutoros-agent")["iss"] == "mytutoros-api"

@pytest.mark.security
@pytest.mark.parametrize("forge", ["alg_none", "hs256_with_public_key", "unknown_kid", "wrong_issuer", "wrong_audience", "expired"])
def test_forged_or_stale_tokens_are_refused(keys, forge):
    with pytest.raises(ApiError) as e:
        decode_token(make_forged(forge, keys), audience="mytutoros-api")
    assert e.value.code == "unauthenticated"

def test_rotated_key_still_verifies(keys_with_previous): ...

def test_jwks_lists_current_and_previous_keys(client_with_keys):
    kids = {k["kid"] for k in client_with_keys.get("/api/v1/.well-known/jwks.json").json()["keys"]}
    assert kids == {"current", "previous"}
```

`keys` fixture generates RSA keys with `cryptography` and overrides settings; `make_forged` builds each forged token in the test module.

- [ ] **Step 2: Run to verify they fail**: `uv run pytest tests/test_security.py -v` → FAIL.
- [ ] **Step 3: Implement** with `pwdlib.PasswordHash.recommended()` and PyJWT (`jwt.encode(..., algorithm="RS256", headers={"kid": ...})`; decode reads the unverified header only to pick the key by `kid`, then `jwt.decode(..., algorithms=["RS256"], audience=..., issuer="mytutoros-api", options={"require": ["exp", "sub", "jti", "iss", "aud"]})`).
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add Argon2 passwords, RS256 user tokens and JWKS"`

---

### Task 6: Rate limits, client IP and token denylist

**Files:**
- Create: `app/core/ratelimit.py`, `app/core/clientip.py`
- Modify: `app/core/config.py` (`trusted_proxy: str | None = None`), `app/main.py` (Redis client on `app.state.redis`, `decode_responses=True`, 2 s timeouts)
- Test: `tests/test_ratelimit.py`

**Interfaces:**
- Produces:
  - `class RateLimiter` with `__init__(self, redis: Redis)`, `hit(self, key: str, limit: int, window_s: int) -> None` (INCR + EXPIRE NX in one pipeline on `mt:rl:<key>`; over the limit raises `ApiError("rate_limited", status=429, retry_after_seconds=ttl, headers={"Retry-After": str(ttl)})`; any Redis error raises `ApiError("service_unavailable")`).
  - `lock_delay(failures: int) -> int` = `0` if `failures <= 10` else `min(30, 2 ** (failures - 11))`.
  - `check_signin_lock(self, email_digest: str) -> None`, `record_signin_failure(self, email_digest: str) -> int` (sets `signin-lock:<digest>` for `lock_delay`), `clear_signin(self, email_digest: str) -> None`.
  - `revoke_jti(self, jti: str, ttl_s: int) -> None`, `is_revoked(self, jti: str) -> bool` (key `mt:revoked:<jti>`; Redis error → `service_unavailable`).
  - `client_ip(request: Request, trusted_proxy: str | None) -> str` (peer address; the last `X-Forwarded-For` entry only when the peer equals `trusted_proxy`).
  - Dependency `Limiter = Annotated[RateLimiter, Depends(get_limiter)]`.

- [ ] **Step 1: Write the failing tests** (port `T\test_ratelimit.py`, `T\identity\test_trusted_proxy.py`)

```python
@pytest.mark.parametrize("n,delay", [(10, 0), (11, 1), (12, 2), (13, 4), (14, 8), (15, 16), (16, 30), (17, 30)])
def test_lock_ladder(n, delay): assert lock_delay(n) == delay

@pytest.mark.integration
def test_fixed_window_limits_then_reports_retry_after(limiter):
    for _ in range(3): limiter.hit("t:1", 3, 60)
    with pytest.raises(ApiError) as e: limiter.hit("t:1", 3, 60)
    assert e.value.code == "rate_limited" and 0 < e.value.extra["retry_after_seconds"] <= 60

@pytest.mark.security
def test_redis_down_fails_closed(): 
    with pytest.raises(ApiError) as e: RateLimiter(Redis.from_url("redis://127.0.0.1:1/0")).hit("k", 1, 60)
    assert e.value.code == "service_unavailable"

@pytest.mark.security
def test_forwarded_for_only_from_trusted_proxy(): ...   # spoofed XFF from an untrusted peer is ignored

@pytest.mark.integration
def test_revoked_jti_expires(limiter): ...
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add fail-closed Redis rate limits, the sign-in lock ladder and token revocation"`

---

### Task 7: Signup, email verification, mail, Turnstile, audit

**Files:**
- Create: `app/services/identity.py`, `app/services/mail.py`, `app/services/challenge.py`, `app/services/audit.py`, `app/schemas/auth.py`, `app/routers/auth.py`
- Modify: `app/core/config.py`, `.env.example`, `app/main.py`
- Test: `tests/test_signup.py`, `tests/test_verification.py`, `tests/test_challenge.py`

**Interfaces:**
- Settings: `signup_challenge: Literal["off", "turnstile"] = "turnstile"`, `turnstile_secret_key: SecretStr | None = None` (startup refuses `turnstile` without it), `smtp_host: str | None`, `smtp_port: int = 1025`, `smtp_username: str | None`, `smtp_password: SecretStr | None`, `smtp_from: str = "no-reply@localhost"`.
- Produces:
  - `normalize_email(email: str) -> str` (`strip().casefold()`).
  - `create_account(session: Session, *, email: str, password: str, display_name: str) -> User | None` (None when the email exists; creates the user, a `personal` workspace named `display_name.strip()` and an `owner` membership; a unique-violation race returns None, never raises).
  - `issue_identity_token(session: Session, user: User, purpose: Literal["verification", "recovery"]) -> str`; `consume_identity_token(session: Session, token: str, purpose: str) -> User` (`SELECT … FOR UPDATE`; invalid, expired or consumed → `ApiError("validation_error", "Invalid or expired token")`).
  - `class Mailer(Protocol): def send(self, to: str, subject: str, body: str) -> None`; `SmtpMailer` (STARTTLS required for non-loopback hosts), `MemoryMailer` (`sent: list[tuple[str, str, str]]`); `app.state.mailer`.
  - `verify_challenge(token: str | None, remote_ip: str, settings: Settings) -> None` (Turnstile `siteverify` POST with `secret`, `response`, `remoteip`, 10 s timeout; empty token, network error or `success: false` → `ApiError("challenge_failed", status=403)`).
  - `record(session: Session, action: str, *, actor_id: UUID | None, workspace_id: UUID | None = None, target: str | None = None, outcome: str = "ok", details: dict | None = None, request_id: str | None = None) -> None`.
- Routes: `POST /api/v1/auth/signup` body `SignupRequest{email ≤320, password ≤1024, display_name 1-120, challenge_token ≤2048 | None}` (`extra="forbid"`) → 201 `{"status": "check_email"}`; `POST /api/v1/auth/verification/confirm` body `{token ≤128}` → `{"status": "verified"}`. (The resend route needs the signed-in user, so it lands in Task 8.)
- Mail copy from `P\identity\email.py:10-21` with the product name updated to "MyTutorOS" (CTO decision), as constants in `services/mail.py`: `VERIFICATION_SUBJECT = "MyTutorOS verification"`, `RECOVERY_SUBJECT = "MyTutorOS recovery"`, token body `"Use this single-use token within 30 minutes:\n" + token`; `ALREADY_REGISTERED_SUBJECT = "MyTutorOS: account already exists"` with body `"An account already exists for this address. Sign in, or use password recovery if you forgot your password. No action is needed otherwise."` (no token).

- [ ] **Step 1: Write the failing tests** (port `T\identity\test_signup_enumeration.py`, `test_tokens.py`, `test_challenge.py`, `test_rate_limits.py` signup part)

```python
@pytest.mark.security
def test_signup_new_and_existing_look_the_same(client, mailer):
    a = client.post("/api/v1/auth/signup", json=signup("ann@example.test"))
    b = client.post("/api/v1/auth/signup", json=signup(" ANN@Example.test "))
    assert a.status_code == b.status_code == 201 and a.json() == b.json() == {"status": "check_email"}
    assert [m[1] for m in mailer.sent] == [VERIFICATION_SUBJECT, ALREADY_REGISTERED_SUBJECT]
    assert "token" not in mailer.sent[1][2].lower()

@pytest.mark.security
def test_racing_signups_both_get_201(client):
    with ThreadPoolExecutor(2) as pool:
        codes = list(pool.map(lambda _: client.post("/api/v1/auth/signup", json=signup("race@example.test")).status_code, range(2)))
    assert codes == [201, 201]

def test_signup_creates_personal_workspace_owner(client, db): ...
def test_signup_never_returns_a_token(client): assert "access_token" not in client.post(...).json()

@pytest.mark.security
def test_signup_limit_5_per_hour_per_ip_before_challenge(client, challenge_calls): ...   # 6th → 429, challenge not called

@pytest.mark.security
def test_challenge_fails_closed_on_network_error(monkeypatch): ...
def test_challenge_mode_without_secret_refuses_startup(): ...

def test_verification_token_single_use_and_expires(client, db, mailer, freeze_time): ...   # second use → 422; +31 min → 422
def test_recovery_token_cannot_verify(client, db): ...                                     # purpose-bound
def test_token_never_logged(client, caplog, mailer): assert token_from(mailer) not in caplog.text
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement** services and routes; `audit.record` for `auth.signup` (no email in details). Signup order: IP limit → challenge → `create_account` → mail.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add enumeration-safe signup, email verification, Turnstile and audit rows"`

---

### Task 8: Sign-in, current actor, logout, session view

**Files:**
- Create: `app/dependencies.py`, `app/core/permissions.py`
- Modify: `app/routers/auth.py`, `app/services/identity.py`, `app/schemas/auth.py`
- Test: `tests/test_signin.py`, `tests/test_current_actor.py`, `tests/test_route_auth_sweep.py`

**Interfaces:**
- Produces:
  - `PERMISSIONS_BY_ROLE: dict[str, frozenset[str]]`, ported exactly from `P\identity\service.py:25-46` (viewer, learner, creator, admin, owner; operators add `platform.operator`, `catalog.moderate`); `require(actor: Actor, action: str) -> None` → 403 `forbidden`.
  - `@dataclass(frozen=True) class Actor: user_id: UUID; name: str; email_verified: bool; is_operator: bool; workspace_id: UUID; workspace_kind: str; role: str; permissions: frozenset[str]; jti: UUID; expires_at: datetime`.
  - `resolve_actor(session: Session, claims: dict, *, limiter: RateLimiter, ledger: Ledger | None) -> Actor` raising `ApiError("unauthenticated")` when: user missing, disabled or `deleted_at` set; `tv` ≠ `users.token_version`; `jti` revoked; subject in the ledger (Task 14 passes the ledger; until then `None`); no active membership in `wid`.
  - `current_actor(...)` dependency: `OAuth2PasswordBearer(tokenUrl="/api/v1/auth/token", auto_error=False)`, `decode_token(audience="mytutoros-api")`, refuses tokens carrying `act` (delegated), then `resolve_actor`. 401 responses carry `WWW-Authenticate: Bearer`.
  - `CurrentActor`, `VerifiedActor` (`email_not_verified` 403 unless verified).
  - `authenticate(session, email, password) -> User | None` (always one `verify_password` call: the user's hash or `DUMMY_HASH`); `default_membership(session, user) -> Membership` (earliest active membership by workspace `created_at`); `bump_token_version(session, user) -> int`.
- Routes:
  - `POST /api/v1/auth/token` (OAuth2 form `username` = email, `password` ≤1024) → `{access_token, token_type: "bearer", expires_in}`; 401 `unauthenticated` "Invalid email or password" for unknown, wrong, disabled or deleted; limits: `login-ip:<ip>` 10/900 s on every attempt, then per-email lock check, failure count, clear on success.
  - `GET /api/v1/auth/session` → `{user: {id, email, display_name, email_verified}, workspace: {id, name, kind, role}, memberships: [{workspace_id, name, kind, role}], permissions: [...]}`; `Cache-Control: no-store`.
  - `POST /api/v1/auth/logout` → 204 (revoke `jti` until `exp`); `POST /api/v1/auth/logout-all` → 204 (bump `tv`).
  - `POST /api/v1/auth/verification/request` (CurrentActor; `verify:<user_id>` 3/h) → 202 `{"status": "accepted"}`.

- [ ] **Step 1: Write the failing tests** (port `T\identity\test_http.py`, `test_authenticate_timing.py`, `test_rate_limits.py`, `T\security\test_route_auth_sweep.py`)

```python
def test_signin_returns_bearer_token_for_default_workspace(client, verified_user):
    r = client.post("/api/v1/auth/token", data={"username": " Ann@Example.TEST ", "password": PW})
    assert r.status_code == 200 and r.json()["token_type"] == "bearer" and r.json()["expires_in"] == 1800
    assert client.get("/api/v1/auth/session", headers=bearer(r)).json()["workspace"]["kind"] == "personal"

@pytest.mark.security
def test_unknown_email_runs_one_dummy_verify(client, spy_verify): ...   # exactly one call, against DUMMY_HASH

@pytest.mark.security
def test_login_ip_limit_counts_successes(client, verified_user): ...    # 10 attempts incl. successes → 11th is 429

@pytest.mark.security
@pytest.mark.parametrize("spelling", ["ann@example.test", " ANN@Example.TEST "])
def test_email_lock_ladder(client, verified_user, freeze_time, spelling): ...   # wrong passwords under either spelling share one counter: 11th → 1 s lock, 12th → 2 s; success clears

@pytest.mark.security
def test_signin_with_redis_down_is_503_not_unlimited(client_redis_down, verified_user):
    r = client_redis_down.post("/api/v1/auth/token", data={"username": "ann@example.test", "password": PW})
    assert r.status_code == 503 and r.json()["code"] == "service_unavailable"

@pytest.mark.security
@pytest.mark.parametrize("case", ["disabled", "deleted", "old_token_version", "logged_out_jti", "membership_revoked", "delegated_token"])
def test_actor_refused(client, signed_in, case):
    r = client.get("/api/v1/auth/session", headers=make_case(case, signed_in))
    assert r.status_code == 401 and r.json()["code"] == "unauthenticated"

def test_logout_all_refuses_every_earlier_token(client, signed_in): ...

@pytest.mark.security
def test_every_route_refuses_anonymous(app):
    public = {("GET", "/api/v1/health"), ("GET", "/api/v1/ready"), ("GET", "/api/v1/.well-known/jwks.json"),
              ("POST", "/api/v1/auth/signup"), ("POST", "/api/v1/auth/token"), ("POST", "/api/v1/auth/verification/confirm"),
              ("POST", "/api/v1/auth/recovery/request"), ("POST", "/api/v1/auth/recovery/confirm"),
              ("GET", "/api/v1/auth/google/start"), ("GET", "/api/v1/auth/google/callback"), ("POST", "/api/v1/auth/google/exchange")}
    for method, path in routes_of(app) - public:
        assert TestClient(app).request(method, fill(path)).status_code in (401, 403), (method, path)

@pytest.mark.parametrize("role", ["viewer", "learner", "creator", "admin", "owner"])
def test_permissions_match_today(role): assert PERMISSIONS_BY_ROLE[role] == TODAY[role]   # TODAY copied from P\identity\service.py:28-46
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement**; audit `auth.signin` (outcome ok/denied, no email), `auth.logout`, `auth.logout_all`.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add OAuth2 password sign-in, the current actor check, logout and the session view"`

---

### Task 9: Account recovery

**Files:**
- Modify: `app/routers/auth.py`, `app/schemas/auth.py`
- Test: `tests/test_recovery.py`

**Interfaces:**
- Routes: `POST /api/v1/auth/recovery/request` body `{email ≤320}` → 202 `{"status": "accepted"}` for every address; limit `recovery:<sha256(normalized email)>` 5/h before the lookup; mail only for an existing, not deleted, not disabled account. `POST /api/v1/auth/recovery/confirm` body `{token ≤128, password 12-1024}` → 200 `{"status": "accepted"}`: sets the password, `email_verified = true`, bumps `tv`.

- [ ] **Step 1: Write the failing tests** (port `T\identity\test_tokens.py`, `test_recovery_verifies.py`)

```python
@pytest.mark.security
def test_recovery_request_same_answer_for_unknown(client, mailer, verified_user):
    a = client.post("/api/v1/auth/recovery/request", json={"email": "nobody@example.test"})
    b = client.post("/api/v1/auth/recovery/request", json={"email": " ANN@example.test"})
    assert a.status_code == b.status_code == 202 and a.json() == b.json() and len(mailer.sent) == 1

@pytest.mark.security
def test_recovery_limit_applies_to_unknown_addresses(client): ...       # 6th → 429

@pytest.mark.security
def test_recovery_confirm_revokes_earlier_tokens_and_verifies(client, signed_in, mailer): ...
def test_recovery_password_policy_checked_before_token_use(client, mailer): ...   # short password → 422, token still usable
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement**; audit `auth.recovery_request` (no email), `auth.recovery_confirm`.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add enumeration-safe account recovery that revokes earlier tokens"`

---

### Task 10: Workspaces and switching

**Files:**
- Create: `app/routers/workspaces.py`, `app/schemas/workspaces.py`
- Test: `tests/test_workspaces.py`

**Interfaces:**
- Routes: `GET /api/v1/workspaces` → `{items: [{id, name, kind, role}], next_cursor: null}` (active memberships only); `POST /api/v1/workspaces` (VerifiedActor) body `{name 1-120, kind: "organization"}` → 201 `{id, name, kind, role: "owner"}`; `POST /api/v1/workspaces/switch` body `{workspace_id}` → `{access_token, token_type, expires_in}` for that workspace; no active membership → 404 `not_found`.

- [ ] **Step 1: Write the failing tests**

```python
def test_switch_issues_token_for_the_new_workspace(client, signed_in, org_membership): ...
@pytest.mark.security
def test_switch_to_foreign_workspace_is_404(client, signed_in, other_workspace): ...
def test_create_organization_requires_verified_email(client, unverified_signed_in): ...   # 403 email_not_verified
def test_old_workspace_token_refused_after_membership_revoked(client, signed_in, org_membership, db): ...
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement**; audit `workspace.create`, `workspace.switch`.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add workspaces, organization creation and token-based switching"`

---

### Task 11: Google sign-in with a one-time code

**Files:**
- Create: `app/services/google.py`, `app/routers/google.py`
- Modify: `app/core/config.py`, `.env.example`
- Test: `tests/test_google.py`

**Interfaces:**
- Settings: `google_client_id: str | None`, `google_client_secret: SecretStr | None`, `signing_key: SecretStr | None` (min 32 chars; all three needed, otherwise start/callback → 503 `service_unavailable`).
- Produces (port the rules of `P\identity\google.py`):
  - `seal_state(state: str, nonce: str, verifier: str, key: bytes, now: int) -> str`; `open_state(value: str, key: bytes, now: int) -> dict` (HMAC-SHA256, 600 s; bad MAC or expired → `ApiError("invalid_state", status=400)`).
  - `new_pkce_pair() -> tuple[str, str]` (S256).
  - `verify_id_token(id_token: str, *, jwks_client: PyJWKClient, client_id: str, nonce: str) -> dict` (issuer `https://accounts.google.com` or `accounts.google.com`, audience `client_id`, nonce equal; else `unauthenticated`).
  - `sign_in_user(session: Session, claims: dict) -> User`: `email_verified` false → 403 `google_email_unverified`; known `(google, sub)` → that user; else email matches a verified account → link; matches an unverified account → 409 `account_link_required`; else new account (personal workspace named from `name`, then email local part, then `"Learner"`; unusable password hash; `email_verified = true`).
- Routes: `GET /api/v1/auth/google/start` → 302 to Google with `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`; cookie `mt_google` (HttpOnly, Secure unless loopback dev, SameSite=Lax, Path `/api/v1/auth/google`, 600 s). `GET /api/v1/auth/google/callback?code&state` → 302 `PUBLIC_BASE_URL/auth/google/complete?code=<one-time>`; Redis `mt:gcode:<sha256(code)>` = `user_id`, 60 s. `POST /api/v1/auth/google/exchange` body `{code ≤128}` → token for the user's default workspace (`GETDEL`; missing → 401).

- [ ] **Step 1: Write the failing tests** (port `T\test_google_login.py`; Google endpoints faked with an `httpx.MockTransport` and a local RSA JWKS)

```python
def test_start_sets_state_nonce_and_s256(client_google): ...
def test_unconfigured_google_is_503(client): ...
@pytest.mark.security
def test_forged_state_is_400(client_google): ...
@pytest.mark.security
def test_id_token_from_another_key_is_401(client_google): ...
@pytest.mark.security
def test_nonce_mismatch_is_401(client_google): ...
@pytest.mark.security
def test_unverified_google_email_is_403(client_google): ...
@pytest.mark.security
def test_link_refused_to_unverified_password_account(client_google, unverified_user): ...   # 409 account_link_required
def test_links_to_verified_account_case_insensitive(client_google, verified_user): ...       # Google email " Ann@EXAMPLE.test"
def test_returning_identity_signs_in_same_user(client_google): ...
@pytest.mark.security
def test_exchange_code_is_single_use_and_never_a_token_in_url(client_google):
    location = complete_flow(client_google).headers["location"]
    assert "access_token" not in location
    code = parse_qs(urlparse(location).query)["code"][0]
    assert client_google.post("/api/v1/auth/google/exchange", json={"code": code}).status_code == 200
    assert client_google.post("/api/v1/auth/google/exchange", json={"code": code}).status_code == 401
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement**; audit `auth.google_link`, `auth.google_signin`.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add Google sign-in with PKCE, nonce and a one-time exchange code"`

---

### Task 12: Agent service tokens and introspection

**Files:**
- Create: `app/core/service_tokens.py`, `app/routers/internal.py`, `app/schemas/internal.py`
- Modify: `app/core/config.py`, `.env.example`, `app/dependencies.py`
- Test: `tests/test_internal.py`

**Interfaces:**
- Settings: `agent_public_keys: dict[str, str] = {}` (kid → PEM of the Agent's service-token keys).
- Produces: `verify_service_token(token: str) -> dict` (RS256 only, `iss == "mytutoros-agent"`, `sub == "svc:agent"`, `aud == "mytutoros-api"`, `scope` contains `api:internal`, `kid` in `agent_public_keys`, `exp` ≤ 5 min after `iat`, `jti` required); dependency `ServiceCaller` reading `Authorization: Bearer <service token>`.
- Route: `POST /api/v1/internal/introspect` (ServiceCaller) body `{token}` → `{active: true, sub, wid, exp}` when `decode_token(audience="mytutoros-agent")` and `resolve_actor` both pass (delegated tokens: also delegation status, Task 13); otherwise `{active: false}` with 200.

- [ ] **Step 1: Write the failing tests**

```python
@pytest.mark.security
@pytest.mark.parametrize("bad", ["user_token", "wrong_issuer", "wrong_audience", "unknown_kid", "missing_scope", "ten_minute_lifetime"])
def test_internal_routes_refuse_bad_service_tokens(client, bad): ...   # 401

@pytest.mark.parametrize("case,active", [("fresh", True), ("logged_out", False), ("logout_all", False),
                                          ("membership_revoked", False), ("disabled", False), ("garbage", False)])
def test_introspect(client, service_token, signed_in, case, active):
    r = client.post("/api/v1/internal/introspect", json={"token": make_case(case, signed_in)}, headers=service_token)
    assert r.status_code == 200 and r.json()["active"] is active
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add Agent service-token verification and token introspection"`

---

### Task 13: Delegated job tokens

**Files:**
- Create: `app/services/delegations.py`
- Modify: `app/routers/auth.py`, `app/routers/internal.py`, `app/core/security.py`
- Test: `tests/test_delegations.py`

**Interfaces:**
- Produces:
  - `issue_delegated_token(*, user_id: UUID, name: str, workspace_id: UUID, token_version: int, jti: UUID, scope: list[str], minutes: int) -> tuple[str, int]` (same claims as a user token plus `act: {"sub": "svc:agent"}`, `scope`, `iat`; `aud: ["mytutoros-api"]` only; `exp` = now + `minutes`).
  - `issue(session: Session, actor: Actor, *, ability: str, job_id: UUID, thread_id: str) -> tuple[str, int]`: ability must exist and be enabled (else 404 `not_found`); scope and minutes come from `agent_abilities`; inserts a `delegations` row (`active`); requires `agent.run` permission.
  - `finish(session: Session, jti: UUID, status: Literal["finished", "failed", "cancelled"]) -> None` (idempotent).
  - `verify_delegated(session: Session, claims: dict, *, tool: str) -> Actor`: claims must carry `act.sub == "svc:agent"`; delegation row `active`, not expired, matching user and workspace; `tool in scope`; then `resolve_actor`. Used by the MCP server in a later plan.
- Routes: `POST /api/v1/auth/delegations` with the user's `Authorization: Bearer` and `X-Service-Authorization: Bearer <service token>`; body `{ability ≤60, job_id, thread_id ≤100}` (`extra="forbid"`; any `scope` or `minutes` field → 422) → `{access_token, token_type, expires_in}`; limit `delegate:<user_id>` 60/h; a delegated token as the user token → 401. `POST /api/v1/internal/delegations/{jti}/finish` (ServiceCaller) body `{status}` → 204.

- [ ] **Step 1: Write the failing tests** (fixture `ability_research` inserts `agent_abilities(name="research", tool_scope=["search_web", "save_report"], max_minutes=10)`)

```python
@pytest.mark.security
def test_scope_and_lifetime_come_from_ability_table(client, signed_in, service_token, ability_research):
    r = delegate(client, signed_in, service_token, ability="research")
    claims = decode_token(r.json()["access_token"], audience="mytutoros-api")
    assert claims["scope"] == ["search_web", "save_report"] and claims["exp"] - claims["iat"] == 10 * 60

@pytest.mark.security
def test_request_cannot_choose_scope(client, signed_in, service_token, ability_research): ...   # extra field → 422
@pytest.mark.security
def test_needs_both_tokens(client, signed_in, service_token): ...                              # either missing → 401
@pytest.mark.security
def test_delegated_token_cannot_delegate_or_call_rest(client, delegated): ...
@pytest.mark.security
def test_finished_delegation_is_refused(db, delegated_claims): ...                              # verify_delegated → unauthenticated
@pytest.mark.security
def test_tool_outside_scope_is_refused(db, delegated_claims): ...                               # forbidden
def test_logout_all_also_stops_delegations(db, delegated_claims, user): ...
def test_disabled_ability_is_404(client, signed_in, service_token): ...
def test_delegation_limit_60_per_hour(client, signed_in, service_token, ability_research): ...
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement**; introspection (Task 12) reports delegated tokens active only while the delegation is active; audit `delegation.issue`, `delegation.finish`.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add delegated job tokens scoped by BE's ability table"`

---

### Task 14: Deletion ledger on a versioned bucket, suppression and replay

**Files:**
- Create: `app/services/ledger.py`, `app/ledger_cli.py`
- Modify: `app/core/config.py`, `.env.example`, `app/main.py`, `app/dependencies.py`, `app/services/identity.py`
- Test: `tests/test_ledger.py`

**Interfaces:**
- Settings: `s3_endpoint_url: str | None`, `s3_access_key: SecretStr | None`, `s3_secret_key: SecretStr | None`, `s3_region: str = "us-east-1"`, `s3_bucket: str = "mytutoros-assets"`, `ledger_bucket: str = "mytutoros-ledger"`, `ledger_refresh_seconds: int = 60`.
- Produces:
  - `@dataclass(frozen=True) class LedgerRecord: subject_id: UUID; deleted_at: datetime; stores: frozenset[str]`; `STORES = frozenset({"postgresql", "agent", "s3", "caches"})`.
  - `class Ledger` with `__init__(self, s3_client, bucket: str)`, `append(self, subject_id: UUID, stores: set[str]) -> None` (unknown store → `ValueError`; writes `ledger/events/<UTC yyyymmddTHHMMSSffffffZ>-<uuid4>.json`), `refresh(self) -> None` (lists with `StartAfter` = last seen key; folds events), `records(self) -> dict[UUID, LedgerRecord]`, `contains(self, subject_id: UUID) -> bool` (refreshes when older than `ledger_refresh_seconds`; a failed refresh keeps the last set and logs a warning), `require_versioned(self) -> None` (bucket versioning `Enabled` else `RuntimeError`).
  - `RECONCILERS: dict[str, Callable[[Session, UUID], None]]`; `register_reconciler(name: str, fn) -> None`; identity registers `"identity"`: email → `deleted+<subject_id>@invalid`, `password_hash = "!deleted"`, `deleted_at`, `token_version + 1`, memberships revoked, identity tokens and external identities deleted, active delegations cancelled.
  - `replay(session_factory, ledger: Ledger) -> int` (runs every reconciler for every subject, then appends `postgresql`; returns subjects count).
  - CLI: `uv run python -m app.ledger_cli replay` refuses unless `MAINTENANCE=true`; prints `{"replayed": N}`.
  - Startup: production refuses to start unless the ledger bucket is readable and versioned; `resolve_actor` receives `app.state.ledger`.

- [ ] **Step 1: Write the failing tests** (marker `integration`, MinIO; port `T\security\test_restore_suppression.py`, `T\operations\test_lifecycle.py` ledger parts)

```python
def test_append_folds_union_of_stores_and_first_time(ledger):
    ledger.append(S, set()); ledger.append(S, {"s3"}); ledger.append(S, {"postgresql"})
    rec = ledger.records()[S]
    assert rec.stores == {"s3", "postgresql"} and rec.deleted_at == first_event_time(ledger, S)

def test_refresh_reads_only_new_events(ledger, s3_spy): ...         # second refresh lists with StartAfter = last key
def test_unknown_store_rejected(ledger): ...
def test_refresh_failure_keeps_last_known_set(ledger, broken_s3): ...

@pytest.mark.security
def test_restored_user_is_refused_before_replay(client, db, ledger, signed_in):
    ledger.append(signed_in.user_id, set())                         # deletion recorded, database restored to before it
    r = client.get("/api/v1/auth/session", headers=signed_in.headers)
    assert r.status_code == 401

@pytest.mark.security
def test_replay_tombstones_restored_user(db, ledger, user_with_google_and_tokens):
    ledger.append(U, set()); assert replay(session_factory, ledger) == 1
    u = db.get(User, U)
    assert u.password_hash == "!deleted" and u.deleted_at and u.email.endswith("@invalid")
    assert ledger.records()[U].stores >= {"postgresql"}

def test_cli_refuses_without_maintenance(monkeypatch): ...
def test_production_refuses_unversioned_bucket(unversioned_bucket): ...
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement** with `boto3` (`put_object`, paginated `list_objects_v2(StartAfter=…)`, `get_bucket_versioning`); test fixture creates a fresh versioned bucket per test.
- [ ] **Step 4: Run to verify they pass** → PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: keep the deletion ledger as immutable events on a versioned bucket with suppression and replay"`

---

### Task 15: Readiness, production hardening and the OpenAPI artifact

**Files:**
- Create: `app/openapi.py`, `Dockerfile`, `.dockerignore`
- Modify: `app/routers/health.py`, `app/main.py`, `.github/workflows/ci.yml`, `README.md`
- Test: `tests/test_ready.py`, `tests/test_production.py`

**Interfaces:**
- Route: `GET /api/v1/ready` → 200 `{"status": "ready", "checks": {"database": "ok", "redis": "ok", "storage": "ok", "ledger": "ok"}}` or 503 Problem Details with `checks` (values `ok` | `failed`, never exception text). Checks: `SELECT 1`; Redis `PING` (2 s); `head_bucket` on `s3_bucket`; `head_bucket` + versioning on `ledger_bucket`.
- `create_app` in production: `docs_url=None`, `redoc_url=None`, `openapi_url=None`; CORS `allow_origins=frontend_origins`, `allow_credentials=False`, `allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "If-Match", "X-Request-ID", "X-Service-Authorization"]`, `expose_headers=["X-Request-ID", "Retry-After"]`; auth responses `Cache-Control: no-store`.
- `python -m app.openapi` prints the OpenAPI JSON built with docs enabled; CI writes `openapi.json` and uploads it as an artifact.
- `Dockerfile`: `python:3.12-slim`, uv copied from the official uv image, `uv sync --frozen --no-dev`, non-root user, `CMD ["fastapi", "run", "app/main.py", "--port", "8000"]`, healthcheck on `/api/v1/health`. CI builds the image (no push) and runs `pip-audit` on the exported lock (`uv export --frozen --no-dev`), pinned to the release current at implementation time and written into the workflow.

- [ ] **Step 1: Write the failing tests**

```python
@pytest.mark.integration
def test_ready_when_all_services_answer(client): assert client.get("/api/v1/ready").json()["checks"] == ALL_OK

@pytest.mark.integration
def test_ready_503_names_failed_check_without_detail(client_redis_down):
    r = client_redis_down.get("/api/v1/ready")
    assert r.status_code == 503 and r.json()["checks"]["redis"] == "failed" and "Error" not in r.text

@pytest.mark.security
def test_production_hides_docs(production_client):
    assert all(production_client.get(p).status_code == 404 for p in ("/docs", "/redoc", "/openapi.json"))

@pytest.mark.security
def test_cors_allows_only_frontend_origin(client): ...

def test_openapi_export_lists_auth_routes(): assert "/api/v1/auth/token" in json.loads(run_module("app.openapi"))["paths"]
```

- [ ] **Step 2: Run to verify they fail** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite**: `docker compose up -d --wait; uv run ruff check .; uv run pytest -m "not live" -v` → all PASS.
- [ ] **Step 5: Commit**: `git commit -am "feat: add readiness checks, production hardening and the OpenAPI artifact"`

---

## Done when

- `uv run ruff check .` and `uv run pytest -m "not live"` pass on a clean clone with `docker compose up -d --wait`.
- CI is green on the same commit and has uploaded `openapi.json`.
- The contracts document (Task 1) is reviewed by the owner (P1 exit).
- Evidence (commit, commands, outputs) is recorded in the hub's rail store by the owner's process (P2 exit: auth, tenancy, delegation and ledger-replay tests on Postgres).

## Next plans (not in this plan)

P3 BE domains (several plans: courses and learning; sharing and organizations; planner, memory and paths; catalog and search; assets, artifacts and knowledge records; portability and operations including account export/delete; notifications, moderation, reporting, admin and the limits view; jobs and queued email; MCP server), P4 Agent foundation, P5 Agent parity and security, P6 FE, P7 cutover.
