# Status: Plan 1 (BE foundation) is built and reviewed

Date: 2026-11-14. Author: CTO session. Audience: the owner.

## State

- `mytutoros-api` is built: branch `feat/be-foundation` in `C:\Users\LENOVO\Desktop\mytutoros-api`, 36 commits on top of the
  empty start commit `35b63b3`, head `351bc61`. Nothing is pushed. `main` is still the empty start commit.
- Evidence (run again by the CTO at head): `uv run ruff check .` clean, `uv run ruff format --check .` clean,
  `uv run pytest -W error` 315 passed. The final whole-branch review also ran the suite three times plus once in shuffled
  file order, followed the README from a clean checkout, rehearsed the migration (up, down, up) and proved the audit
  table refuses UPDATE, DELETE and TRUNCATE even for its owner.
- All 15 tasks passed a separate review. Tasks 11 to 15 passed a heavy security review, with fix rounds. The reviews found and
  fixed, among others: a Google one-time code that could be redeemed from another browser, an unlimited Google callback,
  delegated tokens that outlived a disabled ability or a demoted role, a ledger lock that stalled every request during a
  refresh, a readiness check that could hang for 25 seconds, and a production start with Redis down.
- Contracts are written and committed in this hub:
  - `docs/contracts/01-be-foundation.md` (BE: tokens, errors, routes, limits, ledger). Last commit `ff4f9ee`.
  - `docs/contracts/02-agent-api.md` (Agent: routes, event stream, jobs, limits, tool list, manifest, guards, attack
    catalog; 29 open points with a recommended default each). Commit `bea677e`.

## Progress

Against the programme in the design spec: the BE foundation exists (sign-in, Google, workspaces, service tokens, delegations,
deletion ledger, readiness, Docker, CI). The product domains (courses, learning, planner, memory, sharing, knowledge and so
on), the Agent, and the web app are not built. Task done is not milestone exit: the contract review below is the exit gate.

## Next

The single next action is yours: review the two contracts. After that, two plans can run side by side because they use
different repositories:

1. BE domains, slice 1 (courses and learning), written from the monolith's behavior.
2. Agent foundation (`mytutoros-agent`): service shell, token checks, threads, event stream, the tool lock, limits.

## Owner-only steps, in order

1. **Review the contracts.** Answer the open points in `02-agent-api.md` section 15 (accept the defaults or change them) and
   section 8 of `01-be-foundation.md`. Tell the CTO what changes.
2. **Create the GitHub repository `mytutoros-api`** (empty, no README), then from `C:\Users\LENOVO\Desktop\mytutoros-api`:
   `git remote add origin <url>`, `git push -u origin main`, `git push -u origin feat/be-foundation`, then open a pull request
   from `feat/be-foundation` into `main`. CI has never run on GitHub: the first run builds MinIO from source (the job allows
   25 minutes for that) and may need one fix. Merge when it is green. Create `mytutoros-agent` and `mytutoros-web` when their
   plans start.
3. **Context Rail:** run `rail ops upgrade --confirm "UPGRADE store"` (human only), then approve the charter and the decision
   `docs/superpowers/decisions/2026-11-14-three-repo-split.md`. The CTO could not write to the store until this is done.
4. **Rotate the provider key** that was exposed earlier in this work.
5. **Buy a second registrable domain** for the visualize sandbox (needed before the visualize ability).
6. **Data-terms review** of the model providers and of Langfuse (it stays off until then), and **name a red-teamer** for the
   attack catalog.
7. **Production prerequisites** (none of these are code; the API refuses to start for some of them, and the rest are on the
   release checklist in the API README and in `01-be-foundation.md` section 9):
   - Redis with `maxmemory-policy noeviction`.
   - A database role for the API without TRUNCATE, DELETE or UPDATE on `audit_events`.
   - Ledger bucket credentials with Put, Get and List only, no delete; object lock if the provider has it.
   - The hub Caddy file imports `deploy/edge/refuse-internal.caddy` from the API repo.
   - The private network between Agent and API is encrypted (service tokens have no replay cache).
   - No untrusted service on a sibling subdomain of the app (cookie tossing).
8. Confirm the web changes are committed. The hub log shows `ee6b7a3 fix(web): ...`, so this looks done, but the extraction of
   `mytutoros-web` needs a clean tree.

## Recorded risks (accepted for Plan 1; log in the rail store once it is writable)

Service-token replay window (5 minutes); introspection latency oracle for the trusted caller; signup and recovery timing
residuals and no per-address signup mail limit until mail moves to a queue; the sign-in lock check is not atomic with the
password check (bounded by the per-IP limit); a Google state cookie that is signed but not encrypted; no rate limit yet on
creating workspaces or on denied workspace switches (arrives with the admin and limits plan); single-token logout does not
end a delegation (logout-all does); a tool call already in flight can finish after its delegation ends.

## Ask

Review the two contracts and tell the CTO which open points to change. Everything after that is unblocked.
