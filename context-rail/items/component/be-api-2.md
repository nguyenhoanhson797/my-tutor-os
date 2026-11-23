---
primitive: item
preset: component
title: BE API
status: running
tags:
- component
created: '2026-11-17T05:14:59Z'
updated: '2026-11-17T05:15:00Z'
store: mytutoros-api/context-rail
---
# BE API

## Store

- Child store: `mytutoros-api/context-rail`
- Repository: `C:\Users\LENOVO\Desktop\my-tutor-os\mytutoros-api`
- Branch: `main` (Slice 1 merged locally at `8261bc3`)

## Contracts and Boundaries

- Owns product Postgres, identity and tenancy, courses and releases, learning records,
  sharing, planner, catalog, assets, moderation, reporting, limits, jobs and audit.
- Produces the BE OpenAPI document, the `/mcp` tool surface and the internal routes the
  Agent calls for token introspection, delegations, limits and export/delete.
- Consumes Agent service tokens and delegated tokens. It does not trust a model, a tool
  argument or a frontend filter for access.
- Never reads or writes the Agent database. The Agent never writes a BE table.
- Slice 1 candidate `01637a0` is merged locally at `8261bc3`: foundation plus courses and
  learning, 499 tests, ruff, format, OpenAPI export and the guarded migration rehearsal.
  The branch is not pushed.

## Current State

- Foundation and courses/learning are merged and pass the fast gates on `8261bc3`.
- The child item stays `doing` until the owner records the separated-review verdict and a
  fresh candidate-bound check.
- P3 parity domains (sharing, planner, memory, catalog, search, assets, portability,
  moderation, admin, jobs) remain slices.
- The live `/mcp` surface is not built yet; the Agent currently tests against a fake.
