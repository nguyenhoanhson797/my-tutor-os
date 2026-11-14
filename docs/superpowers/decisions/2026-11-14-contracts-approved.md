# Decision: the two contracts are approved as the build target

Date: 2026-11-14. Decided by: CTO session, under the owner's instruction "you act as CTO, decide all of these".
Status: accepted. The owner may reopen any point; a change after this date is a new decision that supersedes this one.

## Context

The programme's exit gate for contracts (spec 16, phase P1) is an owner review of:

- `docs/contracts/01-be-foundation.md` (BE tokens, errors, routes, limits, ledger; built and reviewed in Plan 1), and
- `docs/contracts/02-agent-api.md` (Agent routes, event stream, jobs, limits, tool list, manifest, guards, attack catalog).

The owner delegated the decisions to the CTO and asked for the work to continue. Waiting would hold up two plans that use
different repositories.

## Decision

- Both contracts are the binding build target for the BE domain plans (P3) and the Agent plans (P4, P5).
- Every recommended default in `02-agent-api.md` section 15 (29 open points) and in `01-be-foundation.md` section 8 is accepted
  as written. The CTO's review corrections are already in the file (local `generate_quiz` with BE `validate_quiz_blocks`,
  delegation lifetime = run cap + 5 minutes of queue allowance, no `callback_url` on ingestion, `BE_STORAGE_HOST` exact match,
  `ATK-SSRF-04`, runtime-injected `user_message`).
- Where a later plan finds a contract gap or error, the plan's first task or a short amendment commit fixes the contract
  first, then the code. Contracts and code never drift silently.

## Rationale

- The open points are low-regret defaults (timeouts, header names, TTLs). The hard decisions were already fixed by the owner
  in the spec (course contract end to end, keep the memory rule, security goals, tier placement).
- Both documents are cheap to amend and every amendment is reviewed in the plan that needs it.

## Consequences

- The BE domain plan and the Agent foundation plan can start now and run in parallel.
- The owner can still change any point; the cost grows with every plan built on it.

## Review trigger

The owner's review of the two documents, or the first plan task that proves a contract statement wrong.
