# Rehearsal checklist (plan Task 7.4)

Status: prepared, not run. The rehearsal build waits for the owner's go-ahead. Until then, do not run `docker build`, `next build`, `pytest`, or start a server for this checklist.

Scripts and files this checklist uses:

- `monolith/deploy/scripts/smoke-check.sh`: read-only smoke check and security-header check.
- `monolith/deploy/scripts/deploy.sh`: rehearsal build and start, as used for rehearsal-8. It calls `check_no_placeholders` from `monolith/deploy/scripts/common.sh`.
- `monolith/deploy/.env.example`: env template (placeholders only).
- `monolith/deploy/compose.prod.yaml`: compose file that passes the variables to `api` and `worker`.
- `docs/operations/CLOUD_MVP_RUNBOOK.md`: runbook, section 6 (first deploy) and section 10 (enablement gates and known gaps).

## 1. Env template check (variable names only, never values)

| Name | In `.env.example` | Compose passes it | Status |
| --- | --- | --- | --- |
| `PLATFORM_LLM_BASE_URL` | yes (placeholder) | api, worker | ok; placeholder skipped by deploy while the agent is off |
| `PLATFORM_LLM_MODEL` | yes (placeholder) | api, worker | ok; placeholder skipped by deploy while the agent is off |
| `PLATFORM_LLM_API_KEY` | yes (placeholder) | api, worker | ok; placeholder skipped by deploy while the agent is off |
| `PLATFORM_LLM_PRICE_IN_PER_MTOK` | yes (empty) | api, worker | ok; always placeholder-checked |
| `PLATFORM_LLM_PRICE_OUT_PER_MTOK` | yes (empty) | api, worker | ok; always placeholder-checked |
| `PLATFORM_AGENT_DAILY_USD` | yes (default `1.00`) | api, worker, with `:-1.00` default | ok |
| `PLATFORM_AGENT_DAILY_TOKENS` | yes (default `400000`) | api, worker, with `:-400000` default | ok |
| `PLATFORM_AGENT_ENABLED` | no (by decision) | hard-coded `"false"` in compose | decided: stays hard-coded |

Decisions recorded:

- `PLATFORM_AGENT_ENABLED` stays hard-coded to `"false"` in `compose.prod.yaml`. It is not in the env template. Enabling the agent needs a reviewed compose change plus the gates in runbook section 10. This departs from the plan's wording, which put it in the template.
- The three `PLATFORM_LLM_` provider keys keep their placeholders. The API and worker read them at startup even while the agent is off (`platform/agent/gateway.py` `from_environment` and `app/platform_agent.py` `agent_gateway`). A placeholder there raises a `PlatformError` that the code catches, so the agent stays unconfigured and startup does not fail.

Checks before any deploy:

- [ ] Every name above is present as stated.
- [ ] `PLATFORM_AGENT_ENABLED` is `"false"` in `compose.prod.yaml`.
- [ ] While the agent is off, `deploy.sh` skips the placeholder check for the three provider keys only. It still refuses `REPLACE_WITH_` values in the price keys and in every other key.
- [ ] While the agent is on, `deploy.sh` refuses placeholders and empty values for all five provider keys, and refuses a missing key.

The placeholder logic is covered by a temporary test run (six cases, all pass). The test used temp files only and no docker.

## 2. Build and start (after owner go-ahead only)

- [ ] `monolith/deploy/scripts/deploy.sh <rehearsal-tag>` exits 0.
- [ ] `docker compose ... config --quiet` exits 0 (no values printed).
- [ ] Only `caddy` publishes host ports 80 and 443.

## 3. Smoke check and security headers

- [ ] `SMOKE_INSECURE=1 monolith/deploy/scripts/smoke-check.sh https://localhost` exits 0 (Git Bash on the rehearsal host, `CADDY_TLS=internal`).
- [ ] Record the summary line (passed and failed counts) in `docs/implementation/VALIDATION.md`.

The script checks product pages (200), redirects (307), `/api/v1` (200), upstream `/api/*`, `/ws/*`, and `/files/*` paths (404), the spec C2 upstream pages (404), and these headers from `monolith/deploy/Caddyfile`:

- `Strict-Transport-Security: max-age=31536000`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Content-Security-Policy: frame-ancestors 'none'`
- `X-Frame-Options: DENY`
- no `Server` header

## 4. Journeys (plan Task 7.2)

Each journey must pass twice in a row on rehearsal. Playwright specs go in `monolith/application/web/tests/e2e/*.spec.ts`. Those specs are not written yet.

Run A, models off (integration gate):

1. Sign up, verify email (Mailpit), create course, invite a second account, accept, take a quiz, reload.

Run B, Task 7.2 journeys:

1. Anonymous browse.
2. Sign up.
3. Verify.
4. Enroll.
5. Learn.
6. Creator manual build.
7. Publish.
8. Submit listing.
9. Operator approve, and the listing appears publicly. The operator page is a known gap until Task 6.3 (see section 6).
10. Creator AI build, accept proposal, publish. With models off, record this as skipped with the reason.
11. Learner home, lesson, quiz, streak increments.
12. Provider down: offline states show, and manual building still works.

Record each run's command, exit code, and failures in `docs/implementation/VALIDATION.md` and `docs/implementation/PROGRESS.md`.

## 5. Sign-off

- [ ] Smoke check exits 0.
- [ ] Journeys pass twice in a row (step 4).
- [ ] Runbook updated for any change made during the rehearsal.
- [ ] Owner screenshot check against the mockups (plan Phase 7 gate), separate from this checklist.

## 6. Known gaps (not deploy blockers)

These gaps do not block the rehearsal build or the smoke check. Each one is tracked until its task lands.

- Operator link: `OPERATOR_NAV_ITEM` in `features/product-shell/nav.ts` points to `/operator`. That route is built by Task 6.3 (covered by the internal-route-contract test). Until then `/operator` returns 404. Operator work is reached through `/platform-admin`, which is in the proxy list.
- Learner nav links with no route yet, so they return 404 even with product mode off: `/discover`, `/learning-path`, `/planner`, `/progress`, `/companion`, `/studio`. Each one lands with its own task.
- `course-packages` and `verify-email` are in the proxy list but missing from `features/platform/shell/routes.ts`. `isPlatformPath` uses that file to hide the legacy navigation, so the legacy navigation may show on those two pages. Not yet confirmed on screen.
- `/books` returns 301 to `/learning/books`, which returns 404 (runbook section 10).

Caddy has no product-root list. `monolith/deploy/Caddyfile` sends everything except `/api/*` and `/ws/*` to the web app. The web app enforces product-only mode in `monolith/application/web/lib/proxy-policy.ts`, and that file now includes every plan root for Task 1.5.
