# Status: BE Slice 1 + Agent Foundation (P4) are built and locally verified

Date: 2026-11-16. Author: Primary engineering session. Audience: the owner.

## State

### 1. `mytutoros-api` (`C:\Users\LENOVO\Desktop\mytutoros-api`, branch `feat/be-courses-learning`)
- **Head candidate:** `01637a038d4084e9b6e308231e8355da6bb204ce`, tree `bc49acff432188ed92765acbf090f4ec36d5dd43` (base `351bc61421c1c0426c9951b31ebf100d440f0871`). Nothing pushed or merged.
- **Verification (`task-12-checks-01637a0-receipt.json`, SHA `C37BB9F57434708D2E2B6F1405FD7794D962A71FE9043A6D47A7B0E206F31AC0`):**
  - `ruff check` / `ruff format --check`: exit `0`
  - `python -m app.openapi`: exit `0`
  - Guarded migration `0002` rehearsal: exit `0`
  - Strict non-live pytest: **`499 passed`** (exit `0`)
  - Separated Task 12 (`9a1e303d`) & whole-branch (`dbd04dcf`) reviews: `COMPLIANT / APPROVED` (0 Critical/Important, 3 Minor).

### 2. `mytutoros-agent` (`C:\Users\LENOVO\Desktop\mytutoros-agent`, branch `feat/agent-foundation`)
- **Head candidate:** `d5b54a23d93e03b91b844188f679e8982d1c76b9`, tree `40d8c68ffcd8b0c28338b95b09b68873e418864e` (33 commits ahead of `main` `27eff43`? 32 commits since `27eff43` inclusive). Nothing pushed or merged.
- **Accepted & added since Task 13:**
  - **Task 14 (`da931e6` + `2c2508c`):** `Dockerfile`, `.dockerignore`, `.github/workflows/ci.yml`, `README.md`, `tests/test_production.py`, `tests/test_live_smoke.py`, `tests/test_be_e2e_smoke.py`, and security bump `fastmcp==4.1.2` resolving `GHSA-7xgj-8392-5q4r` and `GHSA-vqqp-x5qm-5qp4`. Reviewed by `split-task-reviewer` (`321cad21`): `COMPLIANT / APPROVED` (0 Critical/Important, 1 Minor `M-1`).
  - **Task 15 (`d5b54a2`):** Implemented `FencedCheckpointSaver` (`app/core/fenced_checkpointer.py`) wrapping `AsyncPostgresSaver` under per-thread `pg_advisory_xact_lock` to enforce `fencing_seq >= stored_fence` and reject deleted-thread writes across interactive runs (`app/services/streaming.py`), `delete_thread` (`app/services/threads.py`), and worker persistence (`app/workers/main.py`), closing Contract §5.4 in code; added `README.md` `M-1` `agent_abilities` seed note. Implemented and verified directly without subagents per owner instruction.
- **Final unchanged candidate verification (`final-checks-d5b54a2-receipt.json`, SHA `A7A033815BA8BBE50AAF3508CA85466E8D1401A35FD5DB312CCF2E012F7C7206`):**
  - `uv run ruff check .`: exit `0`
  - `uv run ruff format --check .`: exit `0` (`77 files already formatted`)
  - `uv run python -m app.openapi`: exit `0` (OpenAPI `3.1.0`, `12` paths)
  - `uvx pip-audit==2.10.1 --no-deps --disable-pip`: exit `0` (`No known vulnerabilities found`)
  - `alembic downgrade base && alembic upgrade head` against `mytutoros_agent_test` (`:5434`): exit `0` / `0`
  - `uv run pytest -W error -m "not live"`: exit `0` (**`323 passed, 2 deselected in 267.92s`**)
  - **Live BE <-> Agent HTTP E2E smoke (`tests/test_be_e2e_smoke.py`):** **`1 passed in 3.24s`** against live local `mytutoros-api` (`01637a0` on ephemeral `127.0.0.1:18080` + isolated `mytutoros_api_e2e_smoke` DB with seeded `research` row; zero external LLM calls) covering signup, `/auth/token`, JWKS, `/api/v1/internal/introspect`, `/api/v1/auth/delegations`, `/api/v1/internal/delegations/{jti}/finish`, and `/agent/internal/users/{id}/export` + `/delete`.
  - **Docker production container smoke:** image built cleanly; running as `uid=10001(app)` in `ENVIRONMENT=production` reached `healthy` and `GET /agent/health` returned `{"status":"ok"}`.

### 3. Hub (`C:\Users\LENOVO\Desktop\my-tutor-os`, branch `main`)
- Recorded contract reconciliation proposal & named follow-up item `OPS-JOB-EVENT-RETENTION-01` (for `agent_job_events` 30-day partition drop, closing Task 11 deferred `M4`) in `docs/superpowers/decisions/2026-11-15-agent-foundation-contract-reconciliation.md` without modifying `docs/contracts/02-agent-api.md` unilaterally.

## Remaining Unverified / Owner-Only Obligations

1. **Separate-model final review of `mytutoros-agent` (`d5b54a2`) & Context Rail charter proof:**
   - Task 15 (`d5b54a2`) and whole-branch verification were run directly by this session (not a separate-model `split-final-reviewer`), and Context Rail store writes are currently blocked until the human runs:
     ```powershell
     rail --actor human ops upgrade --confirm "UPGRADE store"
     rail --actor human approve pack:basic --confirm "APPROVE pack:basic" --confirmer <you>
     rail --actor human approve charter --confirm "APPROVE charter" --confirmer <you>
     ```
2. **Live external LLM smoke (`tests/test_live_smoke.py`):**
   - Intentionally not run (requires `LIVE_LLM_SMOKE=1` and a real provider `LLM_API_KEY`).
3. **Live BE `/mcp` interoperability:**
   - Tested against `FakeBeMcp` (`mcp-tools.lock.json` pinned); live BE FastMCP `/mcp` arrives in BE's Agent-integration slice.
4. **Open high-risk item (`quota-truth-and-global-breaker-risk`):**
   - Remains open pending production contention, live interoperability, and release governance checks.
5. **Owner-only GitHub/release actions:**
   - Neither `mytutoros-api` nor `mytutoros-agent` branches have been pushed, merged, or tagged. Next build slice when ready is `mytutoros-web` (FE) and BE `/mcp` + limits/usage integration.
