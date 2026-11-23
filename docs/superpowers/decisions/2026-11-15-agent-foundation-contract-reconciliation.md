# Decision proposal: Agent Foundation (P4) contract reconciliation and named retention follow-up

Date: 2026-11-15. Author: CTO session. Status: proposed for owner review (approved `docs/contracts/02-agent-api.md` is left untouched until owner confirmation).

Recorded in Context Rail by the owner after upgrading the store manifest for the updated `rail` CLI (`@pack/basic` added preset `result`, so store writes currently refuse with `VALIDATION_FAILED` / `approval_mismatch` until human upgrade + re-approval):

```powershell
rail --actor human ops upgrade --confirm "UPGRADE store"
rail --actor human approve pack:basic --confirm "APPROVE pack:basic" --confirmer <you>
rail --actor human approve charter --confirm "APPROVE charter" --confirmer <you>
rail --actor cto change add decision "Reconcile 02-agent-api SSE synthetic-frame IDs and name job-event retention item" --body-file docs/superpowers/decisions/2026-11-15-agent-foundation-contract-reconciliation.md --tag decision --key decision-agent-p4-contract-reconciliation-2026-11-15
```

## Context

During Subagent-Driven Development of `mytutoros-agent` (`feat/agent-foundation`, Tasks 1–15), three contract-to-implementation details surfaced:

1. **Contract §5.4 checkpoint-write fencing (`fencing_seq >= stored_fence`):**
   - §5.4 requires both Postgres thread-status writes and Postgres checkpoint writes to verify `fencing_seq >= stored_fence` so a paused/crashed replica whose Redis lock expired cannot overwrite a newer run's state or resurrect checkpoints on a deleted thread.
   - **Resolution (no contract change needed):** Closed directly in code under Ruling `RA18` (Task 15) via `FencedCheckpointSaver` wrapping `AsyncPostgresSaver` (`aput` and `aput_writes`) under per-thread `pg_advisory_xact_lock` across interactive SSE runs, `DELETE /agent/threads/{id}`, and worker checkpoint persistence.

2. **Contract §5.1 / §5.3 SSE `id:` framing on non-persisted synthetic frames (`GET /agent/jobs/{id}/events`):**
   - §5.1 states every emitted SSE event carries `id: <run_id>-<seq>` (`seq` starting at `1`, incrementing monotonically).
   - §5.3 specifies that on `GET /agent/jobs/{id}/events` with `Last-Event-ID: <job_id>-<seq>`, when `<seq>` precedes the oldest retained event (after 30-day partition purge), the server emits synthetic `metadata` and `progress` before resuming from the oldest retained `seq` (and if a terminal job lacks a persisted terminal row, synthesizes a terminal `done` or `error` frame).
   - If those non-persisted synthetic frames carried a synthetic `id:` (such as `<job_id>-0`), standard browser `EventSource` clients would overwrite `lastEventId` with `0` (breaking monotonic resume if disconnected before the next persisted frame) or risk colliding with persisted `seq` numbers.
   - Shipped behavior in `mytutoros-agent`: all persisted `agent_job_events` rows (and all interactive run SSE frames) carry `id: <hex32>-<seq>`, while non-persisted synthetic gap-recovery / fallback frames on `GET /agent/jobs/{id}/events` intentionally omit the SSE `id:` line so `EventSource.lastEventId` never moves backward.

3. **30-day `agent_job_events` partition retention purge (Task 11 deferred `M4`):**
   - §5.3 and §6.2 specify monthly range partitioning on `agent_job_events.created_at` with 30-day retention.
   - Phase P4 automatically creates current and next monthly partitions (`ensure_job_event_partition`) and implements the `<seq> < oldest_retained_seq` gap-recovery path on `GET /agent/jobs/{id}/events`, while scheduled dropping of partitions older than 30 days (`DROP TABLE agent_job_events_YYYY_MM`) is not yet wired into the worker maintenance loop.

4. **Synchronous GDPR delete durability across transient BE 5xx (`POST /agent/internal/users/{id}/delete`, §3.3 / §8):**
   - In Task 13, if BE `POST /api/v1/internal/delegations/{jti}/finish` transiently fails (`5xx`/timeout) during `POST /agent/internal/users/{id}/delete`, the Agent immediately deletes threads/checkpoints/usage/guard rows, scrubs `input_payload`/`result_payload`/`delegated_token_enc` ciphertext on affected `agent_jobs`, bumps the monotonic Redis erasure epoch (and sets `agent:user:erased:<sub>` on full-account delete so new thread creation is refused), records `pending_delegation_finish_status` on minimal non-PII job tombstones, and returns `503 service_unavailable` so BE retries—while the background worker sweeper also retries `finish_delegation` and deletes the tombstone once BE acknowledges.

## Proposed Wording Reconciliation for `docs/contracts/02-agent-api.md` (for Owner Approval & FE Integrators)

1. **Section 5.1 (`Event envelope and framing`):**
   - Clarify: *"Every interactive run frame and every persisted `agent_job_events` frame carries `id: <id_hex32>-<seq>` (`seq >= 1`, strictly monotonic). Non-persisted synthetic gap-recovery (`metadata`, `progress`) or defensive terminal fallback frames on `GET /agent/jobs/{id}/events` omit the SSE `id:` field so `EventSource.lastEventId` remains monotonic across reconnects; FE clients must parse frames without assuming `event.lastEventId` changes on synthetic frames."*
2. **Section 5.3 (`Last-Event-ID resume semantics`) & Section 6.2 (`agent_job_events`):**
   - Clarify synthetic gap-recovery frame ID omission as above, and reference named item **`OPS-JOB-EVENT-RETENTION-01`** for automated monthly partition drop (`> 30 days`) before Gate A launch.
3. **Section 8 (`Notes — User export/delete`):**
   - Note the fail-closed PII scrub + non-PII delegation-finish tombstone + `503` retry contract when BE `delegations/{jti}/finish` is unreachable during `POST /agent/internal/users/{id}/delete`.

## Named Follow-Up Item (`OPS-JOB-EVENT-RETENTION-01`)

- **ID:** `OPS-JOB-EVENT-RETENTION-01`
- **Target phase:** Phase P5 (Agent parity & guardrails) / pre-Gate-A operational readiness
- **Scope:** Add periodic worker partition-retention maintenance in `mytutoros-agent` that detaches and drops `agent_job_events_YYYY_MM` child partitions whose upper bound is strictly older than `now() - interval '30 days'`, paired with an integration test that drops an expired partition and verifies `GET /agent/jobs/{id}/events` with an old `Last-Event-ID` emits ID-less synthetic `metadata` + `progress` and resumes cleanly from the oldest retained `seq`.

## Consequences

- `docs/contracts/02-agent-api.md` is not edited unilaterally; FE (`mytutoros-web`) integrators have explicit documentation of SSE `id:` presence vs. synthetic-frame omission.
- Contract §5.4 is satisfied verbatim in `mytutoros-agent` code without loosening fencing guarantees.
- Partition retention purge (`M4`) is tracked as named item `OPS-JOB-EVENT-RETENTION-01` rather than left implicit.

## Review trigger

Owner review of Phase P4 (`mytutoros-agent`) completion or kickoff of `mytutoros-web` SSE client integration.
