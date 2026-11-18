---
primitive: item
preset: slice
title: Agent foundation P4
status: integrating
tags:
- slice
created: '2026-11-17T05:15:08Z'
updated: '2026-11-17T05:15:11Z'
part_of:
- '[[agent-runtime-2]]'
---
# Agent foundation P4

## Objective

Close the P4 foundation with a separated-model review and merge `mytutoros-agent` into its
main branch.

## Acceptance

- Candidate `d5b54a23d93e03b91b844188f679e8982d1c76b9` receives a separate-model final
  review with no Critical or Important finding; the review record names the candidate.
- The unchanged candidate passes `ruff check`, `ruff format --check`, OpenAPI export,
  pip-audit, the Alembic downgrade/upgrade rehearsal, the non-live pytest suite (323 passed)
  and the live BE-to-Agent HTTP E2E.
- The Docker production image reaches healthy and `GET /agent/health` returns ok.
- The child store records the merge and the target item is `done`.
