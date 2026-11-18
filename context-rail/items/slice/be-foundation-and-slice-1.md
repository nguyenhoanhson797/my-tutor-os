---
primitive: item
preset: slice
title: BE foundation and Slice 1
status: integrating
tags:
- slice
created: '2026-11-17T05:15:03Z'
updated: '2026-11-17T05:15:07Z'
part_of:
- '[[be-api-2]]'
---
# BE foundation and Slice 1

## Objective

Merge the `feat/be-courses-learning` candidate into `mytutoros-api` main and prove the
foundation plus courses/learning slice at parity with the monolith's contract.

## Acceptance

- Candidate `01637a038d4084e9b6e308231e8355da6bb204ce` is reviewed and merged; the child
  store records the merge and the target item is `done`.
- `ruff check`, `ruff format --check`, `python -m app.openapi`, the guarded migration
  rehearsal and the strict non-live pytest suite (499 passed) still pass on the merge commit.
- The BE OpenAPI document is published as the FE contract.
- No product table is read or written by the Agent; the Agent database stays separate.
