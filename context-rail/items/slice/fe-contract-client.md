---
primitive: item
preset: slice
title: FE contract client
status: planned
tags:
- slice
created: '2026-11-17T05:15:21Z'
updated: '2026-11-17T05:15:34Z'
part_of:
- '[[fe-web-2]]'
depends_on:
- '[[fe-extraction-and-strip]]'
---
# FE contract client

## Objective

Move the browser client from the monolith's cookie/CSRF contract to the approved BE and
Agent contract.

## Acceptance

- Auth uses the BE-issued bearer token held in `sessionStorage`; product routes send no
  cookie session and no CSRF header.
- Errors render RFC 9457 Problem Details with `request_id`; SSE uses `fetch` and handles
  reconnect, `Last-Event-ID` and the documented synthetic-frame behavior.
- The BE OpenAPI and Agent OpenAPI plus SSE schema are pinned; `contracts:check` fails on
  drift.
- Workspace switching obtains a fresh token and never reuses a token for another workspace.
- A strict Content-Security-Policy is in place because the token is in `sessionStorage`.
