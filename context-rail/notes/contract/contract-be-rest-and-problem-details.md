---
primitive: note
preset: contract
title: Contract — BE REST and Problem Details
tags:
- contract
created: '2026-11-17T05:15:28Z'
updated: '2026-11-17T05:15:28Z'
---
# Contract — BE REST and Problem Details

## Scope

The BE REST contract the FE consumes and the Agent calls on internal routes.

## Terms

- `/api/v1` paths keep today's shapes where possible. Removed: the CSRF header, cookie
  sessions and `X-Tenant-ID`. Kept: `Idempotency-Key` on creates and `If-Match` on drafts.
- Errors are `application/problem+json` with
  `{type, title, status, detail, instance, request_id[, errors]}`. During SSE, failures are
  `event: error` with the same body.
- `GET /api/v1/health` and `/ready` keep today's paths. The OpenAPI document is the FE
  contract and is published on every tag; `/docs` and `/openapi.json` are off in production.
- Tenancy is enforced server-side; a frontend filter is never the authority.

## Evidence

- `docs/contracts/01-be-foundation.md`
- `docs/contracts/03-be-courses-learning.md`
- BE `app/core/errors.py`, `app/openapi.py`, `app/routers/*`.
