---
primitive: item
preset: slice
title: BE Agent integration surface
status: planned
tags:
- slice
created: '2026-11-17T05:15:14Z'
updated: '2026-11-17T05:15:15Z'
part_of:
- '[[be-api-2]]'
---
# BE Agent integration surface

## Objective

Give the Agent one tested, least-privilege integration surface: BE MCP tools, internal
routes, delegation lifecycle, token versions, usage and effective limits.

## Acceptance

- FastMCP at `/mcp` is reachable only on the internal network, verifies BE-issued tokens,
  re-checks permissions with the same services as REST and writes an append-only audit row.
- The tool names, descriptions and schemas are pinned in a lock file; the Agent refuses to
  start on a mismatch.
- `POST /api/v1/auth/delegations` and `/internal/*` implement the approved contract,
  including the `finish` retry semantics and the limits/usage reads.
- A live BE-to-Agent E2E passes with the real `/mcp`, replacing the fake used in P4.
- No Agent call can widen a user's role or cross a workspace boundary.
